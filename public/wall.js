import { bindInkBottle, bindWallHusky, createInkVessel, describeInk } from './ink-vessel.js';
import { createTeamBottles, dockLayouts, dockReading, sampleDockMember, teamInkState } from './team-dock.js';
import { createWallEditor } from './editor.js';
import { createCampusMap, WALLS } from './map.js';
import { createAccountUI } from './account.js';
import { createCommentInbox } from './comment-inbox.js';
import { createCommentUI } from './comments.js';
import { createWallPublisher } from './wall-publishing.js';
import { createPollingRead, mergeWallChanges } from './wall-sync.js';

const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const comparison = params.get('study') === '1' && window.parent !== window;
const canvas = byId('wall-canvas');
const press = byId('wall-app').dataset.edition === 'press';
const browseWalls = byId('browse-walls');
const commentDialog = byId('comment-dialog');
let comments, inbox;
let replyAfterSignIn = params.get('replyTo');
const posts = new Map();
const removedPosts = new Set();
let member = null;
let editor;
let currentBoard = 'main';
let mapOpen = false;
let draftCost = 0;
let userRevision = 0;
let boardRevision = 0;
let fetchedThrough = 0;
const publisher = createWallPublisher(api,() => editor?.clearDrafts());
let wallReads, profileReads;
let toastTimer;

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 2600);
}
async function api(path, data, mediaType, expectedMemberId) {
  if (comparison) throw new Error('Open the full version to post.');
  const options = { credentials: 'same-origin', cache: 'no-store' };
  if (data !== undefined) {
    options.method = 'POST';
    options.headers = {'Content-Type': mediaType || 'application/json'};
    if (expectedMemberId) options.headers['X-Wall-Expected-Member'] = expectedMemberId;
    options.body = mediaType ? data : JSON.stringify(data);
  }
  const response = await fetch('/api/' + path, options);
  let result;
  try { result = await response.json(); }
  catch { throw new Error('Could not reach the wall. Please try again.'); }
  if (!response.ok) {
    const error = new Error(result.error || 'Please try again.');
    error.status = response.status;
    error.retryAfter = Number(response.headers.get('Retry-After')) || 0;
    throw error;
  }
  return result;
}
const compactInk = new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
const workspace = byId('wall-app');
const studio = workspace.hasAttribute('data-studio');
let chosenDock = dockLayouts.includes(params.get('dock')) ? params.get('dock') : null;
let sample = chosenDock && studio ? sampleDockMember(Number(params.get('dockSample'))) : null;
function displayMember() {
  return sample && !workspace.classList.contains('editing') ? sample : member;
}
function openSampleTanks() {
  if (!sample) return;
  const current = sample;
  current.initialRemaining ??= current.ink.remaining;
  account.showTeamPreview(current, remaining => {
    if (sample !== current) return;
    current.ink.remaining = remaining;
    if (current.team) current.team.remaining = remaining;
    paintBottle();
  }, layout => {
    if (current !== sample || !dockLayouts.includes(layout)) return;
    chosenDock = layout;
    syncDock();
    if (window.parent === window) {
      const url = new URL(location.href);
      url.searchParams.set('dock',layout);
      history.replaceState(history.state,'',url);
    } else window.parent.postMessage({type:'husky-tank-layout',layout},location.origin);
  });
}
const renderTeam = studio ? createTeamBottles(byId('team-bottles'),id => {
  if (sample && displayMember() === sample) openSampleTanks();
  else if (member?.id === id) account.showBottles();
  else account.showTeam();
}) : null;
function syncDock() {
  if (!studio) return;
  const shown = displayMember();
  const inTeam = Boolean(shown?.team?.members.length);
  const layout = chosenDock || 'tuck';
  byId('team-bottles').dataset.tankLayout = layout;
  workspace.dataset.dock = layout;
  const husky = byId('mascot-btn');
  const host = layout === 'tuck' ? workspace : workspace.querySelector('.dock-objects');
  if (husky.parentElement !== host) host.append(husky);
  workspace.toggleAttribute('data-team-dock',inTeam);
  byId('team-tank').hidden = !inTeam;
}
const paintVessel = createInkVessel(byId('tank-drawing'),params.get('tank') || 'round');
function paintBottle() {
  const shown = displayMember();
  paintVessel.setSkin?.(shown?.bottles?.equipped);
  const {state,caption} = dockReading(shown,draftCost,{studio,sample:Boolean(sample && shown === sample)});
  const sampleView=sample && shown===sample;
  const destination=sampleView ? 'Preview tanks' : 'Open Bottle collection';
  const captionNode = byId('tank-caption');
  if (captionNode) captionNode.hidden=!sampleView;
  if (studio) {
    paintVessel.setActive?.(!shown?.team?.members.length);
    renderTeam(shown,draftCost,{sample:Boolean(sample && shown === sample)});
    if (shown?.team?.members.length) {
      const pool = teamInkState(shown,draftCost);
      const draft = byId('team-draft');
      const privateDraft = draftCost > 0 && !pool.cost;
      draft.textContent = privateDraft ? (state.over ? state.over+' over your balance' : 'Draft −'+draftCost+' from your Ink') :
        pool.over ? pool.over+' over budget' : '';
      draft.hidden = !draft.textContent;
      byId('team-tank').classList.toggle('over',pool.over>0 || privateDraft && state.over>0);
      const status = byId('team-status');
      const label = 'Shared Ink. '+describeInk(pool)+(privateDraft ? ' '+draft.textContent : '');
      if (status.textContent !== label) status.textContent = label;
      return;
    }
  }
  paintVessel(state);
  const button = byId('tank-info');
  const owner = caption === 'You' && shown?.name ? 'Your ink, '+shown.name : caption;
  const label = (owner ? owner+'. ' : '')+describeInk(state);
  const status = byId('ink-status');
  if (status.textContent !== label) status.textContent = label;
  button.classList.toggle('over',state.over>0);
  button.setAttribute('aria-label',destination+'. '+label);
  button.title = sampleView ? destination : '';
  if (press) {
    const reading = byId('ink-reading');
    const amount = state.unlimited ? '∞' : state.left >= 10000 ? compactInk.format(state.left) : state.left.toLocaleString();
    reading.textContent = member ? 'Bottles · '+amount+' Ink' : 'Bottles';
  }
}
function setUser(next) {
  const previous = member;
  member = next;
  inbox?.update(next);
  editor?.setBrushMember?.(next?.id ?? null);
  if (previous?.id !== next?.id) {
    publisher.setMember(next?.id);
    if (previous) comments?.resetAccount();
    else comments?.refreshAccount();
  } else if (previous?.isAdmin !== next?.isAdmin || previous?.name !== next?.name) comments?.refreshAccount();
  if (next?.id && (previous?.id!==next.id || previous?.name!==next.name)) {
    if (mergeWallChanges(posts,removedPosts,posts.values(),[],next)) editor?.setPosts(sortedPosts());
    comments?.refreshAuthor();
  }
  userRevision++;
  byId('avatar').classList.toggle('logged', Boolean(member));
  byId('avatar-initials').textContent = member ? member.name.trim().split(/\s+/).slice(0,2).map(word => Array.from(word)[0]).join('').toUpperCase() : '';
  byId('profile-name').textContent = member?.name || 'Sign in';
  byId('admin-btn').hidden = member?.isAdmin !== true;
  const count = member?.teamInvites?.length || 0;
  const countBadge = byId('team-invite-count');
  countBadge.hidden = !count;
  countBadge.textContent = count > 9 ? '9+' : String(count);
  const accountLabel = member ? 'Open account for '+member.name : 'Sign in';
  byId('profile-btn').setAttribute('aria-label',accountLabel);
  byId('team-btn').setAttribute('aria-label',count ? 'Team, '+count+' pending invitation'+(count===1?'':'s') : 'Team');
  const ticketCount = member?.coupons?.filter(coupon=>coupon.reason==='Friend invitation').length || 0;
  const ticketBadge = byId('invite-ticket-count');
  if (ticketBadge) {
    ticketBadge.hidden = ticketCount === 0;
    ticketBadge.textContent = ticketCount > 99 ? '99+' : String(ticketCount);
  }
  const inviteLabel = 'Invite a friend for a +50 Ink ticket';
  byId('invite-ticket').setAttribute('aria-label',ticketCount
    ? inviteLabel+', '+ticketCount+' unused friend invitation '+(ticketCount===1 ? 'ticket' : 'tickets')
    : inviteLabel);
  byId('profile-id').textContent = member ? 'ID: '+member.id.slice(0,8).toUpperCase() : 'ID: —';
  syncDock();
  paintBottle();
  editor?.refresh();
}
function sortedPosts() {
  return [...posts.values()].sort((a,b) => a.sequence - b.sequence);
}
function showPostCount(message) {
  if (!press) return;
  byId('wall-app').dataset.populated = String(posts.size > 0);
  const status = message ?? (posts.size === 1 ? '1 post' : posts.size+' posts');
  if (byId('mark-count').textContent !== status) byId('mark-count').textContent = status;
}
function mergePosts(items,removedIds = []) {
  const changed = mergeWallChanges(posts,removedPosts,items,removedIds,member);
  for (const id of removedIds) {
    comments?.removePost(id);
    if (replyAfterSignIn === id) setReplyTarget(null);
  }
  if (changed) editor.setPosts(sortedPosts());
  showPostCount();
  resumeComment();
  return changed;
}
async function submit(payload,file) {
  const identity=publisher.identity,nameAtStart=member?.name;
  try {
    const response = await publisher.publish(payload,file);
    if (identity===publisher.identity) {
      const newerName=member?.id===response.user?.id && member?.name!==nameAtStart;
      setUser(newerName ? {...response.user,name:member.name} : response.user);
    }
    if (payload.board === currentBoard) {
      mergePosts([response.post]);
      if (!document.hidden) void wallReads.run(true);
    }
    return response.post;
  } catch (error) {
    await refreshUser().catch(() => {});
    throw error;
  }
}
editor = createWallEditor({
  board: canvas, panel: byId('editor-panel'),
  getBoardId: () => currentBoard, getInk: () => member?.ink.unlimited ? Infinity : (member?.ink.remaining ?? (comparison ? 50 : 0)),
  onCost: value => { draftCost = value; paintBottle(); },
  onMode: mode => {
    byId('wall-app').classList.toggle('editing',Boolean(mode));
    document.querySelector('.side-rail').classList.toggle('editing',Boolean(mode));
    if (sample) { syncDock(); paintBottle(); }
    if (mode && !comparison && !document.hidden) void profileReads?.run().catch(() => {});
  },
  onOpenPost: (post,trigger) => { if (!comparison && !mapOpen) comments.open(post,trigger); },
  guardDrop: action => {
    if (comparison || mapOpen) return false;
    const identity = publisher.identity;
    account.guard(() => { if (!identity.id || identity === publisher.identity) action(); });
    return !identity.id;
  },
  submit, notify
});
const map = createCampusMap({
  trigger: byId('map-btn'), current:currentBoard, onSelect:selectBoard,
  onToggle(open) {
    mapOpen = open;
    document.body.classList.toggle('map-open',open);
    document.querySelector('.side-rail').inert = open;
    if (press) {
      browseWalls.setAttribute('aria-expanded',String(open));
      document.querySelector('.masthead').inert = open;
      document.querySelector('.sheet-footer').inert = open;
    }
  }
});
const account = createAccountUI({
  dialog:byId('account-dialog'), api, getUser:()=>member, getDraftCost:()=>draftCost, setUser,
  notify, onNotifications:()=>inbox.open()
});
let failedToRead = false;
async function loadPosts(revision = boardRevision) {
  let changed = false;
  let cursor = fetchedThrough;
  try {
    do {
      const result = await api('posts?board='+encodeURIComponent(currentBoard)+'&after='+cursor);
      if (revision !== boardRevision) return false;
      if (mergePosts(result.posts,result.removedIds)) changed = true;
      fetchedThrough = Math.max(fetchedThrough,result.through ?? result.posts.at(-1)?.sequence ?? 0);
      cursor = result.nextCursor;
    } while (cursor !== null && !document.hidden);
    failedToRead = false;
  } catch {
    if (revision === boardRevision && !failedToRead) {
      failedToRead = true;
      if (!posts.size) showPostCount('Reconnecting…');
      notify('Reconnecting to the wall…');
    }
  }
  return changed;
}
function selectBoard(id, {fromHistory=false} = {}) {
  const wall = WALLS.find(item => item.id === id);
  if (!wall || (id !== currentBoard && !editor.close())) return false;
  const changedBoard = boardRevision > 0 && id !== currentBoard;
  if (changedBoard && replyAfterSignIn && !fromHistory) setReplyTarget(null);
  currentBoard = id;
  boardRevision++;
  failedToRead = false;
  fetchedThrough=0;
  posts.clear();
  removedPosts.clear();
  showPostCount(comparison ? undefined : 'Loading posts…');
  editor.setPosts([]);
  byId('wall-app').dataset.wall = id;
  const title = press ? wall.title.replace(/ Board$/, ' board') : wall.title;
  byId('board-name').textContent = title;
  if (press) {
    browseWalls.setAttribute('aria-label','Choose a wall. Current wall: '+title);
  } else {
    byId('board-meta').hidden = id === 'main';
    const building = byId('board-building');
    building.textContent = wall.building;
    building.hidden = wall.title === wall.building+' Board';
  }
  const homeUrl = new URL(location.href);
  homeUrl.searchParams.delete('wall');
  byId('board-home').href = homeUrl.pathname+homeUrl.search;
  map.setCurrent(id);
  if (!comparison) {
    const url = new URL(location.href);
    if (id === 'main') url.searchParams.delete('wall'); else url.searchParams.set('wall',id);
    if (changedBoard && !fromHistory) history.pushState(history.state,'',url);
    else if (url.href !== location.href) history.replaceState(history.state,'',url);
    wallReads.reset();
    if (!document.hidden) void wallReads.run(true);
  }
  return true;
}
function setReplyTarget(id) {
  replyAfterSignIn = id;
  const url = new URL(location.href);
  if (id) url.searchParams.set('replyTo',id); else url.searchParams.delete('replyTo');
  history.replaceState(history.state,'',url);
}
function resumeComment() {
  if (!replyAfterSignIn || !member || byId('account-dialog').open || mapOpen) return;
  const post = posts.get(replyAfterSignIn);
  if (!post) return;
  setReplyTarget(null);
  comments.open(post,canvas.querySelector('[data-post-id="'+CSS.escape(post.id)+'"]'));
}
inbox=createCommentInbox({
  dialog:byId('notification-dialog'),trigger:byId('notification-btn'),badge:byId('notification-count'),
  announcement:byId('notification-announcement'),api,getUser:()=>member,
  boardTitle:id=>WALLS.find(wall=>wall.id===id)?.title || id,
  openThread(post,sequence,trigger) {
    if (editor.hasDraft() && !editor.close()) return false;
    if (mapOpen) map.close();
    if (post.board!==currentBoard && !selectBoard(post.board)) return false;
    if (removedPosts.has(post.id)) throw Object.assign(new Error('This post was removed.'),{status:404});
    mergePosts([post]);
    comments.open(posts.get(post.id),trigger,sequence);
    return true;
  },
  onAccountChange() {
    setUser(null);
    profileReads.reset();
    void profileReads.run(true).catch(()=>{});
  },
  onCount(id,count) {
    if (member?.id!==id || member.unreadComments===count) return;
    // Another tab or an older in-flight receipt may already have cleared more alerts.
    setUser({...member,unreadComments:Math.min(member.unreadComments ?? count,count)});
    if (!document.hidden) void profileReads.run(true).catch(()=>{});
  }
});
comments = createCommentUI({
  dialog:commentDialog, api, getUser:()=>member, onSeen:inbox.seen,
  onPostAuthor(post) { if (post.board===currentBoard && posts.has(post.id)) mergePosts([post]); },
  onRemoved(postId,board) {
    if (board === currentBoard) mergePosts([], [postId]);
    else comments.removePost(postId);
  },
  signIn(post) {
    setReplyTarget(post.id);
    account.guard(resumeComment);
  }
});
byId('account-dialog').addEventListener('close',()=>{
  if (!replyAfterSignIn || byId('account-dialog').open) return;
  if (member) resumeComment(); else setReplyTarget(null);
});
async function refreshUser() {
  const revision=userRevision;
  const response=await api('me');
  if (revision!==userRevision) return false;
  const previous=member;
  const changed = JSON.stringify(previous) !== JSON.stringify(response.user);
  if (changed || userRevision === 0) setUser(response.user);
  account.refresh(previous,!sample && !commentDialog.open && !byId('notification-dialog').open && !mapOpen && !editor.hasDraft());
  resumeComment();
  return changed;
}
wallReads = createPollingRead(loadPosts, () => editor.hasDraft() ? 8_000 : 32_000);
profileReads = createPollingRead(refreshUser, () =>
  member?.pool || member?.team || byId('account-dialog').open || byId('notification-dialog').open || editor.hasDraft() ? 8_000 : 64_000);
