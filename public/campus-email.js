export const CAMPUS_EMAIL_DOMAINS=Object.freeze([
  'northeastern.edu','husky.neu.edu','neu.edu',
  'nulondon.ac.uk','students.nulondon.ac.uk','su.nulondon.ac.uk',
  'mills.edu','coe.northeastern.edu','ece.northeastern.edu'
]);

// This key is used only for the welcome ticket. The sign-in identity remains
// the exact mailbox that received the verification code.
export function campusWelcomeMailbox(email) {
  if(typeof email!=='string')return null;
  const value=email.trim().toLowerCase();
  if(value.length>254 || /[\s\u0000-\u001f\u007f<>(),:;\\"]/.test(value))return null;
  const parts=value.split('@');
  if(parts.length!==2 || !CAMPUS_EMAIL_DOMAINS.includes(parts[1]))return null;
  const local=parts[0].split('+',1)[0];
  if(!local)return null;
  const domain=parts[1]==='husky.neu.edu' ? 'northeastern.edu' : parts[1];
  return local+'@'+domain;
}

export function campusEmailEligible(email) { return campusWelcomeMailbox(email)!==null; }
