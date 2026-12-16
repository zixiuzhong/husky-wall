import { normalizeBrushPreferences } from '../../public/brush-settings.js';
import { expect, json } from './http.js';

export async function readBrushPreferences(db, memberId) {
  const row = await db.prepare('SELECT settings, revision FROM member_brush_settings WHERE member_id = ?')
    .bind(memberId).first();
  return json({ memberId, revision: row?.revision ?? 0, settings: row?.settings ? JSON.parse(row.settings) : null });
}

export async function saveBrushPreferences(db, memberId, input) {
  expect(input.expectedMemberId === memberId, 409, 'Your account changed. Reopen your brush settings.');
  expect(Number.isSafeInteger(input.revision) && input.revision >= 0, 400, 'Refresh your brush settings.');
  const keys = ['brush','width','color','flow','spread','smoothing'];
  const value = input.settings;
  expect(value === null || (value && typeof value === 'object' && !Array.isArray(value) &&
    keys.every(key => Object.hasOwn(value,key))), 400, 'Choose a complete brush preset.');
  const settings = value === null ? null : normalizeBrushPreferences(value);
  const encoded = settings === null ? null : JSON.stringify(settings);
  const saved = input.revision === 0
    ? await db.prepare('INSERT OR IGNORE INTO member_brush_settings(member_id, settings, revision) VALUES (?, ?, 1)')
      .bind(memberId,encoded).run()
    : await db.prepare('UPDATE member_brush_settings SET settings = ?, revision = revision + 1 WHERE member_id = ? AND revision = ?')
      .bind(encoded,memberId,input.revision).run();
  expect(saved.meta.changes === 1, 409, 'Your brushes changed on another device. Load the latest settings.');
  return json({ memberId, revision: input.revision + 1, settings });
}
