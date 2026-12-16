import { createSculptureStill } from './labs/bottle-static.js';
import { bottleSkin, sculptedShapes, workingFill } from './labs/bottle-model.js';
import { createTeamBottleDrawing } from './labs/team-bottle.js';
import { mountLiveBottle } from './labs/bottle-host.js';
import { glassReadingBox, paintInkSlash, paintTeamReading, shortNumber, teamReadingMarkup } from './ink-reading.js';

// Both the wall and the sample sheet use the same small revolved-glass models.
const models = {
  round: {
    tilt:-25, lip:14.8, wall:2.45, headroom:13, viewBox:'26 10 99 123', reading:[77,88,65],
    profile:[[16,11.8],[24,11.4],[41,10.8],[47,12.6],[53,21],[62,31.5],[75,39],[88,41],[99,40],[111,34],[121,23],[126,13],[127,10]]
  },
  conical: {
    tilt:-19, lip:14, wall:2.2, headroom:10, viewBox:'32 9 101 133', reading:[84,101,63],
    profile:[[16,11],[23,10.8],[45,10.7],[51,12],[58,15.8],[88,30.2],[109,40.6],[117,43.4],[121,42.6],[124,39],[125,34]]
  },
  inkwell: {
    tilt:-4, lip:16.3, wall:2.6, headroom:9, viewBox:'29 20 88 112', reading:[72,89,61],
    profile:[[34,13.6],[40,13.1],[50,13.2],[55,15.7],[60,26.5],[69,34],[81,36.2],[97,36.5],[110,35.7],[117,34.5],[121,31.5],[124,26],[125,21]]
  }
};
const legacy = {well:'round',tube:'conical'};
const cache = new Map();
const center = {x:72,y:77};
const pitch = 19*Math.PI/180;
const cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch);
const tau = 2*Math.PI;
const clamp = (v,min,max) => Math.min(max, Math.max(min,v));
const number = value => Number(value.toFixed(2));
const coords = ([x,y]) => number(x)+' '+number(y);
const line = points => 'M'+points.map(coords).join(' L');
const enclosed = points => line(points)+'Z';
let sequence=0;

export function inkState(ink,draft=0) {
  const unlimited = ink?.unlimited === true;
  const capacity = unlimited ? null : Math.max(0,ink?.capacity ?? 50);
  const remaining = unlimited ? null : Math.max(0,ink?.remaining ?? 50);
  const cost = Math.max(0,Number.isFinite(draft) ? draft : 0);
  const left = unlimited ? null : Math.max(0,remaining-cost);
  const over = unlimited ? 0 : Math.max(0,cost-remaining);
  // With no finite capacity, a draft band represents activity; its amount is engraved in the glass.
  const totalFill = unlimited ? 1 : Math.min(1,remaining/Math.max(1,capacity));
  const liquidFill = unlimited ? (cost>0 ? .75 : 1) : Math.min(1,left/Math.max(1,capacity));
  return {unlimited,capacity,remaining,cost,left,over,totalFill,liquidFill};
}

const fullNumber = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
export function describeInk(state,locale='en') {
  const n=value=>fullNumber.format(value);
  if (locale==='zh') {
    const amount=state.unlimited?'无限墨水':`可用 ${n(state.left)} Ink，上限 ${n(state.capacity)} Ink`;
    return '墨水瓶。'+amount+'。'+(state.cost?`草稿用墨 ${n(state.cost)} Ink。`:'')+
      (state.over?`超出余额 ${n(state.over)} Ink。`:'');
  }
  const amount=state.unlimited?'Unlimited Ink':`${n(state.left)} of ${n(state.capacity)} Ink available`;
  return 'Ink tank. '+amount+'.'+(state.cost?` Draft costs ${n(state.cost)} Ink.`:'')+
    (state.over?` ${n(state.over)} Ink over budget.`:'');
}

function labelWidth(text) {
  let em=0;
  for (const ch of text) em+='1/'.includes(ch) ? .45 : ch==='.' ? .25 : ch==='∞' ? .82 : .58;
  return em;
}

