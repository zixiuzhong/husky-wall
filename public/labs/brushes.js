import {paint,strokeHitTest,startWetStroke} from '../editor.js';
import {fillCanvasRegion} from '../paint-fill.js';
import {BRUSH_DEFAULTS,BRUSH_RANGES,PAINT_TOOLS,BRUSH_TOOLS,BASIC_TOOLS,normalizeBrushSettings,appendPaintPoint} from '../brush-settings.js';
import {getPublishedSettings,labNav,mountLabSettings} from './settings.js';
import {createBrushProfile} from '../brush-profile.js';
import {practiceTag} from './brush-sample.js';
import {editorIcon} from '../editor-icons.js';

const byId=id=>document.getElementById(id);
const canvas=byId('canvas'), response=byId('response'), tip=byId('size'), status=byId('draw-status');
const names=BRUSH_TOOLS;
const aerosol=new Set(['skinny-cap','fat-cap','dry-pastel','splatter-cap']);
const inkColors={'Carbon':'#18262b','Vermilion':'#f66342','Mint':'#48d4ae','Cobalt':'#284fc0','Ochre':'#f0b841','Cream':'#fff4d1'};
let settings={...BRUSH_DEFAULTS}, brush='skinny-cap', width=BRUSH_DEFAULTS.defaultWidth, color='#2048a8';
let strokes=practiceTag(), points=0, gesture=null, frame=0;
const undo=[], redo=[], chips=new Map(), colors=new Map(), sliders={};
const post=(set,ratio)=>({w:1,h:1,boardAspect:ratio,content:{strokes:set,space:{w:1,h:1}}});

function countPoints(){points=strokes.reduce((n,stroke)=>n+stroke.points.length,0);}
function newStroke(kind,points,seed,colorValue=color) {
  const stroke={brush:kind,width,color:colorValue,points};
  if (kind!=='eraser') stroke.flow=settings.flow;
  if (aerosol.has(kind)) stroke.spread=settings.spread;
  if (aerosol.has(kind)||kind==='mop') stroke.seed=seed;
  return stroke;
}
function repaint() {
  frame=0;
  if (gesture?.wet) gesture.wet();
  else paint(canvas,post(strokes,canvas.width/canvas.height));
  byId('undo').disabled=!!gesture||undo.length===0; byId('redo').disabled=!!gesture||redo.length===0;
}
function requestPaint(){if(!frame)frame=requestAnimationFrame(repaint);}
const samplePath=[[80,680],[190,350],[231,256],[290,386],[351,610],[419,655],[481,390],[536,268],[596,420],[647,644],[724,435],[805,298],[920,544]];
function samplePaint(c,kind,tone,thumbnail=false) {
  const coords=[samplePath[0]];
  for(const point of samplePath.slice(1)) appendPaintPoint(coords,point,settings.smoothing,point===samplePath.at(-1));
  let set;
  if (kind==='fill') {
    set=[{brush:'fill',width:1,color:tone,rowHeight:398,points:[[180,295],[820,295]]}];
  } else if (kind==='stroke-eraser'||kind==='eraser') {
    set=[{brush:'chisel',color:tone,width:36,points:[[160,660],[370,300],[624,620],[840,345]]},
      {brush:'eraser',color:tone,width:36,points:[[495,100],[515,900]]}];
    if (kind==='stroke-eraser') set[0].points=[[140,700],[375,260],[420,295]];
  } else {
    const stroke=newStroke(kind,coords,517,tone);
    stroke.width=thumbnail ? 19 : width;
    set=[stroke];
  }
  const p=post(set,c.width/c.height);
  // The narrow preview strips use the same effective nib scale as the practice wall.
  p.content.space={w:2.8,h:2.8};
  for(const stroke of set) {
    stroke.points=stroke.points.map(pair=>pair.map(n=>n/2.8));
    if(stroke.rowHeight)stroke.rowHeight/=2.8;
  }
  paint(c,p);
}
function refreshTools() {
  for (const [name,chip] of chips) {
    const on=name===brush;
    chip.setAttribute('aria-pressed',String(on));
    const previewKey=[on,settings.smoothing,settings.flow,settings.spread].join('/');
    if(chip.dataset.preview!==previewKey) {
      samplePaint(chip.firstChild,name,on?'#fcf8dd':'#192d2c',true);
      chip.dataset.preview=previewKey;
    }
  }
  for (const [tone,button] of colors) button.setAttribute('aria-pressed',String(tone===color));
  byId('custom-color').value=color;
  tip.value=width;tip.disabled=brush==='fill'; byId('size-value').textContent=String(width);
  for (const [key,input] of Object.entries(sliders)) {
    input.disabled=['fill','eraser','stroke-eraser'].includes(brush) || (key==='spread' && !aerosol.has(brush));
    input.value=settings[key]; input.previousElementSibling.textContent=settings[key]+'%';
  }
  byId('customize-title').textContent=BASIC_TOOLS.includes(brush) ? 'Brush settings' : 'Brush settings · '+names[brush];
  samplePaint(response,brush,color);
}
for (const [key,name] of Object.entries(names)) {
  const button=document.createElement('button'), icon=document.createElement('canvas'), label=document.createElement('span');
  button.type='button'; icon.width=104;icon.height=30;icon.setAttribute('aria-hidden','true');label.textContent=name;
  button.append(icon,label);chips.set(key,button);byId(BASIC_TOOLS.includes(key) ? 'brush-list' : 'extra-brushes').append(button);
  button.onclick=()=>{
    profile.edit({brush:key});
    status.textContent=brush==='fill'?'Tap inside a closed outline to fill it.':brush==='stroke-eraser'?'Drag across a mark to remove its whole stroke.':brush==='eraser'?'Drag to erase only the paint under the tip.':'Drag to paint on the wall.';
  };
}
for(const [name,tone] of Object.entries(inkColors)) {
  const button=document.createElement('button');button.type='button';button.style.background=tone;
  button.setAttribute('aria-label',name);button.title=name;button.onclick=()=>{profile.edit({color:tone});};
  colors.set(tone,button);byId('palette').append(button);
}
const custom=document.createElement('label'), customInput=document.createElement('input');
custom.className='custom-paint';customInput.type='color';customInput.id='custom-color';customInput.setAttribute('aria-label','Custom paint color');
customInput.oninput=()=>{profile.edit({color:customInput.value});};custom.append(customInput);byId('palette').append(custom);
tip.oninput=()=>{profile.edit({width:Number(tip.value)});};
const parameterNames={flow:'Paint flow',spread:'Spray spread',smoothing:'Stroke smoothing'};
function buildSliders(host,change) {
  const fields={};
  for(const [key,name] of Object.entries(parameterNames)) {
    const group=document.createElement('label'),label=document.createElement('span'),readout=document.createElement('output'),input=document.createElement('input');
    group.className='control';label.textContent=name;Object.assign(input,{type:'range',min:BRUSH_RANGES[key][0],max:BRUSH_RANGES[key][1],value:BRUSH_DEFAULTS[key]});
    readout.textContent=input.value+'%';
    input.oninput=()=>{readout.textContent=input.value+'%';change(key,Number(input.value));};
    group.append(label,readout,input);host.append(group);fields[key]=input;
  }
  return fields;
}
Object.assign(sliders,buildSliders(byId('tuning'),(key,value)=>profile.edit({[key]:value})));
const profile=createBrushProfile({apply(value) {
  brush=value.brush;width=value.width;color=value.color;settings=value;refreshTools();
},status(message){byId('brush-sync').textContent=message;}});

