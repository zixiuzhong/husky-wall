import { expect, json } from './http.js';
import { normalizeBrushSettings } from '../../public/brush-settings.js';
import { normalizeLimits } from '../../public/ink-limits.js';
import { normalizeBottleSettings } from '../../public/labs/bottle-model.js';

const normalizers = new Map([['brushes',normalizeBrushSettings],['limits',normalizeLimits],['bottle',normalizeBottleSettings]]);
const decode = value => value ? JSON.parse(value) : null;

export async function readPublishedSetting(db, key) {
  const row = await db.prepare('SELECT published FROM lab_settings WHERE kind=?').bind(key).first();
  return decode(row?.published);
}

export async function publishedSettings(db) {
  const rows = await db.prepare('SELECT kind, published FROM lab_settings WHERE published IS NOT NULL').all();
  return json({settings:Object.fromEntries(rows.results.map(row => [row.kind,decode(row.published)]))});
}

export async function ownerLabSettings(db, key, change) {
  expect(normalizers.has(key),404,'Unknown tuning page.');
  if (change) {
    expect(Number.isSafeInteger(change.revision) && change.revision >= 0,400,'Missing settings revision.');
    expect(['draft','apply'].includes(change.action),400,'Choose Save draft or Apply to wall.');
    const value = change.value;
    expect(value === null || (typeof value === 'object' && !Array.isArray(value)),400,'Invalid settings.');
    const normalized = value === null ? null : normalizers.get(key)(value);
    const encoded = normalized === null ? null : JSON.stringify(normalized);
    const apply = change.action === 'apply';
    // Compare-and-swap protects an open tab from replacing a newer draft or live preset.
    const result = await db.prepare(`INSERT INTO lab_settings(kind,draft,published,revision)
      SELECT ?,?,?,1 WHERE ?=0 OR EXISTS(SELECT 1 FROM lab_settings WHERE kind=?)
      ON CONFLICT(kind) DO UPDATE SET draft=excluded.draft,
      published=CASE WHEN ? THEN excluded.published ELSE lab_settings.published END,
      revision=lab_settings.revision+1 WHERE lab_settings.revision=?`)
      .bind(key,encoded,apply ? encoded : null,change.revision,key,apply ? 1 : 0,change.revision).run();
    expect(result.meta.changes===1,409,'These settings changed in another tab. Reload before saving.');
  }
  const row = await db.prepare('SELECT draft,published,revision FROM lab_settings WHERE kind=?').bind(key).first();
  return json({draft:decode(row?.draft),published:decode(row?.published),revision:row?.revision ?? 0});
}