function updateReading(parts, name, model, state, limitScale) {
  const [x,y,width]=models[name].reading;
  const available=state.unlimited?'∞':shortNumber(state.left);
  const capacity=state.unlimited?'':shortNumber(state.capacity);
  const delta=state.over?'!'+shortNumber(state.over):state.cost?'−'+shortNumber(state.cost):'';
  const mid=y-(delta?6:0);
  const labelFont=Math.min(19,(width-6)/(labelWidth(available)+limitScale*labelWidth(capacity)+.65));
  const leftWidth=labelWidth(available)*labelFont,rightWidth=labelWidth(capacity)*labelFont*limitScale;
  const dividerX=x+(leftWidth-rightWidth)/2;
  function row(part,text,cx,baseline,maxFont) {
    const node=parts[part];
    node.textContent=text;
    if (!text) return;
    const [left,right]=model.readingBand(baseline-maxFont*.53,baseline+maxFont*.55);
    const em=labelWidth(text),size=Math.min(maxFont,width/em,(right-left)/em);
    node.setAttribute('x',number(clamp(cx,left+em*size/2,right-em*size/2)));
    node.setAttribute('y',number(baseline+size*.34));
    node.setAttribute('font-size',number(size));
    node.setAttribute('textLength',number(em*size));
  }
  row('number',available,state.unlimited?x:dividerX-4-leftWidth/2,mid-(state.unlimited?0:3),state.unlimited?27:labelFont);
  row('limit',capacity,dividerX+4+rightWidth/2,mid+4,labelFont*limitScale);
  paintInkSlash(parts.divider,dividerX,mid,Math.min(labelFont,16),!state.unlimited);
  row('draft',delta,x,mid+17,12);
}

function evenSteps(start,end,steps) {
  return Array.from({length:steps+1},(_,i) => start + (end-start)*i/steps);
}

// Shape-preserving cubic interpolation prevents a bulge where a cylindrical neck meets its shoulder.
function radiusAt(profile,y) {
  let i = 0;
  while (i < profile.length-2 && y > profile[i+1][0]) i++;
  const [a,ra] = profile[i], [b,rb] = profile[i+1], dy = b-a;
  const slope = (rb-ra)/dy;
  function tangent(k) {
    if (k === 0 || k === profile.length-1) return slope;
    const [v,r] = profile[k], [pv,pr] = profile[k-1], [nv,nr] = profile[k+1];
    const left = (r-pr)/(v-pv), right = (nr-r)/(nv-v);
    return left*right > 0 ? 2*left*right/(left+right) : 0;
  }
  const t = clamp((y-a)/dy,0,1), t2=t*t, t3=t2*t;
  return (2*t3-3*t2+1)*ra+(t3-2*t2+t)*dy*tangent(i)+(-2*t3+3*t2)*rb+(t3-t2)*dy*tangent(i+1);
}

