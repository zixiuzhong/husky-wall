import { tourScene } from './tour-scene.js';

const steps = [
  {
    key:'map', title:'Pick a wall',
    text:'Choose a building on the map. Main Board brings you back here.',
    targets:['#map-btn','#browse-walls']
  },
  {
    key:'create', title:'Make your first post',
    text:'Choose a tool, then a spot on the wall. Drag the frame to move it before you post.',
    targets:['#editor-panel:not([hidden])','#tool-rack']
  },
  {
    key:'comments', title:'Leave a reply',
    text:'Tap any post to leave a comment. Comments are free.',
    emptyText:'When a post appears here, tap it to leave a comment.',
    targets:['.wbe-post']
  },
  {
    key:'ink', title:'Check the cost',
    text:'Gray Ink is the cost of your draft. The Main Board costs double.',
    targets:['#team-bottles [data-self="true"]','#tank-info']
  },
  {
    key:'checkin', title:'Check in for Ink',
    text:'Tap Husky once a day for extra Ink.',
    targets:['#mascot-btn']
  },
  {
    key:'invite', title:'Bring a friend',
    text:'Share your +50 link. When a friend joins, you earn an Ink ticket.',
    targets:['#invite-ticket']
  },
  {
    key:'team', title:'Share a tank',
    text:'Open Team to share one Ink balance with up to four friends.',
    targets:['#team-btn']
  }
];

const clamp = (value,min,max) => Math.max(min, Math.min(max,value));
const key = id => 'neu-wall:welcome:'+id;
export function readWelcome(id) {
  if (!id) return null;
  try {
    const record = JSON.parse(sessionStorage.getItem(key(id)));
    return record && Number.isInteger(record.step) && record.step >= 0 && record.step < steps.length ? record : null;
  } catch { return null; }
}
export function saveWelcome(id,record) {
  try {
    if (record) sessionStorage.setItem(key(id),JSON.stringify(record));
    else sessionStorage.removeItem(key(id));
  } catch { /* The guide also works when tab storage is unavailable. */ }
}

// Pick a position beside the real control; on narrow screens prefer the room above or below it.
export function placeCard(width,height,spot,cardWidth,cardHeight) {
  const pad = Math.max(0,Math.min(16,(width-cardWidth)/2,(height-cardHeight)/2)), gap = 14;
  const maxX = Math.max(pad,width-cardWidth-pad), maxY = Math.max(pad,height-cardHeight-pad);
  const x = clamp(spot.left+(spot.width-cardWidth)/2,pad,maxX);
  const y = clamp(spot.top+(spot.height-cardHeight)/2,pad,maxY);
  const above = [x,spot.top-gap-cardHeight], below = [x,spot.top+spot.height+gap];
  const left = [spot.left-gap-cardWidth,y], right = [spot.left+spot.width+gap,y];
  const candidates = width >= 700 ? [left,right,above,below] : [above,below,left,right];
  let best, score = Infinity;
  for (const [cx,cy] of candidates) {
    const px=clamp(cx,pad,maxX), py=clamp(cy,pad,maxY);
    const overlapX=Math.max(0,Math.min(px+cardWidth,spot.left+spot.width)-Math.max(px,spot.left));
    const overlapY=Math.max(0,Math.min(py+cardHeight,spot.top+spot.height)-Math.max(py,spot.top));
    const penalty=overlapX*overlapY+Math.abs(px-cx)+Math.abs(py-cy);
    if (penalty < score) {best=[px,py];score=penalty;}
  }
  return best;
}

function targetRect(step,width,height) {
  for (const selector of step.targets) {
    for (const element of document.querySelectorAll(selector)) {
      const r=element.getBoundingClientRect();
      if (!r.width || !r.height || r.right < 8 || r.left > width-8 || r.bottom < 8 || r.top > height-8) continue;
      let left=clamp(r.left,1,width-1), right=clamp(r.right,1,width-1);
      let top=clamp(r.top,1,height-1), bottom=clamp(r.bottom,1,height-1);
      if (selector==='.wbe-post') {
        const w=Math.min(right-left,width*.43,260), h=Math.min(bottom-top,height*.22,120);
        left=(left+right-w)/2;top=(top+bottom-h)/2;right=left+w;bottom=top+h;
      }
      left=Math.max(1,left-4);top=Math.max(1,top-4);
      return {left,top,width:Math.min(width-1,right+4)-left,height:Math.min(height-1,bottom+4)-top};
    }
  }
  return null;
}

