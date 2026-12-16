import { DEFAULT_LIMITS, LIMIT_FIELDS, normalizeLimits, quotePost, budgetCapacity } from '../ink-limits.js';
import { mountLabSettings } from './settings.js';
import {paint} from '../editor.js';
import {sniffUploadType,UPLOAD_ACCEPT,isWallImage} from '../wall-upload-format.js';
import {readImagePreview} from '../wall-upload-preview.js';
import { openWallPdf, renderWallPdfPage } from '../wall-pdf.js';

const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US',{maximumFractionDigits:1});
const count = n => format.format(n);
const kinds = {
  text:{title:'Text',ceiling:'textMax',ceilingLabel:'Character limit'},
  draw:{title:'Drawing',ceiling:'drawMax',ceilingLabel:'Point limit'},
  pdf:{title:'Upload',ceiling:'pdfMaxKiB',ceilingLabel:'Upload limit (KiB)'}
};
const geometry = {text:[48,34],draw:[30,29],pdf:[12,25]};
const samples = [
  [[130,700],[250,245],[412,715],[542,236]],
  [[568,242],[524,450],[506,605],[533,695],[615,728],[710,683],[776,565],[866,260]]
];
function sampleStroke(points) {
  return {brush:byId('sample-brush').value,flow:byId('sample-flow').valueAsNumber,
    width:5,color:'#2549a4',points:points.map(p=>[...p])};
}
let kind='text', limits={...DEFAULT_LIMITS}, strokes=samples.map(sampleStroke);
const uploadSamples={
  pdf:{mediaType:'application/pdf',kib:'300',bytes:300*1024},
  image:{mediaType:'image/png',kib:'300',bytes:300*1024}
};
let uploadKind='pdf', fileVersion=0, drag=null;
const draw = byId('draw-canvas');
const drawingCache={};
byId('pdf-file').accept=UPLOAD_ACCEPT;

