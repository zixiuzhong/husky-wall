import {reportingDay} from './activity-series.js';

const dayLabel = new Intl.DateTimeFormat('en-US', {
  timeZone:'UTC', weekday:'short', month:'short', day:'numeric', year:'numeric'
});
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone:'America/New_York', hour:'numeric', minute:'2-digit', second:'2-digit'
});
const localDate = new Intl.DateTimeFormat('en-US', {
  timeZone:'America/New_York', month:'short', day:'numeric', year:'numeric'
});
const count = new Intl.NumberFormat('en-US');
const teamActions = {created:'created', joined:'joined', left:'left', removed:'was removed from', disbanded:'disbanded'};
const postActions = {draw:'posted a drawing', text:'posted text', image:'posted an image', pdf:'uploaded a PDF'};

function describe(event) {
  if (event.type==='registration') return 'signed up';
  if (event.type==='team') return (teamActions[event.action] || 'updated')+' '+(event.teamName || 'a team');
  if (event.type==='comment') return 'commented';
  return postActions[event.kind] || 'posted';
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text!=null) node.textContent = text;
  return node;
}

// Earlier memberships only have a Boston calendar date. Show the end of that
// day explicitly, without assigning a fictional registration time.
export function replayPosition(posts, event) {
  if (!event) return posts.length;
  if (event.type==='post') {
    const index = posts.findIndex(post=>post.sequence===event.postSequence);
    if (index!==-1) return index+1;
  }
  const cutoff = event.at ? Date.parse(event.at) : event.day;
  let index = posts.length;
  while (index>0) {
    const timestamp = Date.parse(posts[index-1].createdAt);
    if ((event.at ? timestamp : reportingDay(timestamp))<=cutoff) break;
    index--;
  }
  return index;
}

export async function readWall(api, board, signal) {
  const posts = [];
  let after = 0, through;
  do {
    const query = new URLSearchParams({board, after});
    if (through!==undefined) query.set('through',through);
    const page = await api('owner/timeline/wall?'+query, undefined, signal);
    signal.throwIfAborted();
    posts.push(...page.posts);
    through ??= page.snapshotThrough;
    if (page.nextCursor==null) break;
    if (!(page.nextCursor>after)) throw new Error('The wall history could not load. Try again.');
    after = page.nextCursor;
  } while (after<through);
  return posts;
}

