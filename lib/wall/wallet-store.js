import { toDay } from './ink.js';
import { HttpError } from './http.js';

export function account(row, day) {
  if (!row) return row;
  const wallet = JSON.parse(row.wallet);
  // A request that lost a revision race across midnight must not spend the
  // new day's Team Ink or record that charge against yesterday's activity.
  if (wallet.day > day) throw new HttpError(409, 'The Boston date changed. Refresh your balance and try again.');
  return {...row, wallet: toDay(wallet, day)};
}
export async function member(db, id, day) {
  return account(await db.prepare('SELECT * FROM members WHERE id = ?').bind(id).first(), day);
}
// All writes to a wallet go through this revision check. A conflict trips its
// NOT NULL constraint, rolling back the entire D1 batch (including any post).
export function saveWallet(db, owner) {
  return db.prepare('UPDATE members SET wallet = CASE WHEN revision = ? THEN ? ELSE NULL END, revision = revision + 1 WHERE id = ?')
    .bind(owner.revision, JSON.stringify(owner.wallet), owner.id);
}
export function causeText(error) {
  return String(error?.message) + ' ' + String(error?.cause?.message || '');
}
export class WalletChanged extends Error {}
export async function mutate(fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try { return await fn(); } catch (error) {
      if (!(error instanceof WalletChanged) && !/NOT NULL constraint failed: members\.wallet|UNIQUE constraint failed: posts\.member_id, posts\.request_id|UNIQUE constraint failed: admin_ink_changes\.request_id/i.test(causeText(error))) throw error;
    }
  }
  throw new HttpError(409, 'Your tank changed while this request was running. Try again.');
}
