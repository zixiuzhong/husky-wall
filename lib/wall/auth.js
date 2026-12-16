const encoder = new TextEncoder();
export const sessionTtl = 180 * 24 * 60 * 60;
const iterations = 100000; // Workers Web Crypto supports up to 100,000 PBKDF2 iterations.

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}
export async function digest(bytes) {
  return hex(await crypto.subtle.digest('SHA-256', typeof bytes === 'string' ? encoder.encode(bytes) : bytes));
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations}, key, 256));
}
export async function credential(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return salt + '.' + await passwordHash(password, salt);
}
export async function correctPassword(password, stored) {
  const [salt, hash] = (stored || '00000000000000000000000000000000.' + '0'.repeat(64)).split('.');
  const candidate = await passwordHash(password, salt);
  let difference = candidate.length ^ hash.length;
  for (let i = 0; i < candidate.length; i++) difference |= candidate.charCodeAt(i) ^ hash.charCodeAt(i);
  return difference === 0 && !!stored;
}
export function opaqueToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function newSession(now = Date.now()) {
  const token = opaqueToken();
  return {token, digest: await digest(token), expires: now + sessionTtl * 1000};
}
export function cookie(token, request, name = 'neu_wall_session', ttl = sessionTtl) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return name + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (token ? ttl : 0) + secure;
}
export function sessionToken(request, name = 'neu_wall_session') {
  const entry = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(name + '='));
  const token = entry?.slice(name.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}
export async function keyedHash(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}
