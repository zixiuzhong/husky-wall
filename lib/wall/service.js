import { account, member, saveWallet, mutate, WalletChanged, causeText } from './wallet-store.js';
import { teamMembers, teamProfile, changeTeam, searchTeamCandidates, previewTeamInvite } from './teams.js';
import { campusDay, freshWallet, checkIn, checkInPreview, rewardAt, ownerSettings, inkBalance, chargePost, remaining } from './ink.js';
import {attributedPosts,attributedMark} from './post-read.js';
import { boardId, normalizeMark } from './marks.js';
import { upload, download, uploadPreview } from './uploads.js';
import { normalizeLimits } from '../../public/ink-limits.js';
import { readPublishedSetting } from './lab-settings.js';
import { unreadCommentCount, listNotifications, notificationPost, readNotifications } from './notifications.js';
import { listComments, addComment, commentRowBytes, commentSizeError } from './comments.js';
import { HttpError, expect, json, readJson, string } from './http.js';
import { correctPassword, newSession, digest, cookie, sessionToken, sessionTtl } from './auth.js';
import { emailAddress, requestCode, challengeId, verifyCode, pendingProfile, checkVerified, consumeProof, completedResponse } from './email-challenge.js';
import { memberDrawing, memberDrawings } from './drawing-library.js';
import { readBrushPreferences, saveBrushPreferences } from './brush-preferences.js';
import { activityReport, creditActivity, moderationPosts } from './activity.js';
import {timeline,registrationEvent,postEvent} from './timeline.js';
import {memberInk,changeMemberInk,adminPost} from './admin.js';
import {campusWelcomeStatements} from './campus-welcome.js';
import { emptyBottleShelf, initializeBottleShelf, prepareBottleShelf, bottleProgress, equipBottle, removePostContent } from './bottles.js';
import { ownerLabSettings, publishedSettings } from './lab-settings.js';

function makeCoupon(reason) { return {id: crypto.randomUUID(), reason, amount: 50}; }

// Reserved test address for the isolated classroom copy.
const adminEmail = 'owner@example.test';

function displayName(value) {
  const name = string(value,48,'Enter a name, up to 48 characters.').trim();
  expect(name,400,'Enter your name.');
  return name;
}

async function existingAccount(db, email) {
  const bound = await db.prepare('SELECT member_id AS id FROM email_identities WHERE email = ?').bind(email).first();
  if (bound) return {...bound, bound:true};
  const adminId = await db.prepare('SELECT member_id FROM owner_link WHERE slot = 2').first('member_id');
  if (email === adminEmail && adminId) return {id:adminId};
  const old = await db.prepare(`SELECT m.id, m.credential, i.email AS boundEmail FROM members m
    LEFT JOIN email_identities i ON i.member_id = m.id WHERE m.email = ?`).bind(email).first();
  // Old wall email and verified administrator email sometimes differed.
  // A migrated member can never be claimed through its former address.
  return old && !old.boundEmail && old.id !== adminId ? old : null;
}