const initialBrush=byId('starting-brush'),initialSize=byId('starting-size'),ownerPanel=byId('wall-defaults');
for(const [name,label] of Object.entries(PAINT_TOOLS))initialBrush.add(new Option(label,name));
let ownerSettings={...BRUSH_DEFAULTS}, ownerMounted=false;
const ownerControls=buildSliders(byId('wall-tuning'),(key,value)=>{ownerSettings[key]=value;});
initialBrush.onchange=()=>{ownerSettings.defaultBrush=initialBrush.value;};
initialSize.oninput=()=>{ownerSettings.defaultWidth=Number(initialSize.value);byId('starting-size-value').textContent=initialSize.value;};
function showWallDefaults(value) {
  ownerSettings=normalizeBrushSettings(value);
  initialBrush.value=ownerSettings.defaultBrush;initialSize.value=ownerSettings.defaultWidth;byId('starting-size-value').textContent=initialSize.value;
  for(const [key,input] of Object.entries(ownerControls)) {
    input.value=ownerSettings[key];input.previousElementSibling.textContent=input.value+'%';
  }
}

function remember(before) {
  undo.push(before);
  if (undo.length>35) undo.shift();
  redo.length=0;
}
for (const id of ['undo','redo']) byId(id).append(editorIcon(id));
byId('undo').onclick=()=>{if(!gesture && undo.length){redo.push(strokes);strokes=undo.pop();countPoints();repaint();}};
byId('redo').onclick=()=>{if(!gesture && redo.length){undo.push(strokes);strokes=redo.pop();countPoints();repaint();}};
byId('clear').onclick=()=>{if(!gesture&&strokes.length){remember(strokes);strokes=[];countPoints();repaint();status.textContent='Wall cleared. Undo brings your paint back.';}};
byId('sample').onclick=()=>{if(!gesture){remember(strokes);strokes=practiceTag();countPoints();repaint();status.textContent='Sample loaded. Paint over it or fill a closed shape.';}};
function point(e){
  const rect=canvas.getBoundingClientRect();
  return [Math.round(Math.max(0,Math.min(1000,1000*(e.clientX-rect.left)/rect.width))),
    Math.round(Math.max(0,Math.min(1000,1000*(e.clientY-rect.top)/rect.height)))];
}
function removeTouched(a,b){
  const hits=gesture.hit(a,b,Math.max(2,width*Math.min(canvas.width,canvas.height)/400*1.35));
  if(!hits.length)return;
  const touched=new Set(hits);strokes=strokes.filter(stroke=>!touched.has(stroke));countPoints();
}
canvas.addEventListener('pointerdown',e=>{
  if(gesture||!e.isPrimary||e.button!==0)return;
  e.preventDefault();
  const pos=point(e), current=post(strokes,canvas.width/canvas.height);
  if(brush==='fill') {
    const pigments=paint(canvas,current);
    const result=fillCanvasRegion(canvas,{width:canvas.width,height:canvas.height},pos,color,12000-points,pigments);
    if(result.error){status.textContent=result.error;return;}
    remember(strokes);strokes=[...strokes,result.stroke];countPoints();requestPaint();status.textContent='Area filled.';return;
  }
  if(brush!=='stroke-eraser'&&points>=12000){status.textContent='Drawing limit reached. Undo or remove a stroke.';return;}
  gesture={id:e.pointerId,before:strokes,last:pos};
  if(brush==='stroke-eraser') {
    gesture.hit=strokeHitTest(canvas,current);removeTouched(pos,pos);
  }else{
    gesture.stroke=newStroke(brush,[pos],crypto.getRandomValues(new Uint32Array(1))[0]);
    strokes=[...strokes,gesture.stroke];points++;
    gesture.wet=startWetStroke(canvas,post(strokes,canvas.width/canvas.height),gesture.stroke);
  }
  canvas.setPointerCapture(e.pointerId);requestPaint();
});
function drawEvent(e) {
  if(!gesture||gesture.id!==e.pointerId)return;
  for(const event of [...(e.getCoalescedEvents?.()||[]),e]) {
    const pos=point(event);
    if (gesture.hit) removeTouched(gesture.last,pos);
    else if(points<12000&&appendPaintPoint(gesture.stroke.points,pos,brush==='eraser'?0:settings.smoothing,event.type==='pointerup')) points++;
    gesture.last=pos;
  }
  requestPaint();
}
function finish(e){
  if(!gesture||gesture.id!==e.pointerId)return;
  if(e.type==='pointerup')drawEvent(e);
  if(gesture.before!==strokes)remember(gesture.before);
  gesture=null;requestPaint();
}
canvas.addEventListener('pointermove',drawEvent);
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,finish);
new ResizeObserver(()=>{
  const rect=canvas.getBoundingClientRect(), factor=Math.min(devicePixelRatio||1,2,1600/Math.max(1,rect.width));
  const w=Math.max(1,Math.round(rect.width*factor)),h=Math.max(1,Math.round(w/1.56));
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;requestPaint();}
}).observe(canvas);
countPoints();refreshTools();repaint();
labNav(document.querySelector('[data-lab-nav]'),'brushes');
let accountVersion=0,currentMember;
async function identify() {
  const version=++accountVersion;
  try {
    const response=await fetch('/api/me',{credentials:'same-origin',cache:'no-store'});
    if(!response.ok) throw Error('Account unavailable');
    const {user}=await response.json();
    if(version!==accountVersion) return;
    const id=user?.id || null;
    if(id===currentMember) await profile.refresh();else profile.setMember(id);
    currentMember=id;
    byId('profile-link').hidden=Boolean(id);
    ownerPanel.hidden=!user?.isAdmin;
    if(ownerPanel.hidden) ownerPanel.open=false;
    if(user?.isAdmin && !ownerMounted) {
      ownerMounted=true;
      await mountLabSettings({key:'brushes',defaults:BRUSH_DEFAULTS,normalize:normalizeBrushSettings,
        read:()=>({...ownerSettings}),write:showWallDefaults,container:byId('lab-actions')});
    }
  } catch {
    if(version===accountVersion) byId('brush-sync').textContent=currentMember ? 'Your account is offline.' : 'Using brushes on this device.';
  } finally { if(version===accountVersion) byId('personal-tools').disabled=false; }
}
await Promise.all([getPublishedSettings('brushes').then(profile.setDefaults).catch(()=>{}),identify()]);
window.addEventListener('focus',()=>void identify());
window.addEventListener('pagehide',()=>void profile.flush());
document.addEventListener('visibilitychange',()=>{if(document.hidden) void profile.flush();});