function bottleModel(name,teamTilt) {
  const spec = models[name];
  const degrees = teamTilt ?? spec.tilt, key = teamTilt === undefined ? name : 'team-'+name;
  if (cache.get(key)?.degrees === degrees) return cache.get(key);
  const tilt = degrees*Math.PI/180, ct = Math.cos(tilt), st = Math.sin(tilt);
  const top=spec.profile[0][0], base=spec.profile.at(-1)[0];
  function project(x,y,z) {
    const v=y-center.y;
    const horizontal=ct*x-st*v, down=st*x+ct*v;
    return [center.x+horizontal,center.y+cosPitch*down+sinPitch*z];
  }
  function radius(y,inner=false) { return Math.max(.1,radiusAt(spec.profile,y)-(inner ? spec.wall : 0)); }
  function point(y,angle,r=radius(y)) { return project(r*Math.cos(angle),y,r*Math.sin(angle)); }
  function ring(y,r,start=0,end=tau) { return evenSteps(start,end,64).map(angle => point(y,angle,r)); }
  function ribbon(v0,v1,angle,width) {
    const ys=evenSteps(v0,v1,34);
    const side=sign => ys.map((y,i) => {
      const taper=.12+.88*Math.sin(Math.PI*i/(ys.length-1))**.7;
      return point(y, angle+sign*width*taper);
    });
    return enclosed([...side(-1),...side(1).reverse()]);
  }

  // Intersect the projected glass mesh with scanlines to obtain one seam-free contour.
  let cavityRows, teamReadingBox;
  function outline(inner) {
    const bins=new Map();
    function edge(a,b) {
      const dy=b[1]-a[1];
      if (Math.abs(dy)<.001) return;
      const min=Math.ceil(2*Math.min(a[1],b[1])), max=Math.floor(2*Math.max(a[1],b[1]));
      for (let j=min;j<=max;j++) {
        const x=a[0]+(b[0]-a[0])*(j/2-a[1])/dy, row=bins.get(j);
        if (row) { row[0]=Math.min(row[0],x);row[1]=Math.max(row[1],x); }
        else bins.set(j,[x,x]);
      }
    }
    let previous;
    for (const y of evenSteps(top,base-(inner ? 3 : 0),68)) {
      const points=ring(y,radius(y,inner));
      for (let i=1;i<points.length;i++) {
        edge(points[i-1],points[i]);
        if (previous) edge(previous[i],points[i]);
      }
      previous=points;
    }
    const rows=[...bins.keys()].sort((a,b)=>a-b);
    if (inner) cavityRows=bins;
    const contour=[...rows.map(j=>[bins.get(j)[0],j/2]),...rows.reverse().map(j=>[bins.get(j)[1],j/2])];
    if (inner && teamTilt !== undefined) teamReadingBox=glassReadingBox(contour);
    return enclosed(contour);
  }
  function readingBand(top,bottom) {
    let left=-Infinity,right=Infinity;
    for (let j=Math.floor(top*2); j<=Math.ceil(bottom*2); j++) {
      const row=cavityRows.get(j);
      if (row) {left=Math.max(left,row[0]);right=Math.min(right,row[1]);}
    }
    return [left+2,right-2];
  }

  // Calibrate levels by the volume of the tilted cavity below each gravity plane.
  const full=(top-center.y)*ct+Math.abs(st)*radius(top,true)+spec.headroom;
  const volumes=new Map();
  const slices=evenSteps(top+.3,base-3.3,130);
  for (const y of slices) {
    const r=radius(y,true), step=2*r/64;
    for (let i=0;i<64;i++) {
      const x=-r+(i+.5)*step, g=st*x+ct*(y-center.y);
      if (g < full) continue;
      const bucket=Math.floor(g*4);
      const weight=2*Math.sqrt(Math.max(0,r*r-x*x))*step;
      volumes.set(bucket,(volumes.get(bucket)||0)+weight);
    }
  }
  let volume=0;
  const levels=[...volumes.keys()].sort((a,b)=>b-a).map(bucket=>{
    volume+=volumes.get(bucket);
    return {g:bucket/4,volume};
  });
  function gravity(fraction) {
    const target=volume*Math.min(1,fraction)*workingFill;
    let low=0,high=levels.length-1;
    while(low<high) {
      const mid=(low+high)>>1;
      if(levels[mid].volume < target) low=mid+1;
      else high=mid;
    }
    const after=levels[low],before=levels[low-1]||{g:after.g+.25,volume:0};
    return before.g+(after.g-before.g)*(target-before.volume)/(after.volume-before.volume);
  }

  // A horizontal plane through the tilted bottle projects as a shallow, level meniscus.
  function liquid(fraction) {
    if (!fraction) return {body:'',surface:'',front:''};
    const level=gravity(fraction), screenY=center.y+cosPitch*level;
    function sectionPoint(y) {
      const x=(level-ct*(y-center.y))/st, r=radius(y,true);
      return {x:center.x+ct*x-st*(y-center.y),depth:r*r-x*x};
    }
    const samples=[];
    if (Math.abs(st)<.001) {
      const r=radius(center.y+level,true);
      for (const x of evenSteps(-r,r,64)) samples.push({x:center.x+x,depth:Math.max(0,r*r-x*x)});
    } else {
      let priorY=top, prior=sectionPoint(top);
      for (const y of evenSteps(top,base-3,240)) {
        const p=sectionPoint(y);
        if ((p.depth>=0)!==(prior.depth>=0)) {
          let a=priorY,b=y;
          for (let i=0;i<10;i++) {
            const mid=(a+b)/2;
            if ((sectionPoint(mid).depth>=0)===(prior.depth>=0)) a=mid; else b=mid;
          }
          samples.push({x:sectionPoint((a+b)/2).x,depth:0});
        }
        if (p.depth>=0) samples.push(p);
        priorY=y;prior=p;
      }
    }
    if (!samples.length) {
      return {body:enclosed([[-3,screenY],[147,screenY],[147,149],[-3,149]]),surface:'',front:''};
    }
    samples.sort((a,b)=>a.x-b.x);
    const edge=sign=>samples.map(p=>[p.x,screenY+sign*sinPitch*Math.sqrt(p.depth)]);
    const back=edge(-1), front=edge(1);
    return {
      body:enclosed([[-3,screenY],...back,[147,screenY],[147,149],[-3,149]]),
      surface:enclosed([...back,...front.slice().reverse()]),
      // At low fill the tilted plane also cuts the flat heel. Its end chord
      // runs from the back edge to the front; the visible half starts at the
      // horizontal waterline just as it does at a rounded side tangent.
      front:line([[front[0][0],screenY],...front,[front.at(-1)[0],screenY]])
    };
  }

  const lipOuter = spec.lip, lipInner = radius(top,true)-.45;
  const rimTop = top-1, rimBase = top+2;
  const innerLip = enclosed(ring(rimTop,lipInner));
  const model={
    degrees,outer:outline(false),cavity:outline(true),teamReadingBox,
    lowerEdge:line(ring(base-2.6,radius(base-2.6,true),.18,Math.PI-.18)),
    sideHighlight:ribbon(name==='round'?55:53,base-7,2.53,.105),
    softHighlight:ribbon(name==='round'?60:55,base-9,.57,.073),
    neckHighlight:ribbon(top+4.2,45,2.38,.17),
    lipBand:enclosed([...ring(rimTop,lipOuter,0,Math.PI),...ring(rimBase,lipOuter,0,Math.PI).reverse()]),
    mouth:innerLip, ring:enclosed(ring(rimTop,lipOuter))+' '+innerLip,
    innerWall:enclosed([...ring(rimTop,lipInner,Math.PI,tau),...ring(rimTop+2.1,lipInner-.2,Math.PI,tau).reverse()]),
    rimGlint:line(ring(rimTop,lipOuter-1.3,Math.PI*.15,Math.PI*.8)),liquid,readingBand
  };
  cache.set(key,model);
  return model;
}

