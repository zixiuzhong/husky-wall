import {REFERENCE_WALL,referenceFrame,textCoverage,drawingCoverage} from './ink-coverage.js';
import {isWallImage} from './wall-upload-format.js';

// The frame is independent of the hit targets used to select and resize it.
export const MIN_ART_EDGE=.001;
export const MAX_DRAW_COORDINATE=25000;
export const minFrameEdge=kind=>kind==='text' ? .04 : MIN_ART_EDGE;

export const LIMIT_FIELDS = Object.freeze({
  pixelsPerInk: {value:120,min:1,max:10000},
  textEdge: {value:100,min:4,max:100},
  drawEdge: {value:100,min:4,max:100},
  pdfEdge: {value:100,min:4,max:100},
  textMax: {value:2000,min:1,max:2000},
  drawMax: {value:12000,min:1,max:12000},
  pdfMaxKiB: {value:24576,min:1,max:24576}
});
export const DEFAULT_LIMITS=Object.freeze(Object.fromEntries(Object.entries(LIMIT_FIELDS).map(([key,spec])=>[key,spec.value])));

// Historic character, path-length and file-size prices have different units.
// Preserve their safety caps and use the default base rate for older settings.
export function normalizeLimits(raw) {
  return Object.fromEntries(Object.entries(LIMIT_FIELDS).map(([key,{value,min,max}])=>[
    key,Number.isFinite(raw?.[key]) ? Math.max(min,Math.min(max,Math.round(raw[key]))) : value
  ]));
}
function pixelsPerInk(kind, mediaType, limits) {
  if (kind==='draw') return limits.pixelsPerInk*4;
  if (kind==='pdf' && isWallImage(mediaType)) return limits.pixelsPerInk*5;
  return limits.pixelsPerInk;
}
export function quotePost(post, limits=DEFAULT_LIMITS, drawingCache) {
  const {kind,board,w=0,h=0,content}=post;
  const frame=referenceFrame(post.boardAspect);
  const width=w*frame.width,height=h*frame.height,maxEdge=limits[kind+'Edge'];
  let pixels=0,fontSize=0,used=0,cap=0,error='';
  if (kind==='text') {
    used=[...(content.text || '')].length;cap=limits.textMax;
    if (used>cap) error='Text must fit within '+cap.toLocaleString('en-US')+' characters, including spaces.';
    else ({pixels,fontSize}=textCoverage(content,frame,width,height));
  } else if (kind==='draw') {
    used=(content.strokes || []).reduce((total,s)=>total+s.points.length,0);cap=limits.drawMax;
    if (used>cap) error='Use up to '+cap.toLocaleString('en-US')+' points in a drawing.';
    else {
      const coverage=drawingCoverage(post,frame,drawingCache);
      pixels=coverage.pixels ?? 0;
      error=coverage.error || '';
    }
  } else if (kind==='pdf') {
    used=content.bytes || 0;cap=limits.pdfMaxKiB*1024;
    if (used>cap) error='Files must be '+limits.pdfMaxKiB.toLocaleString('en-US')+' KiB or smaller.';
    if (used>0) pixels=width*height;
  }
  if (Math.max(w,h)*100>maxEdge+1e-7)
    error ||= 'Resize this '+({draw:'drawing',pdf:'upload',text:'text box'}[kind])+' to '+maxEdge+'% of the wall or less on each side.';
  const units=pixels>0 ? Math.max(1,Math.round(pixels)) : 0;
  const multiplier=board==='main' ? 2 : 1;
  const divisor=pixelsPerInk(kind,content.mediaType,limits);
  const cost=Math.ceil(units/divisor)*multiplier;
  return {cost,units,divisor,multiplier,used,cap,maxEdge,error,fontSize};
}
export function budgetCapacity(kind,board,ink,limits=DEFAULT_LIMITS,mediaType) {
  const affordableUnits=Math.floor(Math.max(0,ink)/(board==='main'?2:1))*pixelsPerInk(kind,mediaType,limits);
  const maximum=Math.min(REFERENCE_WALL.width*REFERENCE_WALL.height,affordableUnits);
  const frameEdge=Math.min(limits[kind+'Edge'],Math.sqrt(maximum/(REFERENCE_WALL.width*REFERENCE_WALL.height))*100);
  return {maximum,frameEdge};
}
