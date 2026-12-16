import { expect, HttpError, json, string } from './http.js';
import { teamRemaining, teamContribution } from './ink.js';
import { account, member, mutate, saveWallet, WalletChanged } from './wallet-store.js';
import { emailAddress } from './email-challenge.js';
import { sendTeamInviteEmail } from './email-delivery.js';
import { teamEvent } from './timeline.js';

const teamLimit = 5;
const inviteMissing = 'This team invitation is no longer available.';
const memberColumns = 'id, name, wallet, revision';
const teamActions = new Set(['create', 'invite', 'link', 'cancel', 'accept', 'join', 'decline', 'leave', 'remove', 'disband']);

function requireLeader(actor, teamId) {
  const team = actor.wallet.team;
  expect(team && team.leaderId === actor.id, 403, 'Only the team leader can do this.');
  expect(team.id === teamId, 409, 'Your team changed. Reopen Ink Team.');
  return team;
}

function isSoloTeamLeader(actor) {
  const team = actor.wallet.team;
  return team?.leaderId === actor.id && team.members?.length === 1 && team.members[0] === actor.id;
}

// Read the roster and all its wallets in one SQLite snapshot. The leader's
// ordered member IDs are authoritative. A member removed between reads retries.
export async function teamMembers(db, owner, day) {
  const {id, leaderId} = owner.wallet.team;
  const rows = await db.prepare(`SELECT ${memberColumns} FROM members WHERE id IN (
    SELECT j.value FROM members l, json_each(l.wallet,'$.team.members') j
    WHERE l.id=? AND json_extract(l.wallet,'$.team.id')=?)`).bind(leaderId, id).all();
  const byId = new Map(rows.results.map(row => [row.id, account(row,day)]));
  const leader = byId.get(leaderId);
  if (!leader || byId.get(owner.id)?.revision !== owner.revision) throw new WalletChanged();
  const roster = leader.wallet.team.members.map(memberId => byId.get(memberId));
  if (roster.some(row => row?.wallet.team?.id !== id || row.wallet.team.leaderId !== leaderId)) throw new WalletChanged();
  // The caller will charge/save this same owner object along with the peers.
  return roster.map(row => row.id === owner.id ? owner : row);
}

function tokenFor(leaderId, invite) {
  return leaderId + '.' + invite.id;
}