// Keep one live owner context while the wall, team roster and collection trade
// focus. A skin change restores the previous host before mounting its new glass.
function swappableBottle(container, initial, build) {
  let skin=bottleSkin(initial), enabled=true, current, state, disposed=false;
  function mount() {
    if (skin) container.dataset.bottleSkin=skin;
    else delete container.dataset.bottleSkin;
    current=build(skin);
    current.setActive?.(enabled);
    if (state) current(state);
  }
  mount();
  function paint(value) {if (!disposed) {state=value;current(value);}}
  paint.setSkin=value=>{
    const next=bottleSkin(value);
    if (disposed || skin===next) return;
    current.dispose?.();skin=next;mount();
  };
  paint.setActive=value=>{enabled=value;current.setActive?.(value);};
  paint.dispose=()=>{if (!disposed) {disposed=true;current.dispose?.();}};
  return paint;
}

function collectionDrawing(container, slot, skin, reading) {
  const profiles={flask:'conical',bulb:'round',well:'inkwell'};
  return createTeamBottleDrawing(container,slot,
    (shape,tilt,settings)=>sculptedShapes.includes(shape) ?
      createSculptureStill(container,shape,tilt,reading,settings) :
      createGlassDrawing(container,profiles[shape],reading,-tilt),skin,reading);
}

