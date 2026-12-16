import {normalizeBottleSettings,clampBottle,bottleRestPitch,dragPitch,cavitySlices,innerSections,fluidLevel,rotateBottle,bottleProjectionScale,stepBottleMotion,cameraPitch,cameraUp} from './bottle-model.js';
import {createBottleGL} from './bottle-gl.js';
import {createBottleCanvas,projectedCavityContour} from './bottle-canvas.js';
import {glassReadingBox,paintTeamReading,teamReadingMarkup} from '../ink-reading.js';

const radians=Math.PI/180;
export function createFluidBottle(host,initial,{target=host,onFailure,initialState}={}) {
  const doc=host.ownerDocument, win=doc.defaultView;
  const canvas=()=>{const c=doc.createElement('canvas');c.className='fluid-bottle-canvas';c.setAttribute('aria-hidden','true');return c;};
  let surface=canvas(),renderer;
  try {renderer=createBottleGL(surface,initial?.shape);}catch{/* Canvas-backed projection remains available with restrictive graphics drivers. */}
  let backend=renderer?'webgl':'canvas2d';
  if(!renderer && win.Path2D) {surface=canvas();renderer=createBottleCanvas(surface);}
  if(!renderer)return null;
  const readout=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  readout.setAttribute('class','team-reading-overlay');
  readout.setAttribute('aria-hidden','true');
  readout.innerHTML=teamReadingMarkup;
  const parts=Object.fromEntries([...readout.querySelectorAll('[data-part]')].map(node=>[node.dataset.part,node]));
  let settings=normalizeBottleSettings(initial),inner=innerSections(settings.shape,settings.glass),slices=cavitySlices(inner,settings.shape);
  let state=initialState ?? {totalFill:1,liquidFill:1,capacity:50,remaining:50,left:50,cost:0,over:0,unlimited:false};
  let roll=settings.tilt*radians,nod=bottleRestPitch(settings.shape);
  const motion={roll,nod,vr:0,vn:0,vx:0,vz:0,sx:0,sz:0};
  const reduced=win.matchMedia('(prefers-reduced-motion: reduce)');
  let raf=0,last=0,elapsed=0,visible=true,stopped=false,burst=0,press=null,suppressClick=false;
  let shownLiquid=state.liquidFill,shownTotal=state.totalFill;
  const particles=[];
  const bubbleData=new Float32Array(30);
  const listeners=new win.AbortController(),ev={signal:listeners.signal};
  host.dataset.vessel='fluid';
  host.dataset.renderer=backend;
  host.replaceChildren(surface,readout);
  function invalidate(){if(!raf&&!stopped&&visible&&!doc.hidden)raf=win.requestAnimationFrame(draw);}
  function emitBubbles(strength) {
    if(reduced.matches||settings.bubbles<=0||state.totalFill<=0)return;
    burst=Math.max(burst,.45*strength);
    const count=Math.max(1,Math.round(settings.bubbles*(4+5*strength)));
    for(let i=0;i<count;i++){
      const x=(Math.random()-.5)*.52, z=.14+Math.random()*.19;
      const bottom=inner[0][0]+.045;
      const start=rotateBottle(x,bottom+.06*Math.random(),z,motion.roll,motion.nod);
      particles.push({x:start[0],y:start[1],z:start[2],age:-.24*Math.random(),speed:.32+.29*Math.random(),r:.011+.018*Math.random(),sway:Math.random()*6});
    }
    if(particles.length>10)particles.splice(0,particles.length-10);
    invalidate();
  }
  function impulse() {
    if(reduced.matches)return;
    motion.vx+=.78;motion.vz-=.23;emitBubbles(1);invalidate();
  }
  function down(e){
    if(press||e.button!==0||e.isPrimary===false)return;
    suppressClick=false;
    press={id:e.pointerId,x:e.clientX,y:e.clientY,drag:false,threshold:e.pointerType==='touch'?8:5};
    try{target.setPointerCapture(e.pointerId);}catch{}
  }
  function move(e){
    if(!press||press.id!==e.pointerId)return;
    const dx=e.clientX-press.x,dy=e.clientY-press.y;
    if(!press.drag&&Math.hypot(dx,dy)<press.threshold)return;
    if(!press.drag){emitBubbles(.55);press.drag=true;}
    roll=settings.tilt*radians+clampBottle(-dx*.009,-.62,.62);
    nod=bottleRestPitch(settings.shape)+dragPitch(dy);
    if(reduced.matches){motion.roll=roll;motion.nod=nod;}
    invalidate();
  }
  function release(e,cancelled=false) {
    if(!press || (e?.pointerId!=null&&e.pointerId!==press.id))return;
    if(!cancelled)move(e);
    const {drag,id}=press;press=null;
    suppressClick=drag||cancelled;
    if(target.hasPointerCapture?.(id))target.releasePointerCapture(id);
    roll=settings.tilt*radians;nod=bottleRestPitch(settings.shape);
    if(!cancelled&&!drag)impulse();
    if(reduced.matches){motion.roll=roll;motion.nod=nod;}
    invalidate();
  }
  target.addEventListener('pointerdown',down,ev);win.addEventListener('pointermove',move,ev);
  win.addEventListener('pointerup',e=>release(e),ev);
  for(const event of ['pointercancel','lostpointercapture'])target.addEventListener(event,e=>release(e,true),ev);
  win.addEventListener('blur',()=>release(null,true),ev);
  target.addEventListener('click',event=>{
    if(suppressClick && (event.detail>0||event.pointerType)) {
      suppressClick=false;event.preventDefault();event.stopImmediatePropagation();return;
    }
    suppressClick=false;if(!event.detail)impulse();
  },{...ev,capture:true});
  const resize=win.ResizeObserver?new win.ResizeObserver(()=>invalidate()):null;
  if(resize)resize.observe(host);else win.addEventListener('resize',invalidate,ev);
  const observer=win.IntersectionObserver?new win.IntersectionObserver(entries=>{visible=entries.at(-1)?.isIntersecting!==false;if(visible)invalidate();}):null;
  observer?.observe(host);
  function updateMotionPreference(){
    if(reduced.matches){Object.assign(motion,{roll,nod,vr:0,vn:0,sx:0,sz:0,vx:0,vz:0});particles.length=0;burst=0;}
    invalidate();
  }
  reduced.addEventListener('change',updateMotionPreference,ev);
  doc.addEventListener('visibilitychange',()=>{last=0;invalidate();},ev);
  function fallback(event) {
    event?.preventDefault();
    if(stopped)return;
    if(backend==='webgl' && win.Path2D) {
      const fresh=canvas();
      let software;
      try {software=createBottleCanvas(fresh);}catch{}
      if(software){
        surface.removeEventListener('webglcontextlost',fallback);
        renderer.dispose();surface.replaceWith(fresh);surface=fresh;renderer=software;
        backend='canvas2d';host.dataset.renderer=backend;invalidate();return;
      }
    }
    if(onFailure)onFailure();
  }
  surface.addEventListener('webglcontextlost',fallback,ev);
  let lettering,lastLabelState;
  function label(frame,contour) {
    const {w,h,roll,nod,scale}=frame;
    const moved=!lettering || lettering.inner!==inner || lettering.w!==w || lettering.h!==h ||
      Math.abs(lettering.scale-scale)>.3 || Math.abs(lettering.roll-roll)>.003 || Math.abs(lettering.nod-nod)>.003;
    if(moved) {
      const profile=contour || projectedCavityContour(inner,roll,nod,settings.shape);
      const box=glassReadingBox(profile.map(([x,y])=>[w/2+x*scale,h/2-y*scale]));
      lettering={inner,w,h,roll,nod,scale,box};
      readout.setAttribute('viewBox','0 0 '+w+' '+h);
    }
    if(moved || lastLabelState!==state){paintTeamReading(parts,state,lettering.box);lastLabelState=state;}
  }
  function draw(stamp){
    raf=0;if(stopped||!visible||doc.hidden)return;
    const cw=host.clientWidth,ch=host.clientHeight;if(!cw||!ch)return;
    const dpr=Math.min(win.devicePixelRatio||1,2,650/Math.max(cw,ch));
    const w=Math.max(1,Math.round(cw*dpr)),h=Math.max(1,Math.round(ch*dpr));
    const dt=last?Math.min((stamp-last)/1000,.045):1/60;last=stamp;elapsed+=dt;
    if(!reduced.matches)stepBottleMotion(motion,{roll,nod},dt,settings.viscosity);
    burst=reduced.matches?0:burst*Math.exp(-dt*(2.4+settings.viscosity*4.6));
    const transition=reduced.matches?1:1-Math.exp(-dt*12);
    shownLiquid+=(state.liquidFill-shownLiquid)*transition;shownTotal+=(state.totalFill-shownTotal)*transition;
    if(Math.abs(state.liquidFill-shownLiquid)<.001)shownLiquid=state.liquidFill;
    if(Math.abs(state.totalFill-shownTotal)<.001)shownTotal=state.totalFill;
    const {sx,sz}=motion;
    const level=f=>fluidLevel(slices,f,motion.roll,motion.nod,sx,sz);
    const liquid=level(shownLiquid), total=state.cost>0?level(shownTotal):-2;
    bubbleData.fill(0);
    for(let i=particles.length-1;i>=0;i--){
      const b=particles[i];b.age+=dt;
      const y=b.y+b.speed*Math.max(0,b.age)/(1+settings.viscosity*.55),x=b.x+.016*Math.sin(b.age*5+b.sway);
      const top=Math.max(liquid,total)+sx*x+sz*b.z;
      if(y>top-.012||b.age>3.2){particles.splice(i,1);continue;}
      if(b.age>=0)bubbleData.set([x,y*cameraUp-b.z*cameraPitch,b.r*Math.min(1,b.age*12+.24)],i*3);
    }
    const wave=reduced.matches?0:Math.min(.052,.046*(Math.abs(motion.vx)+Math.abs(motion.vz))+.032*burst);
    const frame={w,h,dpr,scale:bottleProjectionScale(settings.shape,motion.roll,motion.nod,w,h,settings.scale),roll:motion.roll,nod:motion.nod,sx,sz,liquid,total,settings,time:elapsed,wave,over:state.over,bubbles:bubbleData};
    try {label(frame,renderer.draw(frame));}
    catch {fallback();return;}
    const energy=Math.abs(roll-motion.roll)+Math.abs(nod-motion.nod)+Math.abs(motion.vr)+Math.abs(motion.vn)+Math.abs(motion.vx)+Math.abs(motion.vz)+Math.abs(sx)+Math.abs(sz);
    if(!reduced.matches&&(energy>.0015||particles.length||burst>.002||shownLiquid!==state.liquidFill||shownTotal!==state.totalFill))invalidate();
    else last=0;
  }
  invalidate();
  return {
    state(value) {
      state=value;host.classList.toggle('is-over',state.over>0);host.classList.toggle('has-draft',state.cost>0);invalidate();
    },
    settings(value){
      const next=normalizeBottleSettings(value);
      if(settings.shape!==next.shape||settings.glass!==next.glass){
        inner=innerSections(next.shape,next.glass);slices=cavitySlices(inner,next.shape);
      }
      if(settings.shape!==next.shape)nod=bottleRestPitch(next.shape);
      settings=next;roll=settings.tilt*radians;
      if(reduced.matches){motion.roll=roll;motion.nod=nod;}
      invalidate();
    },
    shake(){
      if(!reduced.matches){motion.vr+=1.6;motion.vx+=.85;}
      impulse();
    },
    dispose(){
      if(stopped)return;
      stopped=true;listeners.abort();release(null,true);resize?.disconnect();observer?.disconnect();win.cancelAnimationFrame(raf);renderer.dispose();
      delete host.dataset.renderer;
    }
  };
}