async function completeSignIn(db, request, email, proof, now, day, previous, input) {
  const session = await newSession(now);
  const id = previous?.id || crypto.randomUUID();
  const bindIdentity = db.prepare('INSERT INTO email_identities(email,member_id) VALUES(?,?)').bind(email, id);
  const common = [consumeProof(db, proof, email, now),
    db.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now)];
  const establishSession = db.prepare('INSERT INTO sessions(digest,member_id,verified_email,expires) VALUES(?,?,?,?)')
    .bind(session.digest, id, email, session.expires);
  try {
    if (previous) {
      await db.batch([...common, ...(previous.bound ? [] : [bindIdentity]), establishSession, creditActivity(db,day,id)]);
    } else {
      const name = displayName(input.name);
      const referral = typeof input.inviteCode === 'string' ? input.inviteCode.trim().toUpperCase() : '';
      const inviterId = referral ? await db.prepare('SELECT id FROM members WHERE invite_code = ?').bind(referral).first('id') : null;
      expect(!referral || inviterId, 400, 'This invitation code could not be found.');
      const wallet = freshWallet(day);
      wallet.bottles = emptyBottleShelf(day);
      const inviteCode = crypto.randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
      // Keep the old row intact when a reserved member once used this address.
      // The new account's public address is exclusively its verified identity.
      const add = db.prepare(`INSERT INTO members(id,email,name,credential,invite_code,inviter_id,wallet,joined_day)
        VALUES(?, CASE WHEN EXISTS(SELECT 1 FROM members WHERE email = ?) THEN ? ELSE ? END, ?, '', ?, ?, ?, ?)`)
        .bind(id, email, 'member:' + id, email, name, inviteCode, inviterId, JSON.stringify(wallet),day);
      await mutate(async () => {
        const batch = [...common, add, bindIdentity,...campusWelcomeStatements(db,id,email),establishSession,
          creditActivity(db,day,id),registrationEvent(db,now,id)];
        if (inviterId) {
          const inviter = await member(db, inviterId, day);
          inviter.wallet.coupons.push(makeCoupon('Friend invitation'));
          batch.push(saveWallet(db, inviter));
        }
        await db.batch(batch);
      });
    }
  } catch (error) {
    if (/NOT NULL constraint failed: email_challenges\.state/i.test(causeText(error)))
      throw new HttpError(401, 'Your sign-in request expired. Request a new code.');
    if (/UNIQUE constraint failed: email_identities/i.test(causeText(error))) {
      // A second verified browser just bound the same mailbox; resume only that binding.
      const bound = await db.prepare('SELECT member_id AS id FROM email_identities WHERE email = ?').bind(email).first();
      if (bound && (!previous || bound.id === id) && !previous?.bound)
        return completeSignIn(db, request, email, proof, now, day, {...bound,bound:true}, input);
      throw new HttpError(409, 'This account has changed. Request a new code.');
    }
    throw error;
  }
  return completedResponse(request, session.token, {user: await profile(db, id, day, email), isNew: !previous});
}

async function emailAuth(env, request, action, now, day, transport) {
  const db = env.DB, body = await readJson(request, 4096), email = emailAddress(body.email);
  if (action === 'auth/request-code') return requestCode(env, request, email, now, transport);
  if (action === 'auth/verify-code') {
    const proof = await verifyCode(env, request, email, body.code, now);
    const previous = await existingAccount(db, email);
    if (!previous) return pendingProfile(request, {needsProfile:true});
    if (previous.credential) return pendingProfile(request, {
      needsLegacyPassword:true, canStartFresh:true,
    });
    return completeSignIn(db, request, email, proof, now, day, previous, body);
  }
  const proof = await challengeId(request);
  await checkVerified(db, proof, email, now);
  let previous = await existingAccount(db, email);
  if (previous?.credential) {
    if (body.name && !body.legacyPassword) previous = null;
    else {
      const password = string(body.legacyPassword, 128, 'Enter your original wall password.');
      // Reserve an attempt before running the expensive password verifier.
      const attempt = await db.prepare(`UPDATE email_challenges SET attempts = attempts + 1
        WHERE id = ? AND email = ? AND state = 1 AND expires > ? AND attempts < 6 RETURNING id`)
        .bind(proof, email, now).first();
      expect(attempt, 401, 'Your sign-in request expired. Request a new code.');
      expect(await correctPassword(password, previous.credential), 403, 'Your original wall password is incorrect.');
    }
  }
  return completeSignIn(db, request, email, proof, now, day, previous, body);
}

async function activeSession(db, request, now, day) {
  const token = sessionToken(request);
  if (!token) return null;
  const hash = await digest(token);
  const session = await db.prepare(`SELECT s.member_id AS id, s.verified_email AS email, s.expires,
    EXISTS(SELECT 1 FROM member_daily d WHERE d.member_id=s.member_id AND d.day=? AND d.active=1) AS seenToday FROM sessions s
    JOIN email_identities i ON i.member_id = s.member_id AND i.email = s.verified_email
    WHERE s.digest = ? AND s.expires > ?`).bind(day, hash, now).first();
  return session && {...session, hash, token};
}

async function sharingGroup(db, owner, day) {
  if (owner.wallet.team) {
    const roster = await teamMembers(db,owner,day);
    return {roster,peers:roster.filter(row => row.id !== owner.id),partner:null};
  }
  const partner = owner.wallet.partner ? await member(db,owner.wallet.partner,day) : null;
  if (owner.wallet.partner && partner?.wallet.partner !== owner.id) throw new WalletChanged();
  return {roster:[],peers:partner ? [partner] : [],partner};
}