export function startWallTour({dialog,body,step=0,onStep,onFinish,onOpenTeam,campusWelcome=false,finishLabel='Done'}) {
  let index=clamp(step,0,steps.length-1), frame=0;
  const scrollable = document.querySelector('#wall-app')?.dataset?.edition === 'press';
  const initialScroll = scrollable ? window.scrollY : 0;
  const controller = new AbortController(), events = {signal:controller.signal};
  dialog.classList.add('wall-tour-open');
  dialog.setAttribute('aria-labelledby','tour-heading');
  dialog.setAttribute('aria-describedby','tour-copy');
  body.innerHTML='<div class="tour-spot" aria-hidden="true"></div><section class="tour-card">'+
    '<header><span class="tour-count"></span><button type="button" class="tour-skip">Skip tour</button></header>'+
    (campusWelcome?'<p class="tour-welcome-ticket">Your +50 Ink welcome ticket is ready in your profile.</p>':'')+
    '<div class="tour-scene" aria-hidden="true"></div>'+
    '<div aria-live="polite" aria-atomic="true"><h2 id="tour-heading" tabindex="-1"></h2><p id="tour-copy"></p></div>'+
    '<button type="button" class="tour-team" hidden>Open Team</button>'+
    '<footer><button type="button" class="tour-back">Back</button><button type="button" class="tour-next"></button></footer></section>';
  const find = s => body.querySelector(s);
  const card=find('.tour-card'), spot=find('.tour-spot'), title=find('#tour-heading'), copy=find('#tour-copy');
  const back=find('.tour-back'), next=find('.tour-next'), team=find('.tour-team');
  function position() {
    const w=dialog.clientWidth, h=dialog.clientHeight;
    if (!w || !h) return;
    const current=steps[index], r=targetRect(current,w,h);
    const instruction=(!r && current.emptyText) || current.text;
    if (copy.textContent!==instruction) copy.textContent=instruction;
    spot.dataset.target=r?'visible':'none';
    const bounds=r || {left:0,top:0,width:w,height:h};
    Object.assign(spot.style,{left:bounds.left+'px',top:bounds.top+'px',width:bounds.width+'px',height:bounds.height+'px'});
    const [x,y]=r ? placeCard(w,h,r,card.offsetWidth,card.offsetHeight) :
      [(w-card.offsetWidth)/2,(h-card.offsetHeight)/2];
    card.style.left=x+'px';card.style.top=y+'px';
  }
  function queuePosition() {
    if (!frame) frame=requestAnimationFrame(()=>{frame=0;position();});
  }
  function show(i) {
    const previousFocus=document.activeElement;
    index=clamp(i,0,steps.length-1);
    const current=steps[index], last=index===steps.length-1;
    if (campusWelcome) find('.tour-welcome-ticket').hidden=index!==0;
    card.dataset.scene=current.key;
    card.style.setProperty('--tour-progress',(index+1)/steps.length);
    find('.tour-scene').innerHTML=tourScene(current.key);
    title.textContent=current.title;
    copy.textContent=current.text;
    find('.tour-count').textContent=(index+1)+' / '+steps.length;
    team.hidden=current.key!=='team' || !onOpenTeam;
    back.disabled=index===0;
    next.textContent=last?finishLabel:'Next';
    onStep(index);
    if (scrollable) {
      const target = steps[index].targets.map(selector=>document.querySelector(selector)).find(node=>node?.getClientRects().length);
      target?.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    position();
    if (previousFocus === back && back.disabled) next.focus({preventScroll:true});
    else if (previousFocus !== back && previousFocus !== next) title.focus({preventScroll:true});
  }
  function forward() {if (index===steps.length-1) onFinish(); else show(index+1);}
  find('.tour-skip').addEventListener('click',onFinish,events);
  if (onOpenTeam) team.addEventListener('click',onOpenTeam,events);
  back.addEventListener('click',()=>show(index-1),events);
  next.addEventListener('click',forward,events);
  dialog.addEventListener('keydown',event=>{
    if (event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
    if (event.key==='ArrowRight') {event.preventDefault();forward();}
    if (event.key==='ArrowLeft') {event.preventDefault();show(index-1);}
  },events);
  window.addEventListener('resize',queuePosition,events);
  if (scrollable) window.addEventListener('scroll',queuePosition,events);
  window.visualViewport?.addEventListener('resize',queuePosition,events);
  const observer=new ResizeObserver(queuePosition);
  observer.observe(card);observer.observe(dialog);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
  show(index);
  return () => {
    controller.abort();observer.disconnect();cancelAnimationFrame(frame);
    if (scrollable) window.scrollTo({top:initialScroll,behavior:'instant'});
    dialog.classList.remove('wall-tour-open');
    dialog.removeAttribute('aria-describedby');
    dialog.setAttribute('aria-labelledby','account-title');
  };
}
