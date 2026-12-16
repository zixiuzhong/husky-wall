import { cookie, digest, keyedHash, opaqueToken, sessionToken } from './auth.js';
import { emailDeliveryReady, sendOtpEmail } from './email-delivery.js';
import { expect, json } from './http.js';

const cookieName = 'husky_wall_challenge';
const lifetime = 600, cooldown = 60;
const hour = 3600 * 1000;
const invalid = 'This code is incorrect or expired. Request a new code if needed.';

export function emailAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  expect(email.length <= 254 && /^[^\s@<>(),:;\\"][^\s@<>(),:;\\"]*@[^\s@<>(),:;\\"]+\.[^\s@<>(),:;\\"]+$/.test(email)
    && !/[\u0000-\u001f\u007f]/.test(email), 400, 'Enter a valid email address.');
  return email;
}

function digits() {
  const number = new Uint32Array(1);
  const limit = 0x100000000 - (0x100000000 % 1000000);
  do { crypto.getRandomValues(number); } while (number[0] >= limit);
  return String(number[0] % 1000000).padStart(6, '0');
}

function secret(env) {
  expect(typeof env.WALL_OTP_SECRET === 'string' && env.WALL_OTP_SECRET.length >= 32,
    503, 'Email sign-in is temporarily unavailable. Please try again later.');
  return env.WALL_OTP_SECRET;
}

export async function requestCode(env, request, email, now, transport) {
  const key = secret(env);
  expect(transport || emailDeliveryReady(env), 503, 'Email sign-in is temporarily unavailable. Please try again later.');
  const token = opaqueToken(), id = await digest(token), code = digits();
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const addressKey = await keyedHash(key, 'ip:' + ip);
  const codeHash = await keyedHash(key, 'otp:' + id + ':' + email + ':' + code);
  const db = env.DB;
  await db.prepare('DELETE FROM email_challenges WHERE issued <= ?').bind(now - 24 * hour).run();
  // Admit and reserve delivery in one SQL operation, including simultaneous requests.
  const {meta} = await db.prepare(`INSERT INTO email_challenges(id,email,address_key,code_hash,issued,expires)
    SELECT ?,?,?,?,?,?
    WHERE NOT EXISTS (SELECT 1 FROM email_challenges WHERE email = ? AND issued > ?)
      AND (SELECT COUNT(*) FROM email_challenges WHERE email = ? AND issued > ?) < 6
      AND (SELECT COUNT(*) FROM email_challenges WHERE address_key = ? AND issued > ?) < 100
      AND (SELECT COUNT(*) FROM email_challenges WHERE issued > ?) < 2000`)
    .bind(id, email, addressKey, codeHash, now, now + lifetime * 1000,
      email, now - cooldown * 1000, email, now - hour, addressKey, now - hour, now - hour).run();
  if (!meta.changes) {
    const {waitUntil} = await db.prepare(`SELECT max(
      coalesce((SELECT max(issued) + 60000 FROM email_challenges WHERE email = ? AND issued > ?), 0),
      coalesce((SELECT issued + 3600000 FROM email_challenges WHERE email = ? ORDER BY issued DESC LIMIT 1 OFFSET 5), 0),
      coalesce((SELECT issued + 3600000 FROM email_challenges WHERE address_key = ? ORDER BY issued DESC LIMIT 1 OFFSET 99), 0),
      coalesce((SELECT issued + 3600000 FROM email_challenges ORDER BY issued DESC LIMIT 1 OFFSET 1999), 0)) AS waitUntil`)
      .bind(email, now - cooldown * 1000, email, addressKey).first();
    const retryAfter = Math.max(1, Math.ceil((waitUntil - now) / 1000));
    return json({error: 'Please wait before requesting another code.', retryAfter}, 429, {'retry-after': String(retryAfter)});
  }
  try {
    await (transport || sendOtpEmail)(env, {email, code});
  } catch {
    await db.prepare('UPDATE email_challenges SET state = 3 WHERE id = ?').bind(id).run();
    return json({error: 'Your code could not be sent. Please try again in a minute.'}, 503, {'retry-after': String(cooldown)});
  }
  return json({sent: true, retryAfter: cooldown, expiresIn: lifetime}, 200,
    {'set-cookie': cookie(token, request, cookieName, lifetime)});
}

export async function challengeId(request) {
  const token = sessionToken(request, cookieName);
  expect(token, 401, 'Your sign-in request expired. Request a new code.');
  return digest(token);
}

export async function verifyCode(env, request, email, code, now) {
  expect(typeof code === 'string' && /^\d{6}$/.test(code), 400, 'Enter the six-digit code from your email.');
  const id = await challengeId(request);
  const hash = await keyedHash(secret(env), 'otp:' + id + ':' + email + ':' + code);
  // The comparison, attempt count and transition are all conditional on one live challenge.
  const row = await env.DB.prepare(`UPDATE email_challenges SET
    attempts = attempts + 1,
    state = CASE WHEN code_hash = ? THEN 1 ELSE 0 END,
    expires = CASE WHEN code_hash = ? THEN ? ELSE expires END
    WHERE id = ? AND email = ? AND expires > ? AND attempts < 5 AND state = 0
      AND issued = (SELECT max(issued) FROM email_challenges WHERE email = ? AND state <> 3)
    RETURNING state`).bind(hash, hash, now + lifetime * 1000, id, email, now, email).first();
  expect(row?.state === 1, 401, invalid);
  return id;
}

export function pendingProfile(request, fields) {
  return json({...fields, expiresIn:lifetime}, 200, {
    'set-cookie': cookie(sessionToken(request, cookieName), request, cookieName, lifetime),
  });
}

export function completedResponse(request, token, payload) {
  const response = json(payload, 200, {'set-cookie': cookie(token, request)});
  response.headers.append('set-cookie', cookie('', request, cookieName, 0));
  return response;
}

export async function checkVerified(db, id, email, now) {
  const ok = await db.prepare('SELECT 1 FROM email_challenges WHERE id = ? AND email = ? AND expires > ? AND state = 1')
    .bind(id, email, now).first();
  expect(ok, 401, 'Your sign-in request expired. Request a new code.');
}

export function consumeProof(db, id, email, now) {
  // A second submit (or expired proof) aborts the entire account/session transaction.
  // The scalar subquery and primary key also disallow an already removed challenge.
  return db.prepare(`INSERT INTO email_challenges(id,email,address_key,code_hash,issued,expires,state)
    VALUES(?, ?, '', '', 0, 0, (SELECT 2 FROM email_challenges WHERE id = ? AND email = ? AND state = 1 AND expires > ?))
    ON CONFLICT(id) DO UPDATE SET state = excluded.state`)
    .bind(id, email, id, email, now);
}