function sync(force = false) {
  if (document.hidden) return;
  comments.sync();inbox.sync();
  void wallReads.run(force);
  void profileReads.run(force).catch(() => {});
}
selectBoard(WALLS.some(wall=>wall.id===params.get('wall')) ? params.get('wall') : 'main');
if (!comparison) {
  window.addEventListener('popstate',()=>{
    const url = new URL(location.href);
    const requested = url.searchParams.get('wall') || 'main';
    const id = WALLS.some(wall=>wall.id===requested) ? requested : 'main';
    if (mapOpen) map.close();
    if (id !== currentBoard && !selectBoard(id,{fromHistory:true})) {
      // Keep the in-flight post on its original wall.
      if (currentBoard === 'main') url.searchParams.delete('wall'); else url.searchParams.set('wall',currentBoard);
      if (replyAfterSignIn) url.searchParams.set('replyTo',replyAfterSignIn); else url.searchParams.delete('replyTo');
      history.pushState(history.state,'',url);
      return;
    }
    replyAfterSignIn = url.searchParams.get('replyTo');
    resumeComment();
  });
  // Some phone browsers resize only their visual viewport while typing.
  const viewport = window.visualViewport;
  if (viewport) {
    const workspace = byId('wall-app');
    const sizeToKeyboard = () => {
      if (viewport.scale === 1 && window.innerHeight - viewport.height > 80) {
        workspace.style.setProperty('--editing-height',viewport.height+'px');
      } else workspace.style.removeProperty('--editing-height');
    };
    viewport.addEventListener('resize',sizeToKeyboard);
  }
}
byId('board-home').addEventListener('click',event=>{
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  if (selectBoard('main')) (browseWalls || byId('map-btn')).focus({preventScroll:true});
});
if (!comparison && params.get('type-study')==='1') {
  const switcher = byId('type-switch');
  const buttons = [...switcher.querySelectorAll('button')];
  function selectLettering(value) {
    document.documentElement.dataset.lettering = value;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.letter === value));
    const url = new URL(location.href);
    url.searchParams.set('lettering',value);
    history.replaceState(history.state,'',url);
    const homeUrl = new URL(byId('board-home').href);
    homeUrl.searchParams.set('lettering',value);
    byId('board-home').href=homeUrl.pathname+homeUrl.search;
  }
  for (const button of buttons) button.onclick=()=>selectLettering(button.dataset.letter);
  selectLettering(document.documentElement.dataset.lettering);
  switcher.hidden=false;
}
if (document.documentElement.dataset.editorUi === 'full') {
  const root = document.documentElement;
  document.addEventListener('keydown', () => { root.dataset.input = 'keyboard'; }, {capture:true});
  document.addEventListener('pointerdown', () => { root.dataset.input = 'pointer'; }, {capture:true});
}
if (comparison) {
  // The comparison sheet previews the actual controls without reading accounts or writing posts.
  const states = new Set(['wall','map','text','draw','pdf']);
  function preview(state) {
    if (!states.has(state)) return;
    if (mapOpen) map.close();
    editor.close();
    if (state==='map') map.open();
    if (['text','draw','pdf'].includes(state)) editor.open(state,document.querySelector('[data-tool="'+state+'"]'),{focus:false});
  }
  window.addEventListener('message',event=>{
    if (event.origin===location.origin && event.source===window.parent && event.data?.type==='neu-board-preview') preview(event.data.state);
  });
  window.parent.postMessage({type:'neu-board-ready'},location.origin);
} else {
  document.querySelectorAll('[data-tool]').forEach(button=>{
    button.onclick=()=>account.guard(()=>editor.open(button.dataset.tool,button));
  });
  const openMap = button => map.open(button);
  byId('map-btn').onclick=()=>openMap(byId('map-btn'));
  if (browseWalls) browseWalls.onclick=()=>openMap(browseWalls);
  const openInk = () => {
    if (sample && displayMember() === sample) openSampleTanks();
    else account.showBottles();
  };
  bindInkBottle(byId('tank-info'),openInk);
  const inviteTicket = byId('invite-ticket');
  inviteTicket.onclick=()=>{
    inviteTicket.focus({preventScroll:true});
    account.showInvite();
  };
  byId('team-btn').form.onsubmit=event=>{
    event.preventDefault();
    account.showTeam();
  };
  byId('profile-btn').onclick=()=>account.showProfile();
  byId('guide-btn').onclick=()=>account.showTour();
  bindWallHusky(byId('mascot-btn'),()=>account.showCheckIn());
  void profileReads.run(true).then(()=>{ if (!sample) account.openRegistrationForInvite(); }).catch(()=>notify('Could not load your account.'));
  let timer = null;
  let lastWake = -Infinity;
  function wake() {
    if (document.hidden) return;
    const time = performance.now();
    if (time - lastWake > 500) sync(true);
    lastWake = time;
  }
  function schedule() {
    if (timer !== null) clearInterval(timer);
    timer = document.hidden ? null : setInterval(() => sync(), 8_000);
  }
  byId('account-dialog').addEventListener('toggle', () => {
    if (byId('account-dialog').open && !document.hidden) void profileReads.run().catch(() => {});
  });
  schedule();
  document.addEventListener('visibilitychange', () => {
    schedule();
    if (!document.hidden) wake();
  });
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
}
if (studio && chosenDock && sample && window.parent !== window) {
  window.addEventListener('message',event => {
    const data = event.data;
    if (event.origin !== location.origin || event.source !== window.parent || data?.type !== 'husky-dock-preview') return;
    const sameSize = (sample?.team?.members.length ?? 1) === data.size;
    const nextSample = sameSize ? sample : sampleDockMember(data.size);
    if (!dockLayouts.includes(data.layout) || !nextSample) return;
    chosenDock = data.layout;
    sample = nextSample;
    const root = document.documentElement;
    if (['round','editorial','mono'].includes(data.inkType)) root.dataset.inkType = data.inkType;
    if (['equal','lower'].includes(data.inkRatio)) root.dataset.inkRatio = data.inkRatio;
    syncDock();
    paintBottle();
    if (account.isTeamPreviewOpen()) {
      if (sameSize) account.updateTeamPreviewLayout(chosenDock);
      else openSampleTanks();
    }
  });
  window.parent.postMessage({type:'husky-dock-ready'},location.origin);
}
if (studio && chosenDock) {
  syncDock();
  paintBottle();
  if (sample && params.get('teamView') === 'tanks') openSampleTanks();
}
if (!comparison && params.get('review') === 'material') {
  const { initMaterialReview } = await import('./material-review.js');
  initMaterialReview({selectBoard});
}
