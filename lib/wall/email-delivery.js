import { HttpError } from './http.js';

const sender = 'Husky Wall <signin@wall.example>';

export function emailDeliveryReady(env) {
  return typeof env.WALL_RESEND_API_KEY === 'string' && env.WALL_RESEND_API_KEY.trim().length > 0;
}

export async function sendOtpEmail(env, {email, code, deliveryId = crypto.randomUUID()}, send = fetch) {
  if (!emailDeliveryReady(env)) throw new HttpError(503, 'Email sign-in is temporarily unavailable. Try again shortly.');
  if (typeof email !== 'string' || !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email) || !/^\d{6}$/.test(code)) {
    throw new HttpError(400, 'Use one valid email address.');
  }
  const text = `Your Husky Wall sign-in code is ${code}. It expires in 10 minutes.

Enter this code in the browser where you requested it. If you did not request a code, you can ignore this email.`;
  const html = `<div style="max-width:30rem;margin:auto;color:#202422;font:16px/1.5 Arial,sans-serif">
    <p style="font-size:14px;font-weight:700;color:#a61930">Husky Wall</p>
    <h1 style="font-size:22px">Your sign-in code</h1>
    <p style="font:700 32px/1.2 monospace;letter-spacing:3px">${code}</p>
    <p>Enter this code in the browser where you requested it. It expires in 10 minutes.</p>
    <p style="font-size:14px">If you did not request a code, you can ignore this email.</p>
  </div>`;

  await deliver(env,{to:[email],subject:'Your Husky Wall sign-in code',text,html}, 'wall-signin/' + deliveryId, send);
}

export async function sendTeamInviteEmail(env, {email,inviteId,url}, send = fetch) {
  if (!emailDeliveryReady(env)) throw new HttpError(503, 'Team invitation email is temporarily unavailable.');
  const text = `You have been invited to join an Ink Team on Husky Wall.

Open this invitation and sign in with this email address to see the team and decide whether to join.

${url}

Your standard daily Ink capacity sets your Team Ink allowance. Team posts draw from the shared team balance. You keep your personal Ink when you leave. If you did not expect this invitation, you can ignore it.`;
  await deliver(env,{to:[email],subject:'Your Husky Wall Ink Team invitation',text}, 'wall-team/' + inviteId, send);
}

async function deliver(env, message, deliveryId, send) {
  let response;
  try {
    response = await send('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.WALL_RESEND_API_KEY,
        'Content-Type': 'application/json',
        'Idempotency-Key': deliveryId
      },
      body: JSON.stringify({from:sender,...message}),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new HttpError(503, 'We couldn’t send your email. Please try again shortly.');
  }
  if (!response.ok) throw new HttpError(503, 'We couldn’t send your email. Please try again shortly.');
}