async function profile(db, id, day, verifiedEmail) {
  if (!id) return null;
  return mutate(() => readProfile(db,id,day,verifiedEmail));
}

async function readProfile(db,id,day,verifiedEmail) {
  let owner = await member(db,id,day);
  if (!owner) return null;
  const welcome=campusWelcomeStatements(db,id,verifiedEmail,owner);
  if(welcome.length) {
    await db.batch(welcome);
    owner=await member(db,id,day);
  }
  const wallet = owner.wallet;
  const relatives = await db.prepare('SELECT id, name FROM members WHERE inviter_id = ? OR id = ? ORDER BY name')
    .bind(id, owner.inviter_id).all();
  const friends = relatives.results.map(({id, name}) => ({id, name, status: wallet.collaborations[id] || 'available'}));
  const {partner,roster,peers} = await sharingGroup(db,owner,day);
  const admin = verifiedEmail === adminEmail;
  await prepareBottleShelf(db,owner,day,admin,true);
  const bottles = bottleProgress(wallet.bottles);
  const {mode, cap, revision} = ownerSettings(wallet);
  const shared = partner ? inkBalance(wallet, partner.wallet, false) : null;
  const checkedIn = wallet.lastCheck === day;
  return {id, email: verifiedEmail, name: owner.name, inviteCode: owner.invite_code,
    unreadComments: await unreadCommentCount(db,id),
    bottles, checkedIn, streak: wallet.streak, nextCheckInReward: rewardAt(wallet.streak + 1),
    checkInPreview: checkInPreview(wallet), permanentInk: wallet.permanent, pendingPermanentInk: wallet.pending,
    ...await teamProfile(db,owner,roster),
    coupons: wallet.coupons, friends, pool: partner ? {partnerId: partner.id, partnerName: partner.name,
      remaining: shared.remaining, capacity: shared.capacity} : null,
    ...(admin ? {isAdmin: true, ownerInk: {canLink: false, mode, cap, revision}} : {}),
    ink: inkBalance(wallet, peers.map(row => row.wallet), admin)};
}
async function modifyAccount(db, id, path, body, day, verifiedEmail) {
  await mutate(async () => {
    const owner = await member(db, id, day), wallet = owner.wallet;
    const batch = [];
    if (path === 'check-in') checkIn(wallet);
    else if (path === 'coupons/redeem') {
      const index = wallet.coupons.findIndex(coupon => coupon.id === body.id);
      expect(index >= 0, 409, 'This coupon is no longer available.');
      wallet.bonus += wallet.coupons.splice(index, 1)[0].amount;
    } else {
      const leaving = path === 'pool/leave';
      const friendId = leaving ? wallet.partner : body.friendId;
      expect(typeof friendId === 'string' && friendId !== id, 400, 'Choose a friend from your invitations.');
      const friend = await member(db, friendId, day);
      expect(friend && (friend.inviter_id === id || owner.inviter_id === friendId), 403, 'Shared tanks require an invitation between these two accounts.');
      const other = friend.wallet;
      if (leaving) {
        expect(other.partner === id && wallet.partner === friendId, 409, 'This shared tank is no longer active.');
        wallet.partner = other.partner = null;
        wallet.collaborations[friendId] = other.collaborations[id] = 'used';
      } else {
        expect(!wallet.partner && !other.partner && !wallet.team && !other.team, 409, 'One of you is already in a shared tank or Ink Team.');
        const status = wallet.collaborations[friendId] || 'available';
        expect(status !== 'used', 409, 'You already used your collaboration with this friend.');
        if (status === 'incoming' && other.collaborations[id] === 'outgoing') {
          wallet.partner = friendId;
          other.partner = id;
          wallet.collaborations[friendId] = other.collaborations[id] = 'active';
        } else if (status === 'available') {
          wallet.collaborations[friendId] = 'outgoing';
          other.collaborations[id] = 'incoming';
        }
      }
      batch.push(saveWallet(db, friend));
    }
    batch.push(saveWallet(db, owner));
    await db.batch(batch);
  });
  return json({user: await profile(db, id, day, verifiedEmail)});
}

