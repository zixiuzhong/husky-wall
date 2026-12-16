import {campusWelcomeMailbox} from '../../public/campus-email.js';

const reason='Northeastern email';
const originalDomains=/@(?:northeastern\.edu|husky\.neu\.edu)$/i;

// Both statements must commit together. A random ID ties this wallet append
// to the winning insert. Replayed calls and competing aliases receive no gift.
export function campusWelcomeStatements(db,id,email,oldMember) {
  const mailbox=campusWelcomeMailbox(email);
  if(!mailbox || oldMember?.wallet.campusWelcomeChecked)return [];
  const previouslyEligible=oldMember && (originalDomains.test(email) ||
    originalDomains.test(oldMember.email) || oldMember.wallet.coupons.some(c=>c.reason===reason));
  const ticket={id:crypto.randomUUID(),amount:50,reason};
  return [
    db.prepare(`INSERT OR IGNORE INTO campus_welcome_receipts(mailbox,member_id,ticket_id)
      SELECT ?,member_id,? FROM email_identities WHERE email=? AND member_id=?`)
      .bind(mailbox,previouslyEligible ? null : ticket.id,email,id),
    db.prepare(`UPDATE members SET wallet=json_set(CASE WHEN EXISTS (
        SELECT 1 FROM campus_welcome_receipts WHERE mailbox=? AND member_id=? AND ticket_id=?
      ) THEN json_insert(wallet,'$.coupons[#]',json(?)) ELSE wallet END,'$.campusWelcomeChecked',1),
      revision=revision+1 WHERE id=? AND json_extract(wallet,'$.campusWelcomeChecked') IS NULL
      AND EXISTS(SELECT 1 FROM email_identities WHERE member_id=? AND email=?)`)
      .bind(mailbox,id,ticket.id,JSON.stringify(ticket),id,id,email)
  ];
}
