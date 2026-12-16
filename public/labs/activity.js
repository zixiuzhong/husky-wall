import {inkCapsule} from './member-ink.js';
import {dailyActivitySeries, reportingDay} from './activity-series.js';
import {createActivityTrend} from './activity-trend.js';
import {labNav} from './settings.js';
import {WALLS} from '../map.js';
import {adminDialogs,postType} from './admin-dialogs.js';
import {createTimeline} from './timeline.js';

labNav(document.querySelector('[data-lab-nav]'),'');
const el = id => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US').format;
const calendar = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
const date = day => day == null ? '—' : calendar.format(day*86400000);
const postedTime = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
const boardNames = new Map(WALLS.map(wall => [wall.id,wall.id === 'main' ? wall.title : wall.building]));
const tabs = [...document.querySelectorAll('[role=tab]')];
let ownerId = null, days = 7, page = 1, query = '', section = 'daily';
let memberFilter = '', postBefore = null, removal = null;
let authVersion = 0, reportVersion = 0, postVersion = 0;
const inkRows=new Map();
const trend=createActivityTrend(el('daily-trend'));
const metricButtons=[...el('activity-totals').querySelectorAll('[data-metric]')];
let dailyRows=[], metric='active', displayedDays=7;
const dialogs=adminDialogs({api,owner:()=>ownerId,reviewRemoval,onInkChanged:updateInkRow,onInkReturn:focusInkRow});
const timeline=createTimeline({api,boardNames});