export function createTimeline({api, boardNames}) {
  const el = id=>document.getElementById(id);
  const list = el('event-list'), more = el('event-more'), eventBoard = el('event-board');
  const buttons = [...el('event-types').querySelectorAll('button')];
  const replayBoard = el('replay-board'), position = el('replay-position'), play = el('replay-play');
  const expand = el('replay-expand'), dialog = el('replay-dialog');
  const replay = el('timeline').querySelector('.timeline-replay');
  const columns = replay.parentElement;
  let shown = false, type = 'all', before = null, previousDay = null;
  let feedRequest, wallRequest, selected, activeButton, renderer, timer;
  let posts = [], board = null;

  for (const [id,name] of boardNames) {
    eventBoard.add(new Option(name,id));
    replayBoard.add(new Option(name,id));
  }

  function select(event, button) {
    activeButton?.removeAttribute('aria-current');
    activeButton = button;
    selected = event;
    activeButton?.setAttribute('aria-current','true');
  }

  function eventItem(event) {
    const row = element('li','timeline-item');
    if (previousDay!==event.day) {
      previousDay = event.day;
      row.append(element('h3','event-day',dayLabel.format(event.day*86400000)));
    }
    const button = element('button','event-row');
    button.type = 'button';
    button.dataset.kind = event.type;
    const summary = element('span','event-summary');
    summary.append(element('strong','',event.name), ' '+describe(event));
    if (event.board) summary.append(' on '+(boardNames.get(event.board) || event.board));
    const stamp = element('time','event-time',event.at ? clock.format(Date.parse(event.at)) : 'Date only');
    stamp.dateTime = event.at || new Date(event.day*86400000).toISOString().slice(0,10);
    button.append(stamp,summary);
    if (event.excerpt) button.append(element('span','event-excerpt',event.excerpt));
    button.onclick = ()=>{
      pause();
      select(event,button);
      const id = event.board || replayBoard.value;
      // A filter change can reveal a post made after this wall was loaded.
      const newerPost = event.postSequence>(posts.at(-1)?.sequence ?? 0);
      void showBoard(id,newerPost);
      if (matchMedia('(max-width:860px)').matches && replay.getBoundingClientRect().top<0) {
        replay.scrollIntoView({block:'start'});
      }
    };
    row.append(button);
    return row;
  }

  async function readFeed(append=false) {
    feedRequest?.abort();
    const request = feedRequest = new AbortController();
    if (!append) {
      before = previousDay = null;
      list.replaceChildren();
      list.parentElement.scrollTop = 0;
    }
    const params = new URLSearchParams({type,board:eventBoard.value});
    if (before) params.set('before',before);
    const status = el('event-status');
    more.disabled = true;
    more.hidden = !append;
    list.setAttribute('aria-busy','true');
    status.textContent = append ? '' : 'Loading events…';
    try {
      const result = await api('owner/timeline?'+params, undefined, request.signal);
      if (request.signal.aborted) return;
      const focusNext = append && document.activeElement===more;
      const items = result.events.map(eventItem);
      list.append(...items);
      before = result.next;
      status.textContent = list.children.length ? '' : 'No matching events.';
      const since = result.teamSince && (type==='all' || type==='team') && eventBoard.value==='all'
        ? ' · Team activity since '+localDate.format(Date.parse(result.teamSince)) : '';
      el('event-note').textContent = 'Boston time'+since;
      more.hidden = !before;
      more.textContent = 'Load earlier events';
      if (focusNext) items[0]?.querySelector('button').focus({preventScroll:true});
    } catch (error) {
      if (request.signal.aborted) return;
      status.textContent = error.message;
      more.hidden = false;
      more.textContent = 'Try again';
    } finally {
      if (!request.signal.aborted) {
        more.disabled = false;
        list.setAttribute('aria-busy','false');
      }
    }
  }

  function pause() {
    clearInterval(timer);
    timer = null;
    play.classList.remove('playing');
    play.setAttribute('aria-label','Play wall history');
  }

  function message(text, retry=false) {
    el('replay-message').hidden = !text;
    el('replay-status').textContent = text;
    el('replay-retry').hidden = !retry;
  }

  function render(index, event=null) {
    if (!event) select(null,null);
    const latest = index===posts.length;
    if (latest) pause();
    const moment = event?.at || posts[index-1]?.createdAt;
    let label = moment ? localDate.format(Date.parse(moment))+' · '+clock.format(Date.parse(moment)) : 'Before the first post';
    if (event && !event.at) label = dayLabel.format(event.day*86400000)+' · End of day';
    else if (!posts.length && !event) label = 'No posts yet';
    const progress = count.format(index)+' of '+count.format(posts.length)+(posts.length===1 ? ' post' : ' posts');
    el('replay-date').textContent = label;
    el('replay-count').textContent = progress;
    position.max = posts.length;
    position.value = index;
    position.setAttribute('aria-valuetext',label+', '+progress);
    position.disabled = play.disabled = !posts.length;
    el('replay-previous').disabled = index===0;
    el('replay-next').disabled = latest;
    el('replay-latest').disabled = latest && !event;
    renderer.render({board,posts:posts.slice(0,index),focusId:event?.postId || null});
  }

  function resetBoard() {
    pause();
    wallRequest?.abort();
    posts = [];
    board = null;
    renderer?.clear();
    el('replay-date').textContent = el('replay-count').textContent = '';
    position.max = position.value = 0;
    position.removeAttribute('aria-valuetext');
    for (const control of [play,position,el('replay-previous'),el('replay-next'),el('replay-latest')]) control.disabled = true;
  }

  async function showBoard(id, refresh=false) {
    replayBoard.value = id;
    if (!refresh && board===id) {
      render(replayPosition(posts,selected),selected);
      return;
    }
    resetBoard();
    const request = wallRequest = new AbortController();
    message('Loading wall…');
    try {
      const [module,marks] = await Promise.all([
        import('./wall-replay.js'),readWall(api,id,request.signal)
      ]);
      if (request.signal.aborted) return;
      renderer ??= module.createWallReplay(el('wall-frame'));
      board = id;
      posts = marks;
      render(replayPosition(posts,selected),selected);
      message('');
    } catch (error) {
      if (!request.signal.aborted) {
        board = null;
        message(error.message,true);
      }
    }
  }

  function filter() {
    pause();
    const global = type==='registration' || type==='team';
    if (global) eventBoard.value = 'all';
    eventBoard.disabled = global;
    const id = eventBoard.value==='all' ? replayBoard.value : eventBoard.value;
    select(null,null);
    void readFeed();
    void showBoard(id);
  }
  for (const button of buttons) {
    button.onclick = ()=>{
      if (type===button.dataset.kind) return;
      type = button.dataset.kind;
      for (const choice of buttons) choice.setAttribute('aria-pressed',String(choice===button));
      filter();
    };
  }
  eventBoard.onchange = filter;
  more.onclick = ()=>readFeed(Boolean(before));
  replayBoard.onchange = ()=>{
    select(null,null);
    void showBoard(replayBoard.value);
  };
  el('replay-retry').onclick = ()=>showBoard(replayBoard.value,true);
  function seek(index) {
    pause();
    render(Math.min(posts.length,Math.max(0,index)));
  }
  position.oninput = ()=>seek(position.valueAsNumber);
  el('replay-previous').onclick = ()=>seek(position.valueAsNumber-1);
  el('replay-next').onclick = ()=>seek(position.valueAsNumber+1);
  el('replay-latest').onclick = ()=>seek(posts.length);
  play.onclick = ()=>{
    if (timer) return pause();
    if (position.valueAsNumber===posts.length) render(0);
    play.classList.add('playing');
    play.setAttribute('aria-label','Pause wall history');
    timer = setInterval(()=>render(position.valueAsNumber+1),850);
  };

  function restore() {
    columns.append(replay);
    expand.setAttribute('aria-label','Expand wall replay');
    if (shown) expand.focus({preventScroll:true});
  }
  dialog.onclose = ()=>{ if (!dialog.open && replay.parentElement===dialog) restore(); };
  expand.onclick = ()=>{
    if (dialog.open) return dialog.close();
    dialog.append(replay);
    expand.setAttribute('aria-label','Close expanded wall replay');
    dialog.showModal();
    expand.focus({preventScroll:true});
  };

  function clear() {
    shown = false;
    if (dialog.open) dialog.close();
    if (replay.parentElement===dialog) restore();
    feedRequest?.abort();
    resetBoard();
    select(null,null);
    list.replaceChildren();
    message('');
    el('event-note').textContent = el('event-status').textContent = '';
    before = previousDay = null;
    more.hidden = true;
  }

  function open() {
    shown = true;
    select(null,null);
    return Promise.all([readFeed(),showBoard(replayBoard.value,true)]);
  }
  return {open,clear,pause};
}
