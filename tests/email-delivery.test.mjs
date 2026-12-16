import test from 'node:test';
import assert from 'node:assert/strict';
import { emailDeliveryReady, sendOtpEmail, sendTeamInviteEmail } from '../lib/wall/email-delivery.js';

const env = {WALL_RESEND_API_KEY:'test-sending-key'};
const message = {email:'reader@example.org', code:'012345', deliveryId:'test-delivery'};

test('delivery submits one passwordless code with text and HTML alternatives', async () => {
  let calls = 0;
  await sendOtpEmail(env, message, async (url, request) => {
    ++calls;
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer test-sending-key');
    assert.equal(request.headers['Idempotency-Key'], 'wall-signin/test-delivery');
    const mail = JSON.parse(request.body);
    assert.equal(mail.from, 'Husky Wall <signin@wall.example>');
    assert.deepEqual(mail.to, [message.email]);
    assert.doesNotMatch(mail.subject, /012345/);
    for (const body of [mail.text, mail.html]) {
      assert.match(body, /012345/);
      assert.match(body, /10 minutes/);
      assert.doesNotMatch(body, /test-sending-key/);
    }
    return Response.json({id:'accepted'});
  });
  assert.equal(calls, 1);
});

test('missing sender configuration or invalid input sends no mail', async () => {
  let calls = 0;
  const send = async () => { ++calls; return Response.json({}); };
  assert.equal(emailDeliveryReady({}), false);
  await assert.rejects(sendOtpEmail({}, message, send), {status:503});
  for (const bad of [{email:'a@example.org,b@example.org'}, {code:'12<b>3'}]) {
    await assert.rejects(sendOtpEmail(env, {...message, ...bad}, send), {status:400});
  }
  assert.equal(calls, 0);
});

test('network and sender failures expose only a retryable delivery error', async () => {
  for (const send of [async () => {throw new Error('sensitive provider details');},
    async () => new Response('sensitive provider details', {status:429})]) {
    await assert.rejects(sendOtpEmail(env, message, send), err =>
      err.status === 503 && !/sensitive|test-sending-key|012345/.test(err.message));
  }
});

test('team email uses the verified sender and one idempotency key per invitation', async () => {
  const invite = {email:'peer@example.org',inviteId:crypto.randomUUID(),url:'https://wall.example/?teamInvite=example'};
  await sendTeamInviteEmail(env,invite,async (url,request) => {
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal(request.headers['Idempotency-Key'],'wall-team/'+invite.inviteId);
    const mail = JSON.parse(request.body);
    assert.equal(mail.from,'Husky Wall <signin@wall.example>');
    assert.deepEqual(mail.to,[invite.email]);
    assert.ok(mail.text.includes(invite.url));
    assert.match(mail.text,/standard daily Ink/);
    return Response.json({id:'accepted'});
  });
});