function node(tag,text) {
  const item=document.createElement(tag);
  item.textContent=text;
  return item;
}
function row(values) {
  const tr=document.createElement('tr');
  values.forEach((value,index) => {
    const cell=document.createElement(index===0?'th':'td');
    if(index===0)cell.scope='row';
    cell.append(value instanceof Node ? value : String(value));
    tr.append(cell);
  });
  return tr;
}
function emptyRow(text,columns) {
  const tr=document.createElement('tr'), cell=node('td',text);
  cell.colSpan=columns; cell.className='empty'; tr.append(cell);
  return tr;
}
function notice(message) {el('status').textContent=message;}
function lock() {
  ownerId=null; reportVersion++; postVersion++; removal=null;inkRows.clear();
  timeline.clear();
  dailyRows=[];trend.clear();el('daily-trend').hidden=true;
  dialogs.close();
  if(el('confirm').open)el('confirm').close('cancel');
  el('report').hidden=true; el('refresh').hidden=true; el('sign-in').hidden=false;
  for(const key of ['range-label','members','posts','history','total','filter','result-count','coverage','which','page','new-note','active-note','post-note','ink-note','newMembers','active','post-count','ink'])el(key).replaceChildren();
  query=''; memberFilter=''; page=1; postBefore=null; el('search').reset(); el('author-filter').hidden=true;
}
async function api(path,data,signal) {
  const response=await fetch('/api/'+path,{credentials:'same-origin',cache:'no-store',signal,
    ...(data ? {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)} : {})});
  const result=await response.json();
  if(!response.ok) {
    if(response.status===401 || response.status===403)lock();
    throw Object.assign(new Error(result.error || 'Could not load the report.'),{status:response.status});
  }
  return result;
}
function showTrend() {
  if(section!=='daily' || !dailyRows.length)return;
  el('daily-trend').hidden=false;
  trend.render(dailyRows,metric);
}
for(const button of metricButtons) {
  button.addEventListener('click',()=>{
    if(metric===button.dataset.metric)return;
    metric=button.dataset.metric;
    for(const option of metricButtons)option.setAttribute('aria-pressed',String(option===button));
    showTrend();
  });
}
function showPeriod(selected) {
  for(const button of el('period').querySelectorAll('[data-days]'))button.setAttribute('aria-pressed',String(Number(button.dataset.days)===selected));
}
function showOverview(d) {
  dailyRows=dailyActivitySeries(d);
  const first=dailyRows[0]?.day ?? d.today;
  const records=dailyRows.map(({day,newMembers,active,posts,ink})=>{
    const label=node('span',date(day));
    if(day===d.today){const today=node('span','Today');today.className='today';label.append(today);}
    return row([label,...[newMembers,active,posts,ink].map(fmt)]);
  }).reverse();
  el('history').replaceChildren(...records);
  displayedDays=d.span;showPeriod(displayedDays);
  if(dailyRows.length)showTrend();
  else{trend.clear();el('daily-trend').hidden=true;}
  el('range-label').textContent=(first===d.today ? date(d.today) : date(first)+' – '+date(d.today))+' · Boston time';
  const o=d.overview, p=d.period;
  el('total').textContent=fmt(o.total)+(o.total===1?' member':' members')+' all time';
  el('newMembers').textContent=fmt(p.newMembers); el('active').textContent=fmt(p.active);
  el('post-count').textContent=fmt(p.posts); el('ink').textContent=fmt(p.ink);
  const hints=d.span===1
    ? ['Accounts registered','Distinct signed-in visitors','Across all walls','Charged to member tanks']
    : [fmt(o.newToday)+' today',fmt(o.activeToday)+' today',fmt(dailyRows.at(-1)?.posts || 0)+' today',fmt(o.inkToday)+' today'];
  ['new-note','active-note','post-note','ink-note'].forEach((key,i)=>{el(key).textContent=hints[i];});
  el('coverage').textContent='Active members are counted once per day in the chart and once per reporting period in the total. Tracking began '+date(reportingDay(d.coverage))+'.';
}
function showAuthor(id,name) {
  memberFilter=id;el('filter').textContent='Posts by '+name;el('author-filter').hidden=false;
  selectSection('work',true);
}
function focusInkRow(id) {
  inkRows.get(id)?.querySelector('.member-ink-button')?.focus({preventScroll:true});
}
function updateInkRow(member) {
  const cell=inkRows.get(member.id);
  if(cell && member.revision>=Number(cell.dataset.revision)) {
    cell.replaceChildren(inkCapsule(member,ownerId,dialogs.showInk));
    cell.dataset.revision=member.revision;
  }
  // A directory read started before the write may still contain the old wallet.
  void loadReport();
}
function showDirectory(d) {
  const focused=document.activeElement?.dataset?.inkMember;
  inkRows.clear();
  const rows=d.members.map(m=>{
    const person=node('button','');person.className='person';person.append(node('span',m.name),node('small',m.id.slice(0,8).toUpperCase()));
    person.setAttribute('aria-label','View posts by '+m.name);
    person.addEventListener('click',()=>showAuthor(m.id,m.name));
    const ink=inkCapsule(m.personalInk,ownerId,dialogs.showInk);
    const result=row([person,ink,date(m.joined),date(m.lastActive),fmt(m.activeDays),fmt(m.posts),fmt(m.ink)]);
    const labels=['Member','Available / capacity','Joined','Last active','Active days','Posts','Ink spent'];
    for(const [i,cell] of [...result.children].entries())cell.dataset.label=labels[i];
    result.children[1].dataset.revision=m.personalInk.revision;
    inkRows.set(m.id,result.children[1]);
    return result;
  });
  el('members').replaceChildren(...(rows.length ? rows : [emptyRow('No members match this search.',7)]));
  if(focused)focusInkRow(focused);
  el('result-count').textContent=fmt(d.matched)+(d.matched===1?' member':' members');
  el('pager').hidden=d.matched<=30;
  el('page').textContent='Page '+d.page+' of '+Math.max(1,Math.ceil(d.matched/30));
  el('prev').disabled=page<=1;el('next').disabled=!d.hasMore;
}
async function loadReport() {
  const version=++reportVersion;
  const params=new URLSearchParams({days,page,q:query,sort:el('sort').value});
  el('report').setAttribute('aria-busy','true');
  try {
    const result=await api('owner/activity?'+params);
    if(!ownerId || version!==reportVersion)return;
    showOverview(result);showDirectory(result);
  }catch(error){if(!ownerId || version===reportVersion){days=displayedDays;showPeriod(displayedDays);notice(error.message);}}
  finally{if(version===reportVersion)el('report').removeAttribute('aria-busy');}
}
function reviewRemoval(post) {
  removal={postId:post.id,expectedMemberId:ownerId};
  el('which').textContent=postType(post)+' by '+post.name+' · '+(boardNames.get(post.board) || post.board);
  el('confirm').returnValue='cancel';el('confirm').showModal();
}
function postRow(post) {
  const kind=postType(post),work=node('div','');
  const view=node('button','View '+kind.toLowerCase());view.onclick=()=>dialogs.showPost(post,board);
  work.append(view);
  if(post.excerpt){const excerpt=node('div',post.excerpt);excerpt.className='work-detail';work.append(excerpt);}
  const remove=node('button','Remove');remove.className='danger';
  const board=boardNames.get(post.board) || post.board;
  remove.setAttribute('aria-label','Remove '+kind.toLowerCase()+' by '+post.name);
  remove.addEventListener('click',()=>reviewRemoval(post));
  const author=node('button',post.name);author.className='person';author.onclick=()=>showAuthor(post.memberId,post.name);
  const timestamp=Date.parse(post.posted);
  return row([work,author,board,Number.isFinite(timestamp)?postedTime.format(timestamp):'—',remove]);
}
async function loadPosts(more=false) {
  const version=++postVersion;
  const params=new URLSearchParams({member:memberFilter});
  if(more && postBefore)params.set('before',postBefore);
  el('more-posts').disabled=true;
  if(!more)el('posts').replaceChildren(emptyRow('Loading posts…',5));
  try {
    const result=await api('owner/posts?'+params);
    if(!ownerId || version!==postVersion)return;
    const rows=result.posts.map(postRow);
    if(more)el('posts').append(...rows);
    else el('posts').replaceChildren(...(rows.length ? rows : [emptyRow(memberFilter?'This member has no published work on the wall.':'No published work on the wall yet.',5)]));
    postBefore=result.next;el('more-posts').hidden=!postBefore;
  }catch(error){if(!ownerId || version===postVersion){notice(error.message);if(ownerId && !more)el('posts').replaceChildren(emptyRow('Could not load published work.',5));}}
  finally{if(version===postVersion)el('more-posts').disabled=false;}
}
function selectSection(id,focus=false,updateUrl=true) {
  if(updateUrl && section!==id)history.pushState(null,'','#'+id);
  if(section==='timeline' && id!=='timeline')timeline.clear();
  section=id;
  const overview=id==='daily' || id==='directory';
  el('activity-overview').hidden=!overview;
  el('range-label').hidden=!overview;
  el('activity-totals').hidden=id!=='daily';
  for(const tab of tabs) {
    const current=tab.getAttribute('aria-controls')===id;
    tab.setAttribute('aria-selected',String(current));tab.tabIndex=current?0:-1;
    el(tab.getAttribute('aria-controls')).hidden=!current;
    if(current && focus)tab.focus();
  }
  if(id==='work' && ownerId)void loadPosts();
  if(id==='timeline' && ownerId)void timeline.open();
  if(id==='daily')showTrend();
}
tabs.forEach((tab,index)=>{
  tab.addEventListener('click',()=>selectSection(tab.getAttribute('aria-controls')));
  tab.addEventListener('keydown',e=>{
    const next={ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
    if(next===undefined)return;
    e.preventDefault();selectSection(tabs[next].getAttribute('aria-controls'),true);
  });
});
el('period').addEventListener('click',e=>{
  const item=e.target.closest('button[data-days]');
  if(!item || days===Number(item.dataset.days))return;
  days=Number(item.dataset.days);page=1;
  void loadReport();
});
el('search').addEventListener('submit',e=>{e.preventDefault();query=e.currentTarget.elements.q.value.trim();page=1;void loadReport();});
el('sort').addEventListener('change',()=>{page=1;void loadReport();});
el('prev').addEventListener('click',()=>{if(page>1){page--;void loadReport();}});
el('next').addEventListener('click',()=>{el('next').disabled=true;page++;void loadReport();});
el('all-posts').addEventListener('click',()=>{memberFilter='';el('author-filter').hidden=true;void loadPosts();});
el('more-posts').addEventListener('click',()=>void loadPosts(true));
el('confirm').addEventListener('close',async()=>{
  const chosen=removal;removal=null;
  if(!chosen || chosen.expectedMemberId!==ownerId || el('confirm').returnValue!=='remove')return;
  try{await api('owner/remove-post',chosen);notice('Post removed.');await loadPosts();}
  catch(error){notice(error.message);}
});
async function initialize() {
  const version=++authVersion;
  el('refresh').disabled=true;
  try{
    const {user}=await api('me');
    if(version!==authVersion)return;
    if(!user?.isAdmin){lock();notice('Sign in with the wall administrator account to view activity.');return;}
    ownerId=user.id;notice('');el('report').hidden=false;el('sign-in').hidden=true;el('refresh').hidden=false;
    await Promise.all([loadReport(),section==='work' && loadPosts(),section==='timeline' && timeline.open()]);
  }catch(error){if(version===authVersion){lock();notice(error.message);}}
  finally{if(version===authVersion)el('refresh').disabled=false;}
}
el('refresh').addEventListener('click',initialize);
function readSection() {
  const id=location.hash.slice(1);
  selectSection(tabs.some(tab=>tab.getAttribute('aria-controls')===id) ? id : 'daily',false,false);
}
readSection();
window.addEventListener('hashchange',readSection);
window.addEventListener('pagehide',()=>{authVersion++;lock();});
window.addEventListener('pageshow',initialize);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)timeline.pause();
  else void initialize();
});