async function changeOwnerInk(db, id, path, body, day, verifiedEmail) {
  expect(verifiedEmail === adminEmail, 403, 'Only the wall administrator can change these settings.');
  if (path === 'owner/link') {
    expect(body.memberId === id, 409, 'Sign in to the wall account you want to link.');
  } else {
    expect(!Object.hasOwn(body, 'memberId') || body.memberId === id, 403, 'You may change only your own Ink.');
    expect(['standard', 'unlimited', 'limited'].includes(body.mode), 400, 'Choose a valid Ink mode.');
    const cap = body.mode === 'limited' ? body.cap : null;
    expect(body.mode !== 'limited' || (Number.isSafeInteger(cap) && cap >= 0), 400, 'Use a nonnegative whole-number cap.');
    expect(Number.isSafeInteger(body.revision) && body.revision >= 0, 400, 'Reopen your Ink settings and try again.');
    expect(typeof body.requestId === 'string' && /^[a-z0-9-]{8,80}$/i.test(body.requestId), 400, 'This change needs a request ID.');
    await mutate(async () => {
      const owner = await member(db, id, day);
      const settings = ownerSettings(owner.wallet);
      if (settings.requestId === body.requestId) return;
      expect(settings.revision === body.revision, 409, 'Your settings changed. Reopen Owner Ink to edit the latest cap.');
      owner.wallet.ownerInk = {policy: 2, mode: body.mode, cap, spent: 0, revision: settings.revision + 1, requestId: body.requestId};
      await db.batch([saveWallet(db, owner)]);
    });
  }
  return json({user: await profile(db, id, day, verifiedEmail)});
}

function moderationMember(row) {
  return {id: row.id, name: row.name, remaining: remaining(row.wallet), revision: row.revision, day: row.wallet.day};
}

async function searchMembers(db, adminId, query, day) {
  const term = (query || '').trim();
  expect(term.length <= 254, 400, 'Use a shorter search.');
  const rows = await db.prepare(`SELECT m.id, m.name, m.wallet, m.revision FROM members m
    LEFT JOIN email_identities i ON i.member_id = m.id
    WHERE m.id <> ? AND (instr(lower(m.name), lower(?)) > 0 OR instr(m.id, lower(?)) = 1 OR coalesce(i.email,m.email) = lower(?))
    ORDER BY name COLLATE NOCASE, id LIMIT 25`).bind(adminId, term, term, term).all();
  return json({members: rows.results.map(row => moderationMember(account(row, day)))});
}

async function removePost(db, input, day) {
  const id = string(input.postId, 64, 'Choose a published post.');
  return mutate(async () => {
    const row = await db.prepare(`SELECT p.board,p.member_id,p.body<>'' AS visible,
      coalesce(i.email,m.email)=? OR EXISTS(SELECT 1 FROM owner_link WHERE slot=2 AND member_id=m.id) AS isAdmin
      FROM posts p JOIN members m ON m.id=p.member_id LEFT JOIN email_identities i ON i.member_id=m.id
      WHERE p.id=?`).bind(adminEmail,id).first();
    expect(row,404,'Post not found.');
    if (row.visible) {
      const author = await member(db,row.member_id,day);
      const statements = [];
      if (await initializeBottleShelf(db,author,row.isAdmin)) statements.push(saveWallet(db,author));
      // Preserve the submission key and notify clients by advancing the sequence.
      statements.push(removePostContent(db,id,row.isAdmin),
        db.prepare('DELETE FROM wall_events WHERE post_id = ?').bind(id),
        db.prepare('DELETE FROM comments WHERE post_id = ?').bind(id));
      await db.batch(statements);
    }
    return json({removedId:id,board:row.board});
  });
}