export function createInkVessel(container,kind) {
  if (container.id!=='tank-drawing') return createGlassDrawing(container,kind);
  return swappableBottle(container,null,skin=>{
    const rest=skin ? collectionDrawing(container,0,skin,true) : createGlassDrawing(container,kind);
    return mountLiveBottle(container,rest,skin);
  });
}

export function createTeamInkVessel(container,slot=0,initial=null) {
  if (slot!==0) return collectionDrawing(container,slot,null,false);
  return swappableBottle(container,initial,skin=>mountLiveBottle(container,collectionDrawing(container,0,skin,true),skin));
}

export function createBottlePreview(container,initial,{interactive=true}={}) {
  return swappableBottle(container,initial,skin=>{
    const rest=collectionDrawing(container,0,skin,interactive);
    return interactive ? mountLiveBottle(container,rest,skin) : rest;
  });
}

function createGlassDrawing(container,kind,showReading=true,teamTilt) {
  const name=Object.hasOwn(models,kind) ? kind : Object.hasOwn(legacy,kind) ? legacy[kind] : 'round';
  const model=bottleModel(name,teamTilt), id='ink-glass-'+(++sequence);
  const viewBox=teamTilt === undefined ? models[name].viewBox : '12 7 120 131';
  const teamReading=showReading && teamTilt !== undefined;
  container.dataset.vessel=name;
  container.innerHTML=`<svg class="ink-vessel" viewBox="${viewBox}" aria-hidden="true" focusable="false">
    <defs>
      <clipPath id="${id}-inside" clipPathUnits="userSpaceOnUse"><path d="${model.cavity}"/></clipPath>
      <clipPath id="${id}-wet" clipPathUnits="userSpaceOnUse"><path data-part="readout-clip" class="vessel-slosh"/></clipPath>
      <clipPath id="${id}-ink" clipPathUnits="userSpaceOnUse"><use href="#${id}-reserve"/><use href="#${id}-liquid"/></clipPath>
      <g id="${id}-reading" class="vessel-reading" text-anchor="middle">
        <text data-part="number" lengthAdjust="spacingAndGlyphs"></text>
        <text data-part="limit" lengthAdjust="spacingAndGlyphs"></text>
        <text data-part="divider" lengthAdjust="spacingAndGlyphs"></text>
        <text data-part="draft" class="vessel-reading-draft" lengthAdjust="spacingAndGlyphs"></text>
      </g>
      <linearGradient id="${id}-glass" x1="0" y1="0" x2="1" y2=".2" gradientUnits="objectBoundingBox">
        <stop stop-color="#46484a" stop-opacity=".40"/><stop offset=".13" stop-color="#ffffff" stop-opacity=".31"/>
        <stop offset=".34" stop-color="#ffffff" stop-opacity=".025"/><stop offset=".65" stop-color="#fafafa" stop-opacity=".035"/>
        <stop offset=".86" stop-color="#e9e9e9" stop-opacity=".24"/><stop offset="1" stop-color="#505254" stop-opacity=".40"/>
      </linearGradient>
      <linearGradient id="${id}-rim" x2=".9" y2=".7"><stop stop-color="#a2a4a5" stop-opacity=".62"/><stop offset=".35" stop-color="#ffffff" stop-opacity=".83"/><stop offset=".72" stop-color="#d4d5d6" stop-opacity=".46"/><stop offset="1" stop-color="#797b7d" stop-opacity=".62"/></linearGradient>
      <linearGradient id="${id}-black" x1="0" x2="1" y1="0" y2=".1"><stop stop-color="#283333"/><stop offset=".36" stop-color="#1e2525"/><stop offset="1" stop-color="#101616"/></linearGradient>
      <linearGradient id="${id}-smoke" x1="0" x2="1" y1="0" y2=".22"><stop stop-color="#a0aaa7"/><stop offset=".46" stop-color="#949e9a"/><stop offset="1" stop-color="#7f8987"/></linearGradient>
    </defs>
    <path d="${model.outer}" fill="url(#${id}-glass)"/>
    <g clip-path="url(#${id}-inside)">
      <g class="vessel-slosh">
        <path id="${id}-reserve" data-part="reserve" fill="url(#${id}-smoke)"/>
        <path data-part="reserve-surface" fill="#b6bfbb"/>
        <path data-part="reserve-line" class="vessel-surface-line"/>
        <path id="${id}-liquid" data-part="liquid" fill="url(#${id}-black)"/>
        <path data-part="liquid-surface" fill="#384443"/>
        <path data-part="liquid-line" class="vessel-surface-line"/>
        <g clip-path="url(#${id}-ink)"><g class="vessel-bubbles" transform="${name==='conical'?'translate(-12 13)':'translate(0 3)'}">
          <circle cx="84" cy="118" r="1.55" style="--rise:-28px;--drift:-3px;--delay:0ms"/>
          <circle cx="92" cy="116" r="1.12" style="--rise:-42px;--drift:4px;--delay:75ms"/>
          <circle cx="76" cy="116" r="1.9" style="--rise:-24px;--drift:3px;--delay:120ms"/>
          <circle cx="86" cy="119" r=".95" style="--rise:-47px;--drift:-2px;--delay:220ms"/>
          <circle cx="69" cy="111" r="1.18" style="--rise:-30px;--drift:-3px;--delay:270ms"/>
          <circle cx="95" cy="116" r="1.6" style="--rise:-35px;--drift:2px;--delay:335ms"/>
        </g></g>
      </g>
    </g>
    <path class="vessel-inner" d="${model.cavity}"/>
    <path class="vessel-edge" d="${model.outer}"/>
    <path class="vessel-heel" d="${model.lowerEdge}"/>
    <path class="vessel-facet" d="${model.sideHighlight}"/><path class="vessel-facet soft" d="${model.softHighlight}"/>
    <path class="vessel-neck-glint" d="${model.neckHighlight}"/>
    <path class="vessel-lip-side" d="${model.lipBand}"/>
    <path class="vessel-aperture" d="${model.mouth}"/>
    <path class="vessel-throat" d="${model.innerWall}"/>
    <path class="vessel-rim" d="${model.ring}" fill-rule="evenodd" fill="url(#${id}-rim)"/>
    <path class="vessel-rim-glint" d="${model.rimGlint}"/>
    ${teamReading ? teamReadingMarkup : showReading ? `<g clip-path="url(#${id}-inside)" pointer-events="none">
      <use href="#${id}-reading" class="vessel-reading-dry"/>
      <use href="#${id}-reading" class="vessel-reading-wet" clip-path="url(#${id}-wet)"/>
    </g>` : ''}
  </svg>`;
  const parts=Object.fromEntries([...container.querySelectorAll('[data-part]')].map(el=>[el.dataset.part,el]));
  function layer(key,fraction) {
    const shape=model.liquid(fraction);
    parts[key].setAttribute('d',shape.body);
    parts[key+'-surface'].setAttribute('d',shape.surface);
    parts[key+'-line'].setAttribute('d',shape.front);
    if (key==='liquid') parts['readout-clip'].setAttribute('d',shape.body);
  }
  let lastTotal,lastAvailable;
  return state=>{
    const total=state.cost>0?state.totalFill:0;
    if (total!==lastTotal) {layer('reserve',total);lastTotal=total;}
    if (state.liquidFill!==lastAvailable) {layer('liquid',state.liquidFill);lastAvailable=state.liquidFill;}
    if (teamReading) paintTeamReading(parts,state,model.teamReadingBox);
    else if (showReading) {
      const largerLimit = container.ownerDocument?.documentElement.dataset.inkRatio === 'lower';
      updateReading(parts,name,model,state,largerLimit ? 1.1 : 1);
    }
    container.classList.toggle('is-over',state.over>0);
    container.classList.toggle('has-draft',state.cost>0);
  };
}