function amount(input, fallback) {
  return Number.isFinite(input.valueAsNumber) && input.validity.valid ? input.valueAsNumber : fallback;
}
function ruleKeys() {
  const info = kinds[kind];
  return {rate:'pixelsPerInk',edge:kind+'Edge',ceiling:info.ceiling};
}
function showRules() {
  const info = kinds[kind];
  const title=kind==='pdf' ? (uploadKind==='image' ? 'Image' : 'PDF') : info.title;
  byId('rule-title').textContent = title+' rules';
  byId('ceiling-label').textContent = info.ceilingLabel;
  for (const [id,key] of Object.entries(ruleKeys())) {
    const field = byId(id), spec = LIMIT_FIELDS[key];
    Object.assign(field,{min:spec.min,max:spec.max,step:spec.step||1,value:limits[key]});
    field.removeAttribute('aria-invalid');
  }
}
function content() {
  if (kind==='text') return {text:byId('sample-text').value,size:amount(byId('type-size'),40)/1000,font:'sans'};
  if (kind==='draw') return {strokes};
  const {bytes,mediaType}=uploadSamples[uploadKind];
  return {bytes,mediaType};
}
function paintDrawing() {
  if (kind!=='draw') return;
  const width = Math.round(draw.clientWidth*Math.min(window.devicePixelRatio||1,2));
  const height = Math.round(draw.clientHeight*Math.min(window.devicePixelRatio||1,2));
  if (!width || !height) return;
  if (draw.width!==width || draw.height!==height) { draw.width=width; draw.height=height; }
  const [w,h]=geometry.draw;
  paint(draw,{kind:'draw',boardAspect:1.6,w:w/100,h:h/100,content:{strokes}});
}
function refresh() {
  const [w,h]=geometry[kind], board=byId('board').value, ink=amount(byId('budget'),0);
  const sample=content();
  const quote=quotePost({kind,board,boardAspect:1.6,w:w/100,h:h/100,content:sample},limits,drawingCache);
  const available=budgetCapacity(kind,board,ink,limits,sample.mediaType);
  const frame=byId('sample-frame');
  frame.style.width=w+'%';frame.style.height=h+'%';frame.dataset.invalid=String(Boolean(quote.error));
  byId('sample-wall').dataset.board=board;
  byId('frame-w').nextElementSibling.textContent=w+'%';
  byId('frame-h').nextElementSibling.textContent=h+'%';
  byId('wall-text').textContent=byId('sample-text').value;
  const over=quote.cost>ink;
  byId('sample-cost').textContent=count(quote.cost)+' Ink';
  byId('remaining').textContent=count(Math.abs(ink-quote.cost))+' Ink';
  byId('remaining-label').textContent=over?'Over budget':'Remaining';
  byId('ink-used').style.width=(ink ? Math.min(100,100*quote.cost/ink) : quote.cost ? 100 : 0)+'%';
  byId('ink-used').closest('section').dataset.over=String(over||Boolean(quote.error));
  const unit=kind==='draw' ? 'full-opacity pixels' : kind==='text' ? 'glyph pixels' : 'placed pixels';
  byId('sample-measure').textContent=count(quote.units)+' '+unit+' · '+count(quote.divisor)+' px/Ink · '+quote.multiplier+'× wall';
  byId('capacity').textContent='Your budget covers '+count(available.maximum)+' '+unit+'.';
  byId('wall-text').style.fontSize=(quote.fontSize/1000*byId('sample-wall').clientWidth)+'px';
  byId('type-size').nextElementSibling.textContent=byId('type-size').value+' px';
  const allowance=byId('allowance-frame');
  allowance.style.width=allowance.style.height=available.frameEdge+'%';
  allowance.hidden=!byId('show-allowance').checked || !available.frameEdge;
  const problem=byId('violation');
  problem.textContent=quote.error || (over?'This post exceeds the trial budget.':'');
  problem.hidden=!problem.textContent;
  byId('draw-undo').disabled=byId('draw-clear').disabled=!strokes.length || Boolean(drag);
  paintDrawing();
}
function selectKind(value) {
  drag=null;kind=value==='image' ? 'pdf' : value;
  if (kind==='pdf') {uploadKind=value;showUpload();}
  for (const button of document.querySelectorAll('[data-kind]')) {
    button.setAttribute('aria-pressed',String(button.dataset.kind===value));
  }
  for (const key of Object.keys(kinds)) {
    byId(key+'-sample').hidden=key!==kind;
  }
  byId('wall-text').hidden=kind!=='text';draw.hidden=kind!=='draw';byId('pdf-face').hidden=kind!=='pdf';
  const [w,h]=geometry[kind];byId('frame-w').value=w;byId('frame-h').value=h;
  showRules();refresh();
}
for (const button of document.querySelectorAll('[data-kind]')) button.onclick=()=>{fileVersion++;selectKind(button.dataset.kind);};
for (const [i,id] of ['frame-w','frame-h'].entries()) byId(id).oninput=()=>{geometry[kind][i]=Number(byId(id).value);refresh();};
for (const id of ['budget','board','sample-text','type-size','show-allowance']) byId(id).addEventListener('input',refresh);
for (const id of ['sample-brush','sample-flow']) {
  byId(id).oninput=()=>{
    strokes=strokes.map(s=>({...s,brush:byId('sample-brush').value,flow:byId('sample-flow').valueAsNumber}));
    byId('sample-flow').nextElementSibling.textContent=byId('sample-flow').value+'%';
    refresh();
  };
}
for (const id of ['rate','edge','ceiling']) {
  const field=byId(id);
  field.oninput=()=>{
    const valid=field.validity.valid;
    field.setAttribute('aria-invalid',String(!valid));
    if (valid) {limits={...limits,[ruleKeys()[id]]:field.valueAsNumber};refresh();}
  };
}