async function listPosts(db, url, replay=false) {
  const board = boardId(url.searchParams.get('board') || 'main');
  const after = Number(url.searchParams.get('after') || 0);
  expect(Number.isSafeInteger(after) && after >= 0, 400, 'Invalid wall cursor.');
  let through=Number.MAX_SAFE_INTEGER;
  if (replay) {
    through=url.searchParams.has('through') ? Number(url.searchParams.get('through')) :
      await db.prepare("SELECT coalesce(max(sequence),0) AS last FROM posts WHERE board=? AND body<>''")
        .bind(board).first('last');
    expect(Number.isSafeInteger(through) && through>=0,400,'Invalid replay cursor.');
  }
  const snapshot=replay ? {snapshotThrough:through} : {};
  const sizes = await db.prepare(`SELECT sequence, length(CAST(body AS BLOB)) AS size FROM posts
    WHERE board=? AND sequence>? AND sequence<=? ${replay ? "AND body<>''" : ''} ORDER BY sequence LIMIT 61`)
    .bind(board, after,through).all();
  let upper = after, bytes = 0, count = 0;
  for (const row of sizes.results) {
    if (count >= 60 || (count && bytes + row.size > 2 * 1024 * 1024)) break;
    upper = row.sequence;
    bytes += row.size;
    count++;
  }
  if (!count) return json({posts: [], removedIds: [], through: after, nextCursor: null, ...snapshot});
  const rows = await db.prepare(attributedPosts+' WHERE p.board=? AND p.sequence>? AND p.sequence<=? ORDER BY p.sequence')
    .bind(board, after, upper).all();
  const posts = [], removedIds = [];
  for (const row of rows.results) {
    if (row.body === '') {
      if(!replay)removedIds.push(row.id);
    }
    else posts.push(attributedMark(row));
  }
  return json({posts, removedIds, through: upper, nextCursor: count < sizes.results.length ? upper : null, ...snapshot});
}

function confirmedPost(row) {
  expect(row.body !== '', 410, 'This post has been removed from the wall.');
  return {...JSON.parse(row.body), sequence: row.sequence};
}

async function publish(db, id, input, day, verifiedEmail, time) {
  expect(input.expectedMemberId === undefined || input.expectedMemberId === id, 409,
    'Your wall account changed. Reopen the wall before posting.');
  const key = input.requestId;
  expect(typeof key === 'string' && /^[a-z0-9-]{8,80}$/i.test(key), 400, 'This submission needs a request ID.');
  const post = await mutate(async () => {
    const previous = await db.prepare('SELECT sequence, body FROM posts WHERE member_id = ? AND request_id = ?').bind(id, key).first();
    if (previous) return confirmedPost(previous);
    const limits = normalizeLimits(await readPublishedSetting(db,'limits'));
    const mark = await normalizeMark(input, db, id, limits);
    expect(input.expectedInkCost === undefined || input.expectedInkCost === mark.cost, 409,
      'Ink prices changed. Review the updated quote before posting.');
    const owner = await member(db, id, day);
    const {peers} = await sharingGroup(db,owner,day);
    const privateOwner = verifiedEmail === adminEmail;
    await prepareBottleShelf(db,owner,day,privateOwner);
    const charges=[];
    if (!chargePost(owner.wallet,peers.map(peer=>peer.wallet),mark.cost,privateOwner,charges)) {
      // A simultaneous retry could already have paid for this same submission.
      const paid = await db.prepare('SELECT sequence, body FROM posts WHERE member_id = ? AND request_id = ?').bind(id, key).first();
      if (paid) return confirmedPost(paid);
      throw new HttpError(409, 'This mark needs more ink than your tank holds.');
    }
    const data = {...mark, id: crypto.randomUUID(), authorName: owner.name, createdAt: new Date(time).toISOString()};
    const [authorCharge=0,...peerCharges]=charges;
    const chargedInk = peerCharges.reduce((total,amount)=>total+amount,authorCharge);
    const inkTool = mark.content.mediaType?.startsWith('image/') ? 'image' : mark.kind;
    owner.wallet.bottles.usage[mark.kind] += chargedInk;
    const statements = [saveWallet(db,owner),creditActivity(db,day,id,1,1,authorCharge)];
    // A roster change and any other post against this pool contend in the same
    // atomic batch. Credit each wallet only for the amount actually consumed.
    for (const [index,peer] of peers.entries()) {
      statements.push(saveWallet(db,peer));
      const used = peerCharges[index];
      if (used) statements.push(creditActivity(db,day,peer.id,0,0,used));
    }
    statements.push(db.prepare(`INSERT INTO posts(id,member_id,request_id,board,body,file_id,ink_tool,charged_ink)
      VALUES(?,?,?,?,?,?,?,?)`).bind(data.id,id,key,data.board,JSON.stringify(data),data.content.fileId || null,inkTool,chargedInk));
    const insertIndex=statements.length-1;
    statements.push(postEvent(db,time,id,data));
    const result = await db.batch(statements);
    return {...data, sequence: result[insertIndex].meta.last_row_id};
  });
  const user=await profile(db,id,day,verifiedEmail);
  return json({post:{...post,authorId:id,authorName:user.name},user});
}