export function bindInkBottle(button, openWallet) {
  const view = button.ownerDocument.defaultView;
  const listeners = new view.AbortController();
  const events = {signal:listeners.signal};
  let press=null, suppressClick=false, fizzTimer=0;
  button.classList.add('ink-interactive');

  function fizz() {
    if (fizzTimer || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    button.classList.add('ink-bubbling');
    fizzTimer=view.setTimeout(()=>{
      button.classList.remove('ink-bubbling'); fizzTimer=0;
    },1250);
  }
  function move(event) {
    if (!press || event.pointerId!==press.id) return;
    const dx=event.clientX-press.x, dy=event.clientY-press.y;
    if (!press.drag && Math.hypot(dx,dy)<press.threshold) return;
    press.drag=true;
    button.classList.add('ink-dragging');
    const lean=clamp(dx*.52-dy*.23,-14,14);
    button.style.setProperty('--ink-angle',number(lean)+'deg');
    button.style.setProperty('--ink-slosh',number(-lean*.64)+'deg');
    fizz();
  }
  function release(cancelled) {
    if (!press) return;
    const {id,drag}=press;
    press=null;
    suppressClick=cancelled || drag;
    button.classList.remove('ink-pressed','ink-dragging');
    button.style.removeProperty('--ink-angle'); button.style.removeProperty('--ink-slosh');
    if (button.hasPointerCapture?.(id)) button.releasePointerCapture(id);
  }
  button.addEventListener('pointerdown',event=>{
    if (press || event.button!==0 || event.isPrimary===false) return;
    if (button.querySelector?.('[data-vessel="fluid"]')) {suppressClick=false;return;}
    press={id:event.pointerId,x:event.clientX,y:event.clientY,threshold:event.pointerType==='touch'?8:5,drag:false};
    suppressClick=false;
    button.classList.add('ink-pressed');
    try { button.setPointerCapture?.(event.pointerId); } catch {}
    fizz();
  },events);
  view.addEventListener('pointermove',move,events);
  view.addEventListener('pointerup',event=>{
    if (event.pointerId!==press?.id) return;
    move(event); release(false);
  },events);
  function cancel(event) { if (event.pointerId===press?.id) release(true); }
  view.addEventListener('pointercancel',cancel,events);
  button.addEventListener('lostpointercapture',cancel,events);
  view.addEventListener('blur',()=>release(true),events);
  button.addEventListener('click',event=>{
    // Native keyboard and assistive activation produce a zero-detail click.
    if (suppressClick && (event.detail>0 || event.pointerType)) {
      suppressClick=false; event.preventDefault(); return;
    }
    suppressClick=false; fizz(); openWallet();
  },events);
  return ()=>{
    listeners.abort(); release(true); view.clearTimeout(fizzTimer);
    button.classList.remove('ink-interactive','ink-bubbling');
  };
}

export function bindWallHusky(button, openCheckIn) {
  const view=button.ownerDocument.defaultView;
  let resetTimer=0;
  function perk() {
    button.classList.add('husky-responding');
    view.clearTimeout(resetTimer);
    resetTimer=view.setTimeout(()=>button.classList.remove('husky-responding'),570);
  }
  function touch(event) { if (event.button===0 && event.isPrimary!==false) perk(); }
  function activate() { perk(); openCheckIn(); }
  button.addEventListener('pointerdown',touch);
  button.addEventListener('click',activate);
  return ()=>{
    button.removeEventListener('pointerdown',touch); button.removeEventListener('click',activate);
    view.clearTimeout(resetTimer); button.classList.remove('husky-responding');
  };
}