export async function teamProfile(db,owner,roster) {
  const inbox=owner.wallet.teamInvites || [];
  const team=roster[0]?.wallet.team;
  const issued=team && team.leaderId===owner.id ? team.outgoing : [];
  // Email and link invitations have their own labels. For invitations sent to
  // a member ID, use the live name on both ends without rewriting any wallet.
  const ids=[...inbox.map(item=>item.leaderId),...issued.filter(item=>item.kind==='member').map(item=>item.memberId)].filter(Boolean);
  const names=new Map();
  if (ids.length) {
    const {results}=await db.prepare('SELECT id,name FROM members WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids)).all();
    for(const row of results) names.set(row.id,row.name);
  }
  const teamInvites=inbox.map(item=>names.has(item.leaderId) ? {...item,leaderName:names.get(item.leaderId)} : item);
  if (!team) return {team:null,teamInvites};

  const members = roster.map(({id,name,wallet}) => {
    const contributed = teamContribution(wallet);
    return {id,name,contributed,remaining:teamRemaining(wallet),capacity:contributed};
  });
  const outgoing = issued.map(({id,kind,memberId,name}) => ({
    id,kind,memberId,name:kind==='member' ? names.get(memberId) ?? name : name,
    ...(kind==='link' ? {token:tokenFor(owner.id,{id})} : {})
  }));
  return {teamInvites,team:{id:team.id,name:team.name,leaderId:team.leaderId,members,outgoing,
    remaining:members.reduce((sum,m)=>Math.min(Number.MAX_SAFE_INTEGER,sum+m.remaining),0),capacity:members.reduce((sum,m)=>Math.min(Number.MAX_SAFE_INTEGER,sum+m.capacity),0)}};
}

export async function searchTeamCandidates(db, actorId, day, params) {
  const actor = await member(db,actorId,day);
  const team = requireLeader(actor, params.get('teamId'));
  const mode = params.get('mode'), term = (params.get('q') || '').trim();
  expect(['name','id'].includes(mode) && term.length > 0 && term.length <= 64, 400, 'Enter a name or member ID to search.');
  const field = mode === 'name' ? 'm.name' : 'm.id';
  const excluded = team.members.concat(team.outgoing.map(invite => invite.memberId).filter(Boolean));
  const rows = await db.prepare(`SELECT m.id,m.name FROM members m JOIN email_identities i ON i.member_id=m.id
    WHERE instr(lower(${field}),lower(?))>0 AND m.id NOT IN (SELECT value FROM json_each(?))
      AND (json_extract(m.wallet,'$.team') IS NULL OR (
        json_extract(m.wallet,'$.team.leaderId')=m.id AND json_array_length(m.wallet,'$.team.members')=1
        AND json_extract(m.wallet,'$.team.members[0]')=m.id))
      AND json_extract(m.wallet,'$.partner') IS NULL
      AND coalesce(json_array_length(m.wallet,'$.teamInvites'),0)<32
    ORDER BY lower(${field})=lower(?) DESC, instr(lower(${field}),lower(?)), m.name COLLATE NOCASE, m.id LIMIT 8`)
    .bind(term,JSON.stringify(excluded),term,term).all();
  return json({members:rows.results});
}

async function inviteByToken(db, token, day) {
  expect(typeof token === 'string' && /^[a-z0-9_-]{1,64}\.[a-f0-9-]{36}$/i.test(token), 404, inviteMissing);
  const [leaderId, inviteId] = token.split('.');
  const leader = await member(db,leaderId,day);
  const invite = leader?.wallet.team?.outgoing?.find(item => item.id === inviteId && item.kind !== 'member');
  expect(invite,404,inviteMissing);
  return {leader,invite};
}

export async function previewTeamInvite(db, token, day) {
  const {leader,invite} = await inviteByToken(db,token,day);
  return json({invite:{teamId:leader.wallet.team.id,teamName:leader.wallet.team.name,leaderName:leader.name,requiresEmail:invite.kind === 'email'}});
}

function takeInvite(team, invite) {
  team.outgoing = team.outgoing.filter(item => item.id !== invite.id);
}

function clearInbox(actor, inviteId) {
  if (actor.wallet.teamInvites) actor.wallet.teamInvites = actor.wallet.teamInvites.filter(item => item.id !== inviteId);
}

async function cancelInvite(db, leader, invite, day) {
  takeInvite(leader.wallet.team,invite);
  const changed = [leader];
  if (invite.memberId) {
    const recipient = await member(db,invite.memberId,day);
    clearInbox(recipient,invite.id);
    changed.push(recipient);
  }
  return changed;
}

async function redeemInvitation(db, actor, leader, invite, email, accept, day, expectedCurrentTeamId) {
  const team = leader.wallet.team;
  if (invite.kind === 'email') expect(invite.email === email, 403, 'Sign in with the email address that received this invitation.');
  if (invite.memberId) expect(invite.memberId === actor.id, 403, 'This invitation belongs to another member.');
  let changed = [leader,actor];
  if (accept) {
    const currentId = actor.wallet.team?.id ?? null;
    expect(expectedCurrentTeamId === undefined || expectedCurrentTeamId === currentId,409,'Your current team changed. Reopen the invitation.');
    expect(actor.id !== leader.id && currentId !== team.id,409,'You are already on this team.');
    expect(!actor.wallet.partner,409,'Leave your shared Ink tank before joining a team.');
    expect(!actor.wallet.team || isSoloTeamLeader(actor),409,'Your team has other members. Leave it before joining another team.');
    expect(team.members.length < teamLimit,409,'This team is full.');
    // Cross-invites may put the destination leader in the old team's outgoing
    // list. Both edits must use the same wallet and revision in the D1 batch.
    if (actor.wallet.team) changed = await disband(db,actor,day,new Map([[leader.id,leader]]));
    team.members.push(actor.id);
    actor.wallet.team = {id:team.id, leaderId:leader.id};
  }
  takeInvite(team,invite);
  clearInbox(actor,invite.id);
  return changed;
}

async function newInvite(db, leader, action, input, day, now) {
  const team = leader.wallet.team;
  const invite = {id:crypto.randomUUID(), kind:'link', name:'Share link'};
  const changed = [leader];
  if (action === 'invite') {
    const target = string(input.target,254,'Enter a member ID, invite code or email address.').trim();
    const byEmail = target.includes('@');
    let row;
    if (byEmail) {
      invite.kind = 'email';
      invite.email = emailAddress(target);
      invite.name = invite.email;
      row = await db.prepare('SELECT m.* FROM members m JOIN email_identities i ON i.member_id=m.id WHERE i.email=?').bind(invite.email).first();
    } else {
      invite.kind = 'member';
      row = await db.prepare(`SELECT m.* FROM members m JOIN email_identities i ON i.member_id=m.id
        WHERE m.id=? OR m.invite_code=? LIMIT 1`).bind(target,target.toUpperCase()).first();
      expect(row,404,'That member could not be found.');
      invite.name = row.name;
    }
    if (row) {
      const recipient = account(row,day);
      expect(recipient.id !== leader.id,400,'Choose someone else to invite.');
      expect(!recipient.wallet.team || isSoloTeamLeader(recipient),409,'This person is already on a team.');
      expect(!recipient.wallet.partner,409,'This person is already sharing an Ink tank.');
      invite.memberId = row.id;
      const inbox = recipient.wallet.teamInvites ||= [];
      expect(inbox.length < 32,409,'This person has too many pending team invitations. Try again later.');
      inbox.push({id:invite.id,teamId:team.id,teamName:team.name,leaderId:leader.id,leaderName:leader.name});
      changed.push(recipient);
    }
    expect(!team.outgoing.some(item => (invite.memberId && item.memberId === invite.memberId) ||
      (byEmail && item.email === invite.email)),409,'An invitation is already pending for this person.');
  }
  expect(team.members.length + team.outgoing.length < teamLimit,409,'All five places are taken or reserved. Cancel an invitation to free a place.');
  if (invite.kind === 'email') {
    // Revoking invites or disbanding a team doesn't reset its sender's quota.
    const recent = (leader.wallet.teamMailTimes || []).filter(time => time > now - 86400000);
    expect(recent.length < 24 && recent.filter(time => time > now-3600000).length < 8,429,'Please wait before sending another team email.');
    leader.wallet.teamMailTimes = [...recent,now];
  }
  team.outgoing.push(invite);
  return {changed, invite};
}

async function disband(db, leader, day, others = new Map()) {
  const team = leader.wallet.team;
  const ids = [...team.members.slice(1), ...team.outgoing.map(item => item.memberId)].filter(id => id && !others.has(id));
  if (ids.length) {
    const rows = await db.prepare(`SELECT ${memberColumns} FROM members WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all();
    for (const row of rows.results) others.set(row.id,account(row,day));
  }
  for (const id of team.members.slice(1)) {
    const other = others.get(id);
    if (other?.wallet.team?.id !== team.id) throw new WalletChanged();
    delete other.wallet.team;
  }
  for (const invite of team.outgoing) {
    if (invite.memberId) clearInbox(others.get(invite.memberId),invite.id);
  }
  delete leader.wallet.team;
  return [leader,...others.values()];
}

async function changeMembership(db, actor, action, input, day, email, now) {
  const ownTeam = actor.wallet.team;
  if (action === 'create') {
    expect(!actor.wallet.partner && !ownTeam,409,'Leave your current shared tank or Ink Team first.');
    const name = string(typeof input.name === 'string' ? input.name.trim() : '',48,'Enter a team name of 1–48 characters.');
    actor.wallet.team = {id:crypto.randomUUID(), name, leaderId:actor.id, members:[actor.id], outgoing:[]};
    return {changed:[actor]};
  }
  if (action === 'join') {
    const {leader,invite} = await inviteByToken(db,input.token,day);
    return {changed:await redeemInvitation(db,actor,leader,invite,email,true,day,input.expectedCurrentTeamId)};
  }
  if (action === 'accept' || action === 'decline') {
    const incoming = actor.wallet.teamInvites?.find(item => item.id === input.inviteId && item.teamId === input.teamId);
    expect(incoming,404,inviteMissing);
    const leader = await member(db,incoming.leaderId,day);
    const team = leader?.wallet.team;
    const invite = team?.outgoing?.find(item => item.id === incoming.id && item.memberId === actor.id);
    expect(team?.id === incoming.teamId && invite,404,inviteMissing);
    return {changed:await redeemInvitation(db,actor,leader,invite,email,action === 'accept',day,input.expectedCurrentTeamId)};
  }
  if (action === 'leave') {
    expect(ownTeam && ownTeam.id === input.teamId,409,'Your team changed. Reopen Ink Team.');
    expect(ownTeam.leaderId !== actor.id,409,'As leader, disband your team to leave it.');
    const leader = await member(db,ownTeam.leaderId,day);
    if (leader?.wallet.team?.id !== ownTeam.id || !leader.wallet.team.members?.includes(actor.id)) throw new WalletChanged();
    leader.wallet.team.members = leader.wallet.team.members.filter(id => id !== actor.id);
    delete actor.wallet.team;
    return {changed:[leader,actor]};
  }
  const team = requireLeader(actor,input.teamId);
  if (action === 'invite' || action === 'link') return newInvite(db,actor,action,input,day,now);
  if (action === 'cancel') {
    const invite = team.outgoing.find(item => item.id === input.inviteId);
    expect(invite,404,inviteMissing);
    return {changed:await cancelInvite(db,actor,invite,day)};
  }
  if (action === 'disband') return {changed:await disband(db,actor,day)};
  expect(input.memberId !== actor.id,400,'Disband the team to remove the leader.');
  expect(team.members.includes(input.memberId),404,'This member is no longer on your team.');
  const other = await member(db,input.memberId,day);
  if (other?.wallet.team?.id !== team.id) throw new WalletChanged();
  team.members = team.members.filter(id => id !== other.id);
  delete other.wallet.team;
  return {changed:[actor,other]};
}

export async function changeTeam(env, actorId, action, input, day, verifiedEmail, now, transport) {
  expect(teamActions.has(action),404,'Unknown team action.');
  expect(input.expectedMemberId === undefined || input.expectedMemberId === actorId,409,'Your wall account changed. Reopen Ink Team.');
  const db = env.DB;
  const invite = await mutate(async () => {
    const actor = await member(db,actorId,day);
    const previousTeam=actor.wallet.team;
    const {changed,invite} = await changeMembership(db,actor,action,input,day,verifiedEmail,now);
    const writes=changed.map(row => saveWallet(db,row));
    const nextTeam=actor.wallet.team;
    if(previousTeam?.id!==nextTeam?.id) {
      // A solo leader can dissolve one team and join another in one action.
      if(previousTeam) {
        if(previousTeam.leaderId===actorId)writes.push(teamEvent(db,now,actorId,'disbanded',previousTeam.name));
        else {
          const leader=changed.find(row=>row.id===previousTeam.leaderId);
          writes.push(teamEvent(db,now,actorId,'left',leader.wallet.team.name));
        }
      }
      if(nextTeam) {
        const leader=changed.find(row=>row.id===nextTeam.leaderId);
        writes.push(teamEvent(db,now,actorId,nextTeam.leaderId===actorId?'created':'joined',leader.wallet.team.name));
      }
    } else if(action==='remove') {
      writes.push(teamEvent(db,now,input.memberId,'removed',previousTeam.name));
    }
    await db.batch(writes);
    return invite;
  });
  if (invite?.kind === 'email') {
    // Delivery is outside the retried write transaction. On failure, release the
    // seat and remove the unsent invitation from the recipient's in-app inbox.
    try {
      await (transport || sendTeamInviteEmail)(env,{type:'team-invite',email:invite.email,inviteId:invite.id,
        url:'https://wall.example/?teamInvite=' + encodeURIComponent(tokenFor(actorId,invite))});
    } catch {
      await mutate(async () => {
        const leader = await member(db,actorId,day);
        const pending = leader.wallet.team?.outgoing?.find(item => item.id === invite.id);
        if (!pending) return;
        const changed = await cancelInvite(db,leader,pending,day);
        await db.batch(changed.map(row => saveWallet(db,row)));
      });
      throw new HttpError(503,'The invitation email could not be sent. Please try again shortly.');
    }
  }
  return invite?.kind === 'link' ? {token:tokenFor(actorId,invite)} : {};
}