function drawPoint(event) {
  const bounds=draw.getBoundingClientRect();
  return [Math.max(0,Math.min(1000,(event.clientX-bounds.left)*1000/bounds.width)),Math.max(0,Math.min(1000,(event.clientY-bounds.top)*1000/bounds.height))];
}
draw.onpointerdown=event=>{
  if (drag || event.button!==0 || strokes.reduce((sum,s)=>sum+s.points.length,0)>=DEFAULT_LIMITS.drawMax) return;
  const stroke=sampleStroke([drawPoint(event)]);
  strokes.push(stroke);drag={id:event.pointerId,stroke,count:strokes.reduce((sum,s)=>sum+s.points.length,0)};
  draw.setPointerCapture(event.pointerId);refresh();
};
draw.onpointermove=event=>{
  if (event.pointerId!==drag?.id) return;
  const updates=event.getCoalescedEvents?.();
  for (const item of updates?.length ? updates : [event]) {
    const p=drawPoint(item), last=drag.stroke.points.at(-1);
    if (drag.count>=DEFAULT_LIMITS.drawMax) break;
    if (Math.hypot(p[0]-last[0],p[1]-last[1])<1) continue;
    drag.stroke.points.push(p);drag.count++;
  }
  refresh();
};
function endStroke(event){if(event.pointerId===drag?.id){drag=null;refresh();}}
for (const event of ['pointerup','lostpointercapture','pointercancel']) draw.addEventListener(event,endStroke);
byId('draw-undo').onclick=()=>{strokes.pop();refresh();};
byId('draw-clear').onclick=()=>{strokes=[];refresh();};
byId('draw-sample-add').onclick=()=>{
  const points=samples[strokes.length%2];
  if(strokes.reduce((sum,s)=>sum+s.points.length,0)+points.length>DEFAULT_LIMITS.drawMax) return;
  strokes.push(sampleStroke(points));refresh();
};
new ResizeObserver(refresh).observe(byId('sample-wall'));

function showUpload() {
  const sample=uploadSamples[uploadKind],face=byId('pdf-face'),tag=byId('pdf-tag');
  face.dataset.media=uploadKind;
  tag.textContent=uploadKind==='image' ? 'Image' : 'PDF';
  tag.hidden=Boolean(sample.preview);
  face.replaceChildren(tag);
  if (sample.preview) face.append(sample.preview);
  byId('sample-kib').value=sample.kib;
  byId('pdf-help').textContent=sample.description || 'Files stay on this device.';
}
byId('sample-kib').oninput=()=>{
  fileVersion++;
  const field=byId('sample-kib');
  uploadSamples[uploadKind]={mediaType:uploadSamples[uploadKind].mediaType,kib:field.value,bytes:Math.round(amount(field,0)*1024)};
  byId('pdf-file').value='';
  showUpload();refresh();
};
byId('pdf-file').onchange=async()=>{
  const file=byId('pdf-file').files[0],version=++fileVersion;
  if (!file) return;
  const picker=byId('pdf-file');
  picker.value='';
  let loading,sample,detectedKind;
  try {
    const type=sniffUploadType(new Uint8Array(await file.slice(0,16).arrayBuffer()));
    if (!type) throw Error('Choose a PDF, WebP, PNG or JPEG file.');
    if (version!==fileVersion) return;
    detectedKind=isWallImage(type) ? 'image' : 'pdf';
    sample={mediaType:type,kib:'',bytes:file.size,description:file.name+' · '+count(file.size/1024)+' KiB'};
    uploadSamples[detectedKind]=sample;
    selectKind(detectedKind);
    if(file.size>limits.pdfMaxKiB*1024) return;
    let rendered;
    if (isWallImage(type)) rendered=await readImagePreview(file,type);
    else {
      loading=await openWallPdf(file);
      rendered=await renderWallPdfPage(await loading.promise,1,480);
    }
    if (uploadSamples[detectedKind]!==sample) return;
    sample.preview=rendered.canvas;
    if (kind==='pdf' && uploadKind===detectedKind) showUpload();
  } catch (error) {
    if(sample && uploadSamples[detectedKind]===sample) {
      sample.description=file.name+' · preview unavailable.';
      if (kind==='pdf' && uploadKind===detectedKind) showUpload();
    } else if(version===fileVersion) byId('pdf-help').textContent=error.message==='Choose a PDF, WebP, PNG or JPEG file.' ? error.message : file.name+' · preview unavailable.';
  } finally { if(loading) await loading.destroy(); }
};
const params=new URLSearchParams(location.search);
if (params.has('budget') && /^\d{1,6}$/.test(params.get('budget'))) byId('budget').value=Math.min(100000,Number(params.get('budget')));
const initial=params.get('kind');
selectKind(initial==='image' || Object.hasOwn(kinds,initial) ? initial : 'text');
await mountLabSettings({key:'limits',defaults:DEFAULT_LIMITS,normalize:normalizeLimits,container:byId('lab-actions'),
  read:()=>{
    for(const id of Object.keys(ruleKeys())) if(!byId(id).reportValidity()) throw Error('Check the highlighted rule.');
    return {...limits};
  },
  write:value=>{limits=normalizeLimits(value);showRules();refresh();}
});
