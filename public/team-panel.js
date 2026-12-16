import {createTeamInkVessel, inkState} from './ink-vessel.js';
import {dockLayouts, teamInkState, teamTankMembers} from './team-dock.js';

const format = new Intl.NumberFormat('en-US');
const layoutNames = {flank:'A · Arc',tuck:'B · Cluster',peek:'C · Cascade'};

function joinOptions(user, invitedTeamId) {
  const team=user?.team;
  if (team && invitedTeamId && team.id===invitedTeamId) return {blocked:true,note:"You're already on this team."};
  if (user?.pool) return {blocked:true,note:'End your shared Ink tank before joining a team.'};
  if (!team) return {blocked:false,note:''};
  if (team.leaderId===user.id && team.members.length===1) {
    const note='Joining will close your one-person team'+(team.outgoing?.length ? ' and cancel its pending invitations.' : '.');
    return {blocked:false,note};
  }
  return {blocked:true,note:team.leaderId===user.id ? 'Disband your current team before joining another.' : 'Leave your current team before joining another.'};
}

export function createTeamPanel({body, screen, getUser, button, escape, change, goToTeam, signIn, api, isCurrent}) {
  let confirmation = null;
  let linkToken = '';
  let previewSerial = 0;
  let displayedTeamId = null;
  let tankPaintings = [];

  function layoutLink(href = '/dock-layouts.html') {
    return '<a class="team-layout-link" href="'+escape(href)+'" target="_blank" rel="noopener" aria-label="Preview tank layouts (opens in a new tab)">Preview tank layouts</a>';
  }

  function wallLayout() {
    const layout = body.ownerDocument?.getElementById('wall-app')?.dataset.dock;
    return dockLayouts.includes(layout) ? layout : 'tuck';
  }

  function layoutsUrl(layout, count) {
    const query = new URLSearchParams({dock:layout,dockSample:count});
    const prefs = body.ownerDocument?.documentElement.dataset;
    if (prefs?.inkType) query.set('inkType',prefs.inkType);
    if (prefs?.inkRatio) query.set('inkRatio',prefs.inkRatio);
    return '/dock-layouts.html?'+query;
  }

  function updatePreviewLayout(layout) {
    if (!isCurrent('team-preview') || !dockLayouts.includes(layout)) return;
    const rack = body.querySelector('.team-tank-list');
    rack.setAttribute('data-tank-layout',layout);
    for (const choice of body.querySelectorAll('[data-sample-layout]')) {
      choice.setAttribute('aria-pressed',String(choice.dataset.sampleLayout === layout));
    }
    body.querySelector('.team-layout-link').setAttribute('href',layoutsUrl(layout,rack.dataset.count));
  }

  function invitations(user) {
    const incoming = user.teamInvites || [];
    if (!incoming.length) return '';
    const {blocked,note} = joinOptions(user);
    const rows = incoming.map(invite => '<li><div><strong>'+escape(invite.teamName)+'</strong><small>From '+escape(invite.leaderName)+'</small></div>'+
      '<div class="team-buttons" role="group" aria-label="Invitation to '+escape(invite.teamName)+'"'+(note ? ' aria-describedby="team-join-note"' : '')+'>'+
      (!blocked && invite.teamId!==user.team?.id ? button('team-accept','Join','acct-small team-join-button',invite.id) : '')+
      button('team-decline','Decline','acct-link acct-small',invite.id)+'</div></li>').join('');
    return '<section class="team-section team-incoming" aria-labelledby="team-invitations-title"><h3 id="team-invitations-title">Team invitations</h3>'+
      (note ? '<p id="team-join-note">'+escape(note)+'</p>' : '')+
      '<ul class="team-list" role="list">'+rows+'</ul></section>';
  }

  function entryBanner(title, description) {
    return '<div class="team-entry-banner"><div class="team-entry-art" aria-hidden="true"><span></span><span></span><span></span></div>'+
      '<div><h3>'+escape(title)+'</h3><p>'+escape(description)+'</p></div></div>';
  }

  function paintEntryBottles() {
    const fill = inkState({remaining:3,capacity:4});
    body.querySelectorAll('.team-entry-art > span').forEach((glass,index) => {
      // The three resting poses use the same glass and Ink as the wall dock.
      createTeamInkVessel(glass,index+1)(fill);
    });
  }

  function memberContributions(members, selfId, leaderId, canRemove) {
    const items = members.map(person => {
      const isSelf = person.id === selfId;
      const tags = [isSelf && person.name !== 'You' ? 'You' : '',person.id === leaderId ? 'Leader' : ''].filter(Boolean);
      return '<li class="team-member"><div><strong>'+escape(person.name)+'</strong>'+
        (tags.length ? '<small>'+tags.join(' · ')+'</small>' : '')+'</div>'+
        '<span class="team-member-contribution"><b>'+format.format(person.contributed ?? person.capacity)+'</b> Ink</span>'+
        (canRemove && !isSelf ? button('team-review-remove','Remove','acct-link acct-small',person.id) : '')+'</li>';
    }).join('');
    return '<section class="team-section" aria-labelledby="team-contributions-title"><h3 id="team-contributions-title">Contributed today</h3>'+
      '<ul class="team-list" role="list">'+items+'</ul></section>';
  }

  function tankRack(state, members, selfId, {sample = false, layout = wallLayout(), canInvite = false} = {}) {
    const glasses = members.map((person,index) => '<li class="team-tank" data-slot="'+index+'" data-self="'+(person.id === selfId)+'">'+
      '<div class="team-tank-glass"></div></li>').join('');
    return '<section class="team-rack" aria-labelledby="team-ink-title"><header class="team-total'+(canInvite ? ' team-total-with-invite' : '')+'">'+
      '<div'+(sample ? ' aria-live="polite" aria-atomic="true"' : '')+'><h3 id="team-ink-title">Shared Ink</h3>'+
      '<span class="sr-ink-status"><span data-team-remaining>'+format.format(state.left)+'</span> of '+format.format(state.capacity)+' Ink available</span></div>'+
      '<span>'+(sample ? 'Sample · ' : '')+members.length+' / 5 members</span>'+
      (canInvite ? button('team-inviter','Invite member','acct-primary') : '')+'</header>'+
      '<ul class="team-tank-list tank-composition" data-tank-layout="'+layout+'" data-count="'+members.length+'" aria-hidden="true">'+glasses+'</ul></section>';
  }

  function mountTanks(member) {
    const paintings = Array.from(body.querySelectorAll('.team-tank-glass'), (glass,index) => createTeamInkVessel(glass,index,index===0 ? member?.bottles?.equipped : null));
    tankPaintings = paintings;
    return state => paintings.forEach(paint => paint(state));
  }

  function disposeTanks() {
    for (const paint of tankPaintings) paint.dispose?.();
    tankPaintings = [];
  }

  function showPreview(sample, onSampleSpend, onLayoutChange) {
    const members = teamTankMembers(sample.team?.members || [sample],sample.id);
    const initial = teamInkState(sample);
    const resetAmount = sample.initialRemaining ?? initial.remaining;
    const layout = wallLayout();
    const choices = dockLayouts.map(value => '<button type="button" class="acct-btn" data-sample-layout="'+value+'" aria-pressed="'+
      (value === layout)+'">'+layoutNames[value]+'</button>').join('');
    screen('team-preview','Team tanks','<div class="team-panel"><div class="team-layout-picker" role="group" aria-label="Tank layout">'+choices+'</div>'+
      tankRack(initial,members,sample.id,{sample:true,layout})+memberContributions(members,sample.id,sample.team?.leaderId,false)+
      '<div class="acct-actions team-preview-actions"><button type="button" class="acct-btn acct-primary" data-sample-spend>Try 10 Ink</button>'+
      '<button type="button" class="acct-btn acct-link" data-sample-reset>Reset</button>'+layoutLink(layoutsUrl(layout,members.length))+'</div></div>');
    const paint = mountTanks(sample);
    const spend = body.querySelector('[data-sample-spend]'), reset = body.querySelector('[data-sample-reset]');
    const reading = body.querySelector('[data-team-remaining]');
    let remaining = initial.remaining;
    function update(amount) {
      remaining = amount;
      paint(inkState({remaining,capacity:initial.capacity}));
      reading.textContent = format.format(remaining);
      const focused = body.ownerDocument?.activeElement;
      spend.disabled = remaining < 10;
      reset.disabled = remaining === resetAmount;
      if (focused === spend && spend.disabled) reset.focus();
      if (focused === reset && reset.disabled) spend.focus();
    }
    function changeSample(amount) {
      update(amount);
      onSampleSpend?.(amount);
    }
    spend.addEventListener('click',() => { if (remaining >= 10) changeSample(remaining - 10); });
    reset.addEventListener('click',() => changeSample(resetAmount));
    for (const choice of body.querySelectorAll('[data-sample-layout]')) {
      choice.addEventListener('click',() => {
        const next = choice.dataset.sampleLayout;
        updatePreviewLayout(next);
        onLayoutChange?.(next);
      });
    }
    update(initial.remaining);
  }

  function show() {
    const user = getUser();
    if (!user) return signIn();
    confirmation = null;
    const team = user.team;
    displayedTeamId=team?.id ?? null;
    const ownerLayouts = user.isAdmin === true ? layoutLink() : '';
    if (!team) {
      const create = user.pool ? entryBanner('Start a team','End your current shared tank first. Then you can start a team or join one.')+
        button('pool','Open shared tank','acct-primary') :
        entryBanner('Start a team','You and up to four friends post from one Ink tank.')+
        '<form data-create-team class="acct-form team-create-form"><label class="acct-field"><span>Team name</span>'+
        '<input name="name" required pattern=".*\\S.*" maxlength="48" autocomplete="off"></label>'+
        '<button type="submit" class="acct-btn acct-primary">Create team</button></form>';
      screen('team','Team','<div class="team-panel team-entry">'+invitations(user)+create+ownerLayouts+'</div>');
      paintEntryBottles();
      return;
    }
    const leader = team.leaderId === user.id;
    const outgoing = leader ? team.outgoing || [] : [];
    const pending = outgoing.length ? '<section class="team-section"><h3>Pending invitations</h3><ul class="team-list">'+
      outgoing.map(invite => '<li><strong>'+escape(invite.kind === 'link' ? 'Invite link' : invite.name || invite.email || 'Email invite')+'</strong>'+
        '<div class="team-buttons">'+(invite.kind === 'link' && invite.token ? button('team-view-link','Link','acct-small',invite.id) : '')+
        button('team-cancel','Revoke','acct-link acct-small',invite.id)+'</div></li>').join('')+'</ul></section>' : '';
    const seats = team.members.length+outgoing.length;
    const state = teamInkState(user);
    const members = teamTankMembers(team.members,user.id);
    screen('team',team.name,'<div class="team-panel">'+invitations(user)+tankRack(state,members,user.id,{canInvite:leader && seats < 5})+
      memberContributions(members,user.id,team.leaderId,leader)+pending+'<div class="acct-actions">'+
      button(leader ? 'team-review-disband' : 'team-review-leave',leader ? 'Disband team' : 'Leave team','acct-link')+'</div>'+ownerLayouts+'</div>');
    body.querySelectorAll('.team-member').forEach((item,index) => {
      item.querySelector('[data-act="team-review-remove"]')?.setAttribute('aria-label','Remove '+members[index].name);
    });
    mountTanks(user)(state);
  }

  function review(type,id) {
    const user = getUser(), team = user?.team;
    if (!team) return goToTeam();
    const person = team.members.find(member=>member.id === id);
    if ((type === 'remove' && (!person || person.id === user.id)) || (type !== 'leave' && team.leaderId !== user.id)) return;
    confirmation = {type,teamId:team.id,memberId:person?.id,expectedMemberId:user.id};
    const title = type === 'remove' ? 'Remove '+person.name+'?' : type === 'leave' ? 'Leave '+team.name+'?' : 'Disband '+team.name+'?';
    const message = type === 'disband' ? 'All members will lose access to this team’s shared Ink tank.' :
      type === 'remove' ? 'They will lose access to this team’s shared Ink tank.' : 'You will lose access to this team’s shared Ink tank.';
    screen('team-confirm',title,'<p>'+message+'</p><div class="acct-actions">'+button('team-apply',type === 'disband' ? 'Disband team' : type === 'leave' ? 'Leave team' : 'Remove member','acct-primary')+
      button('team','Cancel','acct-link')+'</div>','[data-act=team]');
  }

  async function preview(token) {
    linkToken = token;
    const serial = ++previewSerial;
    screen('team-join','Team invitation','<p role="status">Opening invitation…</p>');
    let invite, failure;
    try { ({invite} = await api('team/preview?token='+encodeURIComponent(token))); }
    catch (error) { failure = error.message || 'This invitation is unavailable.'; }
    if (!isCurrent('team-join') || serial !== previewSerial) return;
    if (!invite) { screen('team-join','Team invitation','<p role="alert">'+escape(failure)+'</p>'); return; }
    const user = getUser(), {blocked,note} = joinOptions(user,invite.teamId);
    displayedTeamId=user?.team?.id ?? null;
    const text = note || (invite.requiresEmail && !user ? 'Sign in with the email that got the invite.' : 'Join to post from the same Ink tank.');
    screen('team-join',invite.teamName,'<div class="team-entry">'+entryBanner(invite.leaderName+' invited you',text)+
      (blocked ? button(user.team ? 'team' : 'pool',user.team ? 'Open my team' : 'Open shared tank','acct-primary') :
        button(user ? 'team-join-now' : 'team-sign-in',user ? 'Join team' : 'Sign in to join','acct-primary'))+'</div>');
    paintEntryBottles();
  }

  function refreshPreview(previousUser) {
    const user=getUser();
    if (linkToken && (previousUser?.id!==user?.id || previousUser?.team?.id!==user?.team?.id ||
      joinOptions(previousUser).note!==joinOptions(user).note)) void preview(linkToken);
  }

  function forgetLink() {
    const url = new URL(location.href);
    if (url.searchParams.has('teamInvite')) {
      url.searchParams.delete('teamInvite');
      history.replaceState(history.state,'',url);
    }
    linkToken = '';
  }

  function viewLink(id) {
    const invite = getUser()?.team?.outgoing?.find(entry=>entry.id === id && entry.kind === 'link');
    if (!invite?.token) return goToTeam();
    const url = new URL('/',location.href);
    url.searchParams.set('teamInvite',invite.token);
    screen('team-link','Invite link','<label class="acct-field"><span>One person can join with this link.</span>'+
      '<input class="team-copy-field" readonly value="'+escape(url.href)+'"></label><div class="acct-actions">'+
      button('team-copy','Copy link','acct-primary')+button('team','Back to team','acct-link')+'</div>');
  }

  async function copyLink(target) {
    const field = target.closest('section')?.querySelector('.team-copy-field');
    if (!field) return;
    try { await navigator.clipboard.writeText(field.value); target.textContent = 'Copied'; }
    catch { field.focus(); field.select(); }
  }

  function click(action, target) {
    const id = target.dataset.id;
    const user = getUser();
    if (action === 'team-sign-in') { signIn(()=>preview(linkToken)); return; }
    if (!user) return;
    if (action.startsWith('team-review-')) return review(action.slice(12),id);
    if (action === 'team-apply') {
      if (confirmation?.expectedMemberId !== user.id || confirmation.teamId !== user.team?.id) return goToTeam();
      const {type,...data} = confirmation;
      change(type,data,goToTeam);
    } else if (action === 'team-accept' || action === 'team-decline') {
      const invite = user.teamInvites?.find(item=>item.id === id);
      if (invite) {
        const data={teamId:invite.teamId,inviteId:id};
        if (action==='team-accept') data.expectedCurrentTeamId=displayedTeamId;
        change(action.slice(5),data,goToTeam);
      }
    } else if (action === 'team-cancel' && user.team?.leaderId === user.id) {
      change('cancel',{teamId:user.team.id,inviteId:id},goToTeam);
    } else if (action === 'team-join-now' && linkToken) {
      change('join',{token:linkToken,expectedCurrentTeamId:displayedTeamId},()=>{forgetLink(); goToTeam();});
    } else if (action === 'team-view-link') viewLink(id);
    else if (action === 'team-copy') void copyLink(target);
  }

  return {show,showPreview,updatePreviewLayout,preview,refreshPreview,forgetLink,click,disposeTanks};
}