/** @param {undefined | ((env: any, message: {email: string, code: string} | {type: 'team-invite', email: string, inviteId: string, url: string}) => Promise<void>)} [mailTransport] Server-side delivery adapter. */
export async function handleApi(request, env, now = new Date(), mailTransport) {
  try {
    const url = new URL(request.url), db = env.DB;
    expect(db, 503, 'The wall database is unavailable.');
    const path = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
    if (request.method === 'GET' && path === 'labs/published') return await publishedSettings(db);
    const day = campusDay(now), time = now.getTime();
    if (request.method === 'GET' && path === 'team/preview') return await previewTeamInvite(db,url.searchParams.get('token'),day);
    const publicBoard = request.method === 'GET' && (path === 'posts' || path.endsWith('/comments'));
    const session = publicBoard || path.startsWith('auth/') ? null : await activeSession(db, request, time, day);
    const verifiedEmail = session?.email;
    if (session && !session.seenToday) await creditActivity(db,day,session.id).run();
    const lab = /^owner\/labs\/(brushes|limits|bottle)$/.exec(path);
    if (path.startsWith('owner/') && !['owner/ink','owner/link'].includes(path)) {
      expect(session,401,'Sign in to your wall account to continue.');
      expect(verifiedEmail===adminEmail,403,'Only the wall administrator can access this.');
    }
    const commentPath = /^posts\/([^/]+)\/comments$/.exec(path);
    if (request.method === 'GET') {
      if (path === 'me/notifications') {
        expect(session,401,'Sign in to view comment notifications.');
        return await listNotifications(db,session.id,url.searchParams);
      }
      const notification = /^me\/notifications\/(\d+)\/post$/.exec(path);
      if (notification) {
        expect(session,401,'Sign in to view comment notifications.');
        return await notificationPost(db,session.id,Number(notification[1]));
      }
      if (path === 'team/search') {
        expect(session,401,'Sign in to search for team members.');
        return await searchTeamCandidates(db,session.id,day,url.searchParams);
      }
      const gallery = /^me\/drawings(?:\/([a-zA-Z0-9-]{1,64}))?$/.exec(path);
      if (gallery) {
        expect(session, 401, 'Sign in to view your posted drawings.');
        return gallery[1] ? await memberDrawing(db,session.id,gallery[1]) : await memberDrawings(db,session.id,url.searchParams);
      }
      if (path === 'me/brushes') {
        expect(session, 401, 'Sign in to your wall account to load your brushes.');
        return await readBrushPreferences(db, session.id);
      }
      if (lab) return await ownerLabSettings(db,lab[1]);
      if (path === 'owner/activity') return await activityReport(db,url,day,session.id);
      if (path === 'owner/timeline') return await timeline(db,url.searchParams);
      if (path === 'owner/timeline/wall') return await listPosts(db,url,true);
      if (path === 'owner/posts') return await moderationPosts(db,url);
      if (path === 'owner/post') return await adminPost(db,url.searchParams.get('id'));
      if (path === 'owner/member-ink') return await memberInk(db,session.id,url.searchParams.get('member'),day);
      if (path === 'me') {
        const headers = {};
        if (session && session.expires < time + (sessionTtl - 7 * 86400) * 1000) {
          const expires = time + sessionTtl * 1000;
          const updated = await db.prepare('UPDATE sessions SET expires = max(expires, ?) WHERE digest = ? AND expires > ?')
            .bind(expires, session.hash, time).run();
          if (updated.meta.changes) headers['set-cookie'] = cookie(session.token, request);
        }
        return json({user: await profile(db, session?.id, day, verifiedEmail)}, 200, headers);
      }
      if (path === 'posts') return await listPosts(db, url);
      if (path === 'owner/members') {
        const id = session?.id;
        expect(id, 401, 'Sign in to your wall account to continue.');
        expect(verifiedEmail === adminEmail, 403, 'Only the wall administrator can manage members.');
        return await searchMembers(db, id, url.searchParams.get('q'), day);
      }
      if (commentPath) return await listComments(db, commentPath[1], url.searchParams);
      if (path.startsWith('files/')) return await download(db, env.BUCKET, path.slice(6), session);
      throw new HttpError(404, 'Unknown wall endpoint.');
    }
    expect(request.method === 'POST', 405, 'Method not supported.');
    const origin = request.headers.get('origin');
    expect(!origin || origin === url.origin || request.headers.get('sec-fetch-site') === 'same-origin', 403, 'Submit this from the wall.');
    if (['auth/request-code','auth/verify-code','auth/finish'].includes(path))
      return await emailAuth(env, request, path, time, day, mailTransport);
    if (['register','login','resume'].includes(path)) throw new HttpError(410, 'Sign in using an email code.');
    const id = session?.id;
    if (path === 'logout') {
      if (session) await db.prepare('DELETE FROM sessions WHERE digest = ?').bind(session.hash).run();
      const pending = sessionToken(request, 'husky_wall_challenge');
      if (pending) await db.prepare('UPDATE email_challenges SET state = 2 WHERE id = ?').bind(await digest(pending)).run();
      return completedResponse(request, '', {user:null});
    }
    expect(id, 401, 'Sign in to your wall account to continue.');
    if (path === 'bottles/equip') {
      await equipBottle(db,id,await readJson(request,4096),day,verifiedEmail===adminEmail);
      return json({user:await profile(db,id,day,verifiedEmail)});
    }
    if (path.startsWith('team/')) {
      const extra = await changeTeam(env,id,path.slice(5),await readJson(request,4096),day,verifiedEmail,time,mailTransport);
      return json({user:await profile(db,id,day,verifiedEmail),...extra});
    }
    if (path === 'me/name') {
      const input=await readJson(request,4096);
      expect(input.expectedMemberId===id,409,'Your wall account changed. Reopen your profile to edit your name.');
      expect(input.memberId===undefined || input.memberId===id,403,'You can only change your own display name.');
      await db.prepare('UPDATE members SET name=? WHERE id=?').bind(displayName(input.name),id).run();
      return json({user:await profile(db,id,day,verifiedEmail)});
    }
    if (path === 'me/notifications/read') return await readNotifications(db,id,await readJson(request,4096));
    if (path === 'me/brushes') return await saveBrushPreferences(db, id, await readJson(request, 4096));
    if (lab) return await ownerLabSettings(db,lab[1],await readJson(request,16384));
    const previewUpload=/^files\/([^/]+)\/preview$/.exec(path);
    if (previewUpload) return await uploadPreview(db,env.BUCKET,request,id,previewUpload[1]);
    if (path === 'files') return await upload(db, env.BUCKET, request, id);
    if (path === 'posts') return await publish(db, id, await readJson(request, 1024 * 1024), day, verifiedEmail,time);
    if (commentPath) return await addComment(db, commentPath[1], id, await readJson(request, commentRowBytes, commentSizeError),time);
    if (path === 'owner/member-ink' || path === 'owner/reset-ink') {
      const input=await readJson(request,4096);
      if(path==='owner/reset-ink')input.action='refill';
      return await changeMemberInk(db,id,input,day);
    }
    if (path === 'owner/deduct-ink' || path === 'owner/remove-post') {
      expect(verifiedEmail === adminEmail, 403, 'Only the wall administrator can moderate the wall.');
      const input = await readJson(request, 4096);
      expect(input.expectedMemberId === undefined || input.expectedMemberId === id, 409, 'Your wall account changed. Reopen this action.');
      if(path==='owner/remove-post')return await removePost(db,input,day);
      expect(input.memberId!==id,400,'Choose another member.');
      return await changeMemberInk(db,id,{...input,expectedMemberId:id,action:'deduct'},day);
    }
    if (path === 'owner/link' || path === 'owner/ink') return await changeOwnerInk(db, id, path, await readJson(request, 4096), day, verifiedEmail);
    if (['check-in', 'coupons/redeem', 'pool', 'pool/leave'].includes(path)) return await modifyAccount(db, id, path, await readJson(request, 4096), day, verifiedEmail);
    throw new HttpError(404, 'Unknown wall endpoint.');
  } catch (error) {
    if (error instanceof HttpError) return json({error: error.message}, error.status);
    console.error('Wall data operation failed:', causeText(error));
    return json({error: 'The wall could not save or load your changes. Try again.'}, 500);
  }
}
