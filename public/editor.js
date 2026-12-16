import {artworkScale,fitArtworkToInk,trimWetStroke} from './editor-ink.js';
import {createToolMotion} from './tool-motion.js';
import {SPRAY,SPRAY_HAZE,noise,forEachSprayDab,sprayStamps,LEGACY_WALL_ASPECT} from './spray-geometry.js';
export {forEachSprayDab} from './spray-geometry.js';
import { WALL_TYPEFACES as FONTS } from './wall-typefaces.js';
import { DEFAULT_LIMITS, MAX_DRAW_COORDINATE, MIN_ART_EDGE, minFrameEdge, normalizeLimits, quotePost, budgetCapacity } from './ink-limits.js';
import {measureTextLayout,referenceFrame,textCoverage} from './ink-coverage.js';
import { getPublishedSettings } from './labs/settings.js';
import {paintOpacity,paintChisel,paintMop,paintRoller,paintTwinTip,createStrokeHitTest,restoreErasedStrokes} from './graffiti.js';
import {appendPaintPoint,BRUSH_DEFAULTS,BRUSH_RANGES,BASIC_TOOLS,BRUSH_TOOLS} from './brush-settings.js';
import {createBrushProfile} from './brush-profile.js';
import {openDrawingLibrary,reuseDrawing} from './drawing-library.js';
import {editorIcon} from './editor-icons.js';
import {paintFill,fillCanvasRegion} from './paint-fill.js';
import {openWallPdf, renderWallPdfPage} from './wall-pdf.js';
import {sniffUploadType, UPLOAD_ACCEPT, isWallImage, uploadSizeLabel} from './wall-upload-format.js';
import {readImagePreview, prepareWallUpload} from './wall-upload-preview.js';

const BLUE = '#2048A8';
const DEFAULT_TEXT_STROKE = '#17191B';
const PALETTE = [['#36812F', 'Green'], ['#17191B', 'Black'], ['#CE681A', 'Orange'], [BLUE, 'Blue'], ['#707878', 'Graphite']];

const BRUSH_NAMES=BRUSH_TOOLS;
const LIMITS = {text: DEFAULT_LIMITS.textMax, points: DEFAULT_LIMITS.drawMax};
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const radians = degrees => degrees * Math.PI / 180;
const normalizeAngle = degrees => Math.round(((degrees + 540) % 360) - 180);
const pct = value => (100 * value) + '%';

export function inkForPost(post, limits = DEFAULT_LIMITS) {
  return quotePost(post, limits).cost;
}

export function placeUpload(post, ratio, replacing, ink, limits) {
  const image=isWallImage(post.content.mediaType), keepFrame=image && replacing;
  const edge=Math.min(keepFrame ? 1 : .76,limits.pdfEdge/100);
  const h=clamp(post.w*post.boardAspect/ratio,MIN_ART_EDGE,keepFrame ? Math.min(post.h,edge) : edge);
  const w=clamp(h/post.boardAspect*ratio,MIN_ART_EDGE,keepFrame ? Math.min(post.w,edge) : edge);
  if (!image || replacing || quotePost({...post,w,h},limits).cost<=ink) return {w,h};
  const frame=referenceFrame(post.boardAspect);
  const area=budgetCapacity('pdf',post.board,ink,limits,post.content.mediaType).maximum/(frame.width*frame.height);
  const scale=clamp(Math.sqrt(area/(w*h)),Math.max(MIN_ART_EDGE/w,MIN_ART_EDGE/h),1);
  return {w:clamp(w*scale,MIN_ART_EDGE,w),h:clamp(h*scale,MIN_ART_EDGE,h)};
}

function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(text, cls, label) {
  const el = element('button', cls, text);
  el.type = 'button';
  if (label) { el.title = label; el.setAttribute('aria-label', label); }
  return el;
}

function sizeSlider(title, value, min, max, change, labelText = 'Size') {
  const label = element('label','wbe-size');
  const input = element('input','wbe-range');
  Object.assign(input,{type:'range', min, max, value});
  input.setAttribute('aria-label',title);
  const output = element('output','',String(value));
  input.oninput = () => { output.textContent = input.value; change(Number(input.value)); };
  label.append(element('span','',labelText),output,input);
  return label;
}

function choices(title, options, current, fill, change, compact = false) {
  const group = element('div','wbe-tiles');
  group.setAttribute('role','group'); group.setAttribute('aria-label',title);
  const tiles = new Map();
  const select = compact ? element('select','wbe-compact-choice') : null;
  function selectValue(value) {
    for (const [key,tile] of tiles) tile.setAttribute('aria-pressed',String(key === value));
    if (select) select.value = value;
    change(value);
  }
  for (const [key, name] of options) {
    const item = button('','wbe-tile',name);
    item.setAttribute('aria-pressed',String(key === current));
    fill(item,key);
    item.onclick = () => selectValue(key);
    tiles.set(key,item);
    group.append(item);
    if (select) {
      const option = element('option','',name);
      option.value = key;
      select.append(option);
    }
  }
  if (select) {
    select.value = current;
    select.setAttribute('aria-label',title);
    select.onchange = () => selectValue(select.value);
    group.append(select);
  }
  return group;
}

const BRUSH_SHAPES = {
  'paint-roller':'<rect x="4" y="5" width="19" height="8" rx="2"/><path d="M23 9h4v8H15v5m-2 0h4v7h-4z"/>',
  'twin-tip':'<path d="m4 24 16-17 3 3-16 17zM12 26l15-16 2 2-15 16z"/>',
  'splatter-cap':'<path d="M3 18h7v10H3zM4 18v-4h5v4"/><g fill="currentColor" stroke="none"><circle cx="14" cy="12" r="2"/><circle cx="21" cy="8" r="3"/><circle cx="26" cy="16" r="1.6"/><circle cx="26" cy="4" r="1.3"/><circle cx="17" cy="18" r=".9"/></g>',
  'dry-pastel':'<path d="m6 22 4 4L26 11l-5-5zM8 23l-3 5 6-2"/><path stroke-dasharray="1 2" d="m18 28 9-6"/>',
  marker:'<path d="m5 25 3-8L21 4l7 7-13 13-10 3zM9 17l6 6M20 8l4 4"/>',
  fill:'<path d="m5 18 11-11 10 10-12 11zM6 17h20M11 5l7 8M27 20q-5 6-1 7 4 0 1-7z"/>',
  chisel:'<path d="m7 25-2-4 13-15 5 4L10 26zM16 9l5 4M23 24l5-5" /><path stroke-width="3.5" stroke-linecap="butt" d="m17 28 7-5"/>',
  mop:'<path d="m5 22 2-10 6-4 6 4-3 10-4 4zM9 11l7 4M11 9l2-5 5 2-1 5M21 20q4-3 7-2m-5 1v5m3-6v3" />',
  'stroke-eraser':'<path d="M3 21c4-2 4-7 7-8m7-3c4-3 7 0 10 1" stroke-dasharray="2 3"/><path d="m9 22 9-10 6 5-9 10h-3zM14 17l6 5"/>',
  'skinny-cap':'<path d="M3 16h7v11H3zM4 16v-3h5v3M5 13v-2h4v2"/><g fill="currentColor" stroke="none"><circle cx="13" cy="10" r="1.1"/><circle cx="16" cy="9" r="1"/><circle cx="18" cy="11" r=".8"/><circle cx="20" cy="8" r="1.1"/><circle cx="23" cy="10" r=".8"/><circle cx="24" cy="7" r="1"/><circle cx="27" cy="9" r=".75"/><circle cx="28" cy="6" r=".8"/></g>',
  'fat-cap':'<path d="M3 16h7v11H3zM4 16v-3h5v3M5 13v-2h4v2"/><g fill="currentColor" stroke="none"><circle cx="13" cy="10" r="1.1"/><circle cx="16" cy="8" r="1"/><circle cx="17" cy="12" r="1"/><circle cx="20" cy="5" r="1.2"/><circle cx="21" cy="10" r=".9"/><circle cx="22" cy="15" r="1.25"/><circle cx="26" cy="3" r="1"/><circle cx="26" cy="8" r="1.15"/><circle cx="29" cy="12" r=".85"/><circle cx="27" cy="18" r="1.1"/></g>',
  eraser:'<path d="m5 18 12-13 10 8-12 13h-3zM10 13l10 8M14 26h14"/>'
};
function brushSample(item,key) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 32 32');
  svg.setAttribute('aria-hidden','true');
  svg.innerHTML = BRUSH_SHAPES[key];
  item.append(svg,element('span','wbe-brush-name',BRUSH_NAMES[key]));
}

function colorPicker(label, initial, change) {
  const group = element('div', 'wbe-colors');
  group.setAttribute('role','group'); group.setAttribute('aria-label',label);
  const buttons = new Map();
  const customLabel = element('label','wbe-custom-label');
  const custom = element('input', 'wbe-custom');
  Object.assign(custom, {type:'color', value:initial, title:'Custom '+label.toLowerCase()});
  custom.setAttribute('aria-label',custom.title);
  customLabel.append(element('span','','+'),custom);
  function showColor(value) {
    const selected = value.toUpperCase();
    for (const [color, item] of buttons) item.setAttribute('aria-pressed', String(selected === color));
    custom.value = value;
    customLabel.toggleAttribute('data-selected',!buttons.has(selected));
    customLabel.style.setProperty('--custom-color',buttons.has(selected) ? 'transparent' : value);
  }
  const update = value => {
    showColor(value);
    change(value);
  };
  for (const [color,name] of PALETTE) {
    const item = button('', 'wbe-swatch', name);
    item.style.setProperty('--swatch', color);
    item.onclick = () => update(color);
    buttons.set(color, item);
    group.append(item);
  }
  custom.oninput = () => update(custom.value);
  group.append(customLabel);
  showColor(initial);
  group.setColor=showColor;
  return group;
}

// Before aspect metadata, every post was drawn inside this fraction of the 441 × 289 layout.


// Fit the author's coordinate frame to this wall using one scale for both axes.
// The post center remains anchored in the full wall, including its extra portrait/landscape space.
export function artworkFrame(post, wallWidth, wallHeight) {
  const ratio = post.boardAspect ?? LEGACY_WALL_ASPECT;
  return {width:Math.min(wallWidth,wallHeight*ratio), height:Math.min(wallHeight,wallWidth/ratio)};
}

// Place hit targets in wall space and return their centers in the rotated draft.
export function draftGripPositions(post, boardWidth, boardHeight, diameter) {
  const frame = artworkFrame(post,boardWidth,boardHeight);
  const halfWidth = post.w*frame.width/2, halfHeight = post.h*frame.height/2;
  const a = radians(post.rotation), cos = Math.cos(a), sin = Math.sin(a);
  const centerX = post.x*boardWidth, centerY = post.y*boardHeight;
  const radius = diameter/2, edge = (Math.abs(cos)+Math.abs(sin))*radius;
  const sideGrips = post.kind==='text' || post.kind==='draw';
  const x = Math.max(halfWidth,sideGrips ? diameter : radius);
  const y = Math.max(halfHeight+radius,sideGrips ? diameter : radius);
  const anchors = [[-x,-y],[x,-y]];
  if (sideGrips) anchors.push([halfWidth+radius,0],[0,halfHeight+radius]);
  anchors.push([x,y]);

  const marginX=Math.min(edge,boardWidth/2), marginY=Math.min(edge,boardHeight/2);
  const wallDiagonal=Math.hypot(boardWidth,boardHeight)+1;
  const positions=[];
  for (const [ax,ay] of anchors) {
    const originX=clamp(centerX+ax*cos-ay*sin,marginX,boardWidth-marginX);
    const originY=clamp(centerY+ax*sin+ay*cos,marginY,boardHeight-marginY);
    let best, bestScore=Infinity;
    function consider(offsetX,offsetY) {
      const screenX=clamp(originX+offsetX,marginX,boardWidth-marginX);
      const screenY=clamp(originY+offsetY,marginY,boardHeight-marginY);
      const dx=screenX-centerX, dy=screenY-centerY;
      const x=dx*cos+dy*sin, y=dy*cos-dx*sin;
      const overlaps=positions.filter(([gx,gy])=>
        Math.abs(gx-x)<diameter-.01 && Math.abs(gy-y)<diameter-.01).length;
      const coversFace=Math.abs(x)<halfWidth+radius-.01 && Math.abs(y)<halfHeight+radius-.01;
      // Over the face is a last resort for drafts flush with several wall edges.
      const travel=Math.hypot(screenX-originX,screenY-originY);
      const score=(overlaps*2+Number(coversFace))*wallDiagonal+travel;
      if (score<bestScore) { bestScore=score; best=[x,y]; }
    }
    consider(0,0);
    if (bestScore>0) {
      // Search nearby only when the wall edge crowds a handle or the input area.
      // Half-diameter spacing also finds room between two rotated targets.
      for (let row=-6;row<=6;row++) {
        for (let col=-6;col<=6;col++) consider(col*edge,row*edge);
      }
    }
    positions.push(best);
  }
  return positions.map(([x,y])=>[halfWidth+x,halfHeight+y]);
}

function renderMark(node, face, post, board) {
  const frame = artworkFrame(post,board.clientWidth,board.clientHeight);
  Object.assign(node.style, {
    left:pct(post.x), top:pct(post.y), width:(post.w*frame.width)+'px', height:(post.h*frame.height)+'px',
    transform:'translate(-50%, -50%) rotate(' + post.rotation + 'deg)'
  });
  if (post.kind === 'text') {
    textStyle(face,post.content,frame.width);
    fitText(face,post.content,frame.width);
  } else if (post.kind === 'draw') {
    const laidPaint = node.classList.contains('wbe-draft') || post.content.strokes.some(stroke =>
      ['skinny-cap','fat-cap','chisel','mop','fill','dry-pastel'].includes(stroke.brush) || stroke.flow !== undefined);
    face.classList.toggle('wbe-paint',laidPaint);
    sizeCanvas(face,post,frame);
    paint(face,post);
  }
}

function keepOnBoard(post, board) {
  const wallWidth = board.clientWidth || 1, wallHeight = board.clientHeight || 1;
  const frame = artworkFrame(post,wallWidth,wallHeight);
  const w = post.w*frame.width, h = post.h*frame.height;
  const cos = Math.abs(Math.cos(radians(post.rotation)));
  const sin = Math.abs(Math.sin(radians(post.rotation)));
  const halfY = (h*cos+w*sin)/(2*wallHeight);
  // Keep the center reachable while letting artwork continue around the sides of the wall.
  post.x = clamp(post.x,0,1);
  post.y = clamp(post.y, Math.min(.5, halfY), Math.max(.5, 1 - halfY));
}

function textStyle(node, content, width) {
  if (node.tagName !== 'TEXTAREA') node.textContent = content.text;
  node.dataset.stroke = content.strokeEnabled === false ? 'none' : content.strokeColor ? 'custom' : 'auto';
  node.style.setProperty('--glyph-edge', content.strokeColor || '');
  Object.assign(node.style, {
    color:content.color, fontFamily:(FONTS[content.font] || FONTS.sans)[1],
    fontWeight:content.font === 'display' ? '800' : '500',
    textAlign:content.align || 'left',
    textShadow:!content.strokeColor && content.color?.toUpperCase() === '#FFF3D6' ? '0 0.03em 0.07em #4d4b46, 0 0 0.02em #413e33' : 'none',
    fontSize:(width * content.size) + 'px'
  });
}

// Native Canvas follows this scheme even in browsers without contrast-color().
// Determine the paper from the chosen ink, independently of the app theme.
function writingPaper(ink) {
  const [r,g,b] = ink.slice(1).match(/../g).map(channel=>{
    const value=parseInt(channel,16)/255;
    return value<=.04045 ? value/12.92 : ((value+.055)/1.055)**2.4;
  });
  return .2126*r+.7152*g+.0722*b < .179 ? 'light' : 'dark';
}

function fitText(box, content, width) {
  // Preserve line breaks and use the largest size that fits the chosen print area.
  const preferred = width * content.size;
  let low = .25;
  let high = preferred;
  box.style.fontSize = preferred + 'px';
  if (!box.clientHeight || box.scrollHeight <= box.clientHeight + 1) return;
  for (let i = 0; i < 10; i++) {
    const size = (low + high) / 2;
    box.style.fontSize = size + 'px';
    if (box.scrollHeight > box.clientHeight + 1) high = size;
    else low = size;
  }
  box.style.fontSize = low + 'px';
}

// A frame resize can reflow text, but should not silently scale its letters.
// The existing DOM renderer and reference-wall quote sometimes wrap differently
// (e.g. platform emoji). Keep the starting size for each measurement.
export function createTextResizeGuard(post, face, board) {
  if (post.kind!=='text' || !post.content.text || !board.clientWidth || !board.clientHeight) return bounds=>bounds;
  const {x,y,w,h}=post;
  const frame=artworkFrame(post,board.clientWidth,board.clientHeight);
  const reference=referenceFrame(post.boardAspect);
  const layout=measureTextLayout(post.content);
  const quoted=textCoverage(post.content,reference,w*reference.width,h*reference.height,layout);
  const fontPixels=parseFloat(face?.style.fontSize) || frame.width*post.content.size;
  const probe=face?.clientHeight && face.cloneNode ? face.cloneNode(false) : null;
  const widths=new Map();
  if (probe) {
    probe.removeAttribute('id');
    probe.setAttribute('aria-hidden','true');
    probe.tabIndex=-1;
    if (probe.tagName==='TEXTAREA') probe.value=post.content.text;
    else probe.textContent=post.content.text;
    Object.assign(probe.style,{position:'absolute',inset:'0 auto auto 0',visibility:'hidden',
      pointerEvents:'none',height:'1px',fontSize:fontPixels+'px'});
  }
  function fits(width,height) {
    const rw=width*reference.width,rh=height*reference.height;
    if (rw*rh<quoted.pixels-1e-8 || layout.heightAt(rw,quoted.fontSize)>rh+1e-8) return false;
    if (!probe || !face.parentElement) return true;
    // Keep the live textarea, its selection and IME composition undisturbed.
    const pixels=Math.round(width*frame.width*64)/64;
    let measured=widths.get(pixels);
    if (!measured) {
      probe.style.width=pixels+'px';
      if (!probe.parentElement) face.parentElement.append(probe);
      measured={height:probe.scrollHeight,tooWide:probe.scrollWidth>probe.clientWidth+1};
      widths.set(pixels,measured);
    }
    return !measured.tooWide && measured.height<=Math.round(height*frame.height)+1;
  }
  return bounds=>{
    if (bounds.w>=w && bounds.h>=h) return bounds;
    const dw=bounds.w-w,dh=bounds.h-h;
    const travel=Math.max(Math.abs(dw)*frame.width,Math.abs(dh)*frame.height);
    try {
      if (fits(bounds.w,bounds.h)) return bounds;
      // Interpolate the center as well as both edges to preserve the chosen
      // resize anchor even on rotated artwork. Stop at subpixel precision.
      let lo=0,hi=1;
      for (let i=0;i<12 && (hi-lo)*travel>.25;i++) {
        const t=(lo+hi)/2;
        if (fits(w+dw*t,h+dh*t)) lo=t;
        else hi=t;
      }
      return {x:x+(bounds.x-x)*lo,y:y+(bounds.y-y)*lo,w:w+dw*lo,h:h+dh*lo};
    } finally {
      if (probe?.parentElement) probe.remove();
    }
  };
}

// The frame is stored in board fractions. Older drawings used the whole post as their frame.
export function drawingUnits(post, width, height) {
  const space = post.content.space || post;
  return {width:width * space.w / post.w, height:height * space.h / post.h};
}

// Invert the same canvas scale and rotation used for painting; dx/dy start at the mark center.
export function strokePoint(post, dx, dy, boardWidth, boardHeight) {
  const a = radians(post.rotation);
  const frame = artworkFrame(post,boardWidth,boardHeight);
  const x = clamp(post.w/2 + (dx*Math.cos(a)+dy*Math.sin(a))/frame.width,0,post.w);
  const y = clamp(post.h/2 + (-dx*Math.sin(a)+dy*Math.cos(a))/frame.height,0,post.h);
  return [Math.round(x*1000/post.content.space.w),Math.round(y*1000/post.content.space.h)];
}

export function resizeCanvasBounds(start, width, height, boardWidth, boardHeight) {
  const angle = radians(start.rotation), cos = Math.cos(angle), sin = Math.sin(angle);
  const frame = artworkFrame(start,boardWidth,boardHeight);
  const wx = cos*frame.width/boardWidth, wy = sin*frame.width/boardHeight;
  const hx = -sin*frame.height/boardWidth, hy = cos*frame.height/boardHeight;
  const edge=minFrameEdge(start.kind),space=start.space || start.content?.space;
  // A frame can grow beyond its original paint. Keep every new point within
  // the coordinate range the stored stroke format can represent.
  const maxW=space ? Math.min(1,space.w*MAX_DRAW_COORDINATE/1000) : 1;
  const maxH=space ? Math.min(1,space.h*MAX_DRAW_COORDINATE/1000) : 1;
  const dw=clamp(width,edge,maxW)-start.w,dh=clamp(height,edge,maxH)-start.h;
  const y0 = start.y - (wy*start.w + hy*start.h)/2;
  let t = 1;
  // The center stays reachable horizontally. Top and bottom remain hard edges.
  function stayInside(position, delta) {
    if (delta > 0) t = Math.min(t,(1-position)/delta);
    if (delta < 0) t = Math.min(t,-position/delta);
  }
  stayInside(start.x,(wx*dw+hx*dh)/2);
  for (const [a,b] of [[1,0],[0,1],[1,1]]) {
    stayInside(y0 + a*wy*start.w + b*hy*start.h, a*wy*dw + b*hy*dh);
  }
  t = clamp(t,0,1);
  return {
    x:start.x + t*(wx*dw+hx*dh)/2, y:start.y + t*(wy*dw+hy*dh)/2,
    w:clamp(start.w+t*dw,edge,maxW), h:clamp(start.h+t*dh,edge,maxH)
  };
}

export function limitTextChange(previous, next) {
  const after = Array.from(next);
  if (after.length <= LIMITS.text) return next;
  const before = Array.from(previous);
  let prefix = 0, suffix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) prefix++;
  while (suffix < before.length-prefix && before.at(-1-suffix) === after.at(-1-suffix)) suffix++;
  return after.slice(0,LIMITS.text-suffix).concat(suffix ? after.slice(-suffix) : []).join('');
}

const sprayTiles = new Map();
function sprayTexture(brush,color) {
  const key = brush+color;
  if (sprayTiles.has(key)) return sprayTiles.get(key);
  const size = 80, atlas = element('canvas');
  atlas.width = size*4; atlas.height = size*4;
  const context = atlas.getContext('2d');
  context.fillStyle = color;
  for (const [tile,stamp] of sprayStamps(brush).entries()) {
    const dx=tile%4*size,dy=Math.floor(tile/4)*size;
    if (stamp.haze) {
      const plume=context.createRadialGradient(dx+40,dy+40,0,dx+40,dy+40,39);
      for (const [stop,alpha] of SPRAY_HAZE[brush]) plume.addColorStop(stop,color+alpha.toString(16).padStart(2,'0'));
      context.globalAlpha=1;context.fillStyle=plume;context.fillRect(dx,dy,size,size);
    }
    context.fillStyle=color;
    for (const grain of stamp.grains) {
      context.globalAlpha=grain.alpha;
      if (grain.width) context.fillRect(dx+grain.x,dy+grain.y,grain.width,grain.height);
      else {
        context.beginPath();context.arc(dx+grain.x,dy+grain.y,grain.r,0,2*Math.PI);context.fill();
      }
    }
  }
  if (sprayTiles.size >= 24) sprayTiles.delete(sprayTiles.keys().next().value);
  sprayTiles.set(key,atlas);
  return atlas;
}

function nibSize(width,w,h) {
  return Math.max(.65,width*Math.min(w,h)/400);
}

function paintStroke(ctx,post,stroke,w,h) {
  const {points, brush, width, color} = stroke;
  if (!points.length) return;
  if (brush==='fill') { paintFill(ctx,stroke,w,h); return; }
  const flow=(stroke.flow ?? 100)/100;
  if (Object.hasOwn(SPRAY,brush)) {
    const atlas = sprayTexture(brush,color), tileSize = atlas.width/4;
    ctx.save(); ctx.globalAlpha=flow;
    forEachSprayDab(post,stroke,(x,y,radius,tile) => {
      const r = radius*Math.min(w,h)/1000;
      ctx.drawImage(atlas,tile%4*tileSize,Math.floor(tile/4)*tileSize,tileSize,tileSize,
        x*w/1000-r,y*h/1000-r,2*r,2*r);
    });
    ctx.restore();
    return;
  }
  const size = nibSize(width,w,h) * (brush === 'eraser' ? 1.35 : 1);
  ctx.save();
  ctx.globalCompositeOperation = brush === 'eraser' ? 'destination-out' : 'source-over';
  ctx.globalAlpha = paintOpacity(brush,stroke.flow);
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = brush === 'marker' ? 'square' : 'round';
  ctx.lineWidth = size;
  if (brush === 'chalk') ctx.setLineDash([Math.max(1,size*.3), Math.max(1,size*.6)]);
  if (brush==='paint-roller' || brush==='twin-tip') {
    if(brush==='paint-roller') paintRoller(ctx,points,w,h,size);
    else paintTwinTip(ctx,points,w,h,size);
    ctx.restore();return;
  }
  if (brush==='chisel' || brush==='mop') {
    if (brush==='chisel') paintChisel(ctx,points,w,h,size);
    else paintMop(ctx,points,w,h,size,noise(stroke.seed ?? points[0][0]));
    ctx.restore();
    return;
  }
  ctx.beginPath();
  const x = points[0][0] * w / 1000, y = points[0][1] * h / 1000;
  if (points.length === 1) {
    ctx.arc(x, y, size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(x,y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0] * w / 1000, points[i][1] * h / 1000);
    ctx.stroke();
  }
  ctx.restore();
}

// Rendering is synchronous. Reuse one working surface across wall marks;
// the bucket samples the returned pigment layer immediately after painting.
let pigmentCanvas=null;

export function paint(canvas,post) {
  const ctx = canvas.getContext('2d');
  const {width:w,height:h} = drawingUnits(post,canvas.width,canvas.height);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const strokes=post.content.strokes;
  if(!strokes.some(stroke=>stroke.underpaint)) {
    for(const stroke of strokes) paintStroke(ctx,post,stroke,w,h);
    return null;
  }
  // Bucket paint sits below the penwork and above older bucket paint. Each
  // eraser cuts both layers at its original place in the history.
  const ink=pigmentCanvas ??= document.createElement('canvas');
  if(ink.width!==canvas.width || ink.height!==canvas.height) {ink.width=canvas.width;ink.height=canvas.height;}
  const foreground=ink.getContext('2d');
  foreground.clearRect(0,0,ink.width,ink.height);
  for(const stroke of strokes) {
    if(stroke.underpaint || stroke.brush==='eraser') paintStroke(ctx,post,stroke,w,h);
    if(!stroke.underpaint) paintStroke(foreground,post,stroke,w,h);
  }
  ctx.drawImage(ink,0,0);
  return ink;
}

// A long session may have thousands of dry dabs. During a pointer gesture,
// composite the wet stroke over a snapshot rather than replaying all of them.
export function startWetStroke(canvas,post,stroke) {
  const base=document.createElement('canvas');
  base.width=canvas.width; base.height=canvas.height;
  const dry=post.content.strokes.at(-1)===stroke ? post.content.strokes.slice(0,-1) : post.content.strokes;
  paint(base,{...post,content:{...post.content,strokes:dry}});
  return () => {
    if (base.width!==canvas.width || base.height!==canvas.height) { paint(canvas,post); return; }
    const ctx=canvas.getContext('2d');
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(base,0,0);
    const units=drawingUnits(post,canvas.width,canvas.height);
    paintStroke(ctx,post,stroke,units.width,units.height);
  };
}

export function strokeHitTest(canvas,post) {
  const units=drawingUnits(post,canvas.width,canvas.height);
  const {width:w,height:h}=units;
  return createStrokeHitTest(canvas,post,units,paintStroke,stroke => {
    const preset=SPRAY[stroke.brush];
    if (stroke.brush==='fill') return 2+stroke.rowHeight*h/1000;
    if (preset) return 2+(preset.minimum+preset.radius*stroke.width)*((stroke.spread ?? 100)/100)*Math.min(w,h)/1000;
    return 2+nibSize(stroke.width,w,h)*(stroke.brush==='mop' ? 6 : 1.5);
  });
}

function sizeCanvas(canvas, post, frame) {
  const cssWidth = post.w*frame.width, cssHeight = post.h*frame.height;
  const factor = Math.min(window.devicePixelRatio || 1, 2, 1800 / Math.max(1,cssWidth,cssHeight));
  const width = Math.max(1,Math.round(cssWidth * factor)), height = Math.max(1,Math.round(cssHeight * factor));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

async function firstPage(source) {
  const loading = await openWallPdf(source);
  try { return await renderWallPdfPage(await loading.promise,1,800); }
  finally { await loading.destroy(); }
}

function validUploadUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value, location.origin);
    if (url.origin === location.origin && url.pathname.startsWith('/api/files/')) return url.href;
  } catch {}
  return null;
}

export async function inspectUpload(files, maxKiB=DEFAULT_LIMITS.pdfMaxKiB) {
  if (!files || files.length !== 1) throw new Error('Choose one file at a time.');
  const chosen = files[0];
  if (!chosen.size || chosen.size > maxKiB*1024)
    throw new Error('Choose a file of '+uploadSizeLabel(maxKiB)+' or smaller.');
  const mediaType=sniffUploadType(new Uint8Array(await chosen.slice(0,16).arrayBuffer()));
  if (!mediaType) throw new Error('Choose a WebP, PNG, JPEG or PDF file.');
  return {file:chosen,mediaType};
}

// A visitor may reload the tab while retrieving their email code.
const PDF_HANDOFF_KEY = 'neu-wall.pdf-handoff';
function pdfHandoff(action) {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('neu-wall-pdf-drops',1);
    open.onupgradeneeded = () => open.result.createObjectStore('files').createIndex('expiry','expires');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('files','readwrite'), files = tx.objectStore('files');
      const stale = files.index('expiry').openKeyCursor(IDBKeyRange.upperBound(Date.now()));
      stale.onsuccess = () => {
        const cursor = stale.result;
        if (cursor) { files.delete(cursor.primaryKey); cursor.continue(); }
      };
      const request = action(files);
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

function uploadFace(name, link, mediaType) {
  const image=isWallImage(mediaType);
  const node = element(link ? 'a' : 'div', image ? 'wbe-pdf-face wbe-image-face' : 'wbe-pdf-face');
  const label=name || (image ? 'Image' : 'PDF');
  const text = element('span','wbe-pdf-fallback',label);
  node.append(text);
  if (link) {
    node.href = link;
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
    node.title = 'Open ' + label;
    node.setAttribute('aria-label', node.title);
  }
  return node;
}

function defaultDraft(kind, board, boardAspect) {
  return {
    requestId:crypto.randomUUID(), board, boardAspect, kind, x:.5, y:.43,
    w:kind === 'pdf' ? .24 : .40, h:kind === 'draw' ? .44 : .24, rotation:0,
    content:kind === 'text' ? {text:'',font:'sans',color:BLUE,strokeColor:DEFAULT_TEXT_STROKE,size:.04} :
      kind === 'draw' ? {strokes:[],space:{w:.4,h:.44}} : {name:'',bytes:0}
  };
}

// Convert a pointer in board pixels back into the artwork's rotated frame.
export function artworkHitPoint(post, dx, dy, wallWidth, wallHeight) {
  const frame = artworkFrame(post,wallWidth,wallHeight), a = radians(post.rotation);
  const width = post.w*frame.width, height = post.h*frame.height;
  const x = (dx*Math.cos(a)+dy*Math.sin(a))/width+.5;
  const y = (-dx*Math.sin(a)+dy*Math.cos(a))/height+.5;
  return x>=0 && x<=1 && y>=0 && y<=1 ? {x,y,width,height} : null;
}

function hitsText(node,x,y) {
  const text = node.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE) return false;
  const range = document.createRange();
  const containsPoint = () => Array.from(range.getClientRects()).some(r => x>=r.left-1 && x<=r.right+1 && y>=r.top-1 && y<=r.bottom+1);
  for (const word of text.data.matchAll(/\S+/gu)) {
    range.setStart(text,word.index); range.setEnd(text,word.index+word[0].length);
    if (!containsPoint()) continue;
    let offset = word.index;
    for (const letter of word[0]) {
      range.setStart(text,offset); offset += letter.length; range.setEnd(text,offset);
      if (containsPoint()) return true;
    }
  }
  return false;
}

function hitsDrawing(face,point) {
  const cx = point.x*face.width, cy = point.y*face.height;
  const reach = Math.max(1,Math.ceil(2*face.width/point.width));
  const x = clamp(Math.floor(cx)-reach,0,face.width-1), y = clamp(Math.floor(cy)-reach,0,face.height-1);
  const width = Math.min(face.width-x,2*reach+1), height = Math.min(face.height-y,2*reach+1);
  const pixels = face.getContext('2d').getImageData(x,y,width,height).data;
  for (let alpha=3; alpha<pixels.length; alpha+=4) if (pixels[alpha]>8) return true;
  return false;
}

// The main board and the admin replay use the same painter and stacking order.
export function createPublishedLayer({board, permanent, onOpenPost, canOpenPost, readOnly = false}) {
  const visiblePosts = new Map();
  let saved = [], thumbJobs = 0, thumbQueue = [];

  function queueThumb(item) {
    if (item.thumbnail !== 'pending') return;
    item.thumbnail = 'queued';
    thumbQueue.push(item);
    nextThumb();
  }

  async function nextThumb() {
    if (thumbJobs >= 2 || !thumbQueue.length) return;
    const item = thumbQueue.shift();
    if (!item.node.isConnected) { nextThumb(); return; }
    thumbJobs++;
    try {
      let preview;
      if (item.post.content.hasPreview || isWallImage(item.post.content.mediaType)) {
        preview=element('img');
        preview.decoding='async';
        preview.alt=item.post.content.name || 'Uploaded image';
        preview.draggable=false;
        preview.src=item.post.content.hasPreview ? item.url+'/preview' : item.url;
        await preview.decode();
      } else {
        ({canvas:preview}=await firstPage(item.url));
      }
      if (item.node.isConnected) item.face.replaceChildren(preview);
    } catch {
      // The file name and link remain available when a preview cannot be decoded.
    } finally { thumbJobs--; nextThumb(); }
  }

  const thumbnailObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbnailObserver.unobserve(entry.target);
      const item = visiblePosts.get(entry.target.dataset.postId);
      if (item) queueThumb(item);
    }
  }) : null;

  function labelPost(item,post) {
    item.post=post;
    const byline=post.authorName ? ' by '+post.authorName : '';
    item.node.title=post.authorName ? 'By '+post.authorName : '';
    const label=onOpenPost
      ? 'Open comments on '+(post.kind==='text' ? post.content.text.slice(0,70) : post.kind==='pdf' ? post.content.name : 'drawing')
      : post.kind==='draw' ? 'Drawing' : post.kind;
    item.node.setAttribute('aria-label',label+byline);
  }

  function addPost(post) {
    if (!post || !post.content || !['text','draw','pdf'].includes(post.kind)) return;
    const id = String(post.id);
    const existing=visiblePosts.get(id);
    if (existing) {
      if (existing.post!==post) labelPost(existing,post);
      return;
    }
    const node = element('article','wbe-post');
    node.dataset.postId = id;
    const item={node,post};
    labelPost(item,post);
    if (post.kind === 'text') {
      item.face = element('div','wbe-text-face');
    } else if (post.kind === 'draw') {
      item.face = element('canvas','wbe-draw-face');
    } else {
      item.url = validUploadUrl(post.content.url);
      item.face = uploadFace(post.content.name,onOpenPost || readOnly ? null : item.url,post.content.mediaType);
      item.thumbnail = 'pending';
    }
    node.append(item.face);
    if (onOpenPost) {
      node.tabIndex = 0;
      node.setAttribute('role','button'); node.setAttribute('aria-haspopup','dialog');
      node.addEventListener('keydown',event => {
        if (!['Enter',' '].includes(event.key) || event.repeat || !canOpenPost()) return;
        event.preventDefault(); onOpenPost(item.post,node);
      });
      // Assistive technology can activate a role=button with a zero-detail click.
      node.addEventListener('click',event => {
        if (event.detail || !canOpenPost()) return;
        event.preventDefault(); onOpenPost(item.post,node);
      });
    }
    permanent.append(node);
    visiblePosts.set(id,item);
    renderMark(node,item.face,post,board);
    if (item.url) {
      if (thumbnailObserver) thumbnailObserver.observe(node);
      else queueThumb(item);
    }
  }

  function setPosts(posts) {
    saved = Array.isArray(posts) ? posts : [];
    const next = new Set(saved.map(post => String(post.id)));
    thumbQueue = thumbQueue.filter(item => next.has(String(item.post.id)));
    for (const [id,item] of visiblePosts) {
      if (next.has(id)) continue;
      thumbnailObserver?.unobserve(item.node);
      item.node.remove();
      visiblePosts.delete(id);
    }
    for (const post of saved) addPost(post);
    // Use server order even when a refresh races a newly confirmed post.
    for (const [index,post] of saved.entries()) {
      const item = visiblePosts.get(String(post.id));
      if (item) item.node.style.zIndex = index;
    }
  }

  function redraw(textOnly = false) {
    for (const {post,face,node} of visiblePosts.values()) {
      if (!textOnly || post.kind === 'text') renderMark(node,face,post,board);
    }
  }

  function dispose() {
    thumbnailObserver?.disconnect();
    visiblePosts.clear();
    saved = [];
    thumbQueue = [];
    permanent.replaceChildren();
  }

  return {setPosts, redraw, dispose, visiblePosts, get posts() {return saved;}};
}

export function createWallEditor({board, panel, getBoardId, getInk, submit, onCost = () => {},
  onMode = () => {}, notify = () => {}, onOpenPost = null, guardDrop = action => action()}) {
  let draft = null, file = null, uploadPreview = null, previewToken = 0;
  let brush = 'skinny-cap', brushColor = BLUE, brushWidth = 6, undo = [], redo = [], busy = false;
  let brushSettings=BRUSH_DEFAULTS, syncBrushControls=null, preferenceStatus='';
  let editorMember=null, dismissDrawings=null;
  const brushProfile=createBrushProfile({
    apply(value) {
      brush=value.brush;brushWidth=value.width;brushColor=value.color;brushSettings=value;
      syncBrushControls?.();
    },
    status(text) {
      preferenceStatus=text;
      const notice=panel.querySelector('.wbe-brush-save');
      if(notice) notice.textContent=text;
    }
  });
  let stopGesture = null, composing = false, paintWetStroke = null;
  let artSmaller = null, artLarger = null, fitButton = null, frameFields = null;
  let settleWetStroke = null;
  let inkCost = 0, frame = 0, fileBusy = false, limitError = '';
  let inkLimits = DEFAULT_LIMITS, limitsReadAt=0, limitsRequest=0, limitsReady;
  let holder = null, face = null, publishButton = null, hint = null;
  let awaitingPlacement = false, placementHint = null;
  let keyboardSpot = {x:.5,y:.5};
  let grips = [], gripDiameter = 0;
  let activeTrigger = null, undoButton = null, redoButton = null, costLabel = null;
  const fullEditor = document.documentElement.dataset.editorUi === 'full';
  let pointCount = 0;
  let revision = 0, hasPaint = false, typeSizeControl = null, newTextMinimum = 0;
  let dropReading = 0, validatingDrop = 0, pendingLoginDrop = null;
  let restoreDrop = new URL(location.href).searchParams.get('wallAccount') === 'pdf';
  const root = element('div', 'wbe-layer');
  const permanent = element('div', 'wbe-permanent');
  const active = element('div', 'wbe-active');
  const placement = button('','wbe-placement');
  function isAwaitingPlacement() { return Boolean(draft && awaitingPlacement); }
  const selectionHost = board.parentElement?.matches('.wall-plane, .wall-side') ? board.parentElement : null;
  root.append(permanent);
  board.append(root);
  if (selectionHost) {
    active.classList.add('wbe-wall-overlay');
    selectionHost.append(active);
  } else root.append(active);
  const toolMotion = createToolMotion(panel);
  panel.classList.add('wbe-panel');
  panel.hidden = true;
  const drafts = new Map();
  const listeners = new AbortController();
  const events = {signal:listeners.signal};
  const canOpenPost = () => onOpenPost && !draft && !document.body.classList.contains('map-open') && !document.querySelector('dialog[open]');
  const published = createPublishedLayer({board,permanent,onOpenPost,canOpenPost});
  function syncPostFocus() { permanent.inert = Boolean(draft || document.body.classList.contains('map-open')); }
  const mapState = new MutationObserver(syncPostFocus);
  mapState.observe(document.body,{attributes:true,attributeFilter:['class']});
  function openPostAt(event) {
    if (event.defaultPrevented || !canOpenPost()) return;
    const r = screenGeometry();
    const {posts:saved,visiblePosts} = published;
    for (let i = saved.length-1; i>=0; i--) {
      const post = saved[i], item = visiblePosts.get(String(post.id));
      if (!item) continue;
      const point = artworkHitPoint(post,event.clientX-r.left-post.x*r.width,event.clientY-r.top-post.y*r.height,r.width,r.height);
      if (!point || (post.kind==='text' && !hitsText(item.face,event.clientX,event.clientY)) ||
          (post.kind==='draw' && !hitsDrawing(item.face,point))) continue;
      item.node.focus({preventScroll:true});
      onOpenPost(post,item.node); break;
    }
  }
  if (onOpenPost) {
    board.addEventListener('click',openPostAt,events);
    for (const label of selectionHost?.querySelectorAll('.wall-sign h1,#board-building') || []) {
      let press=null;
      label.addEventListener('pointerdown',e=>{press={x:e.clientX,y:e.clientY};},events);
      label.addEventListener('click',e=>{
        const selected=window.getSelection();
        const moved=press && Math.hypot(press.x-e.clientX,press.y-e.clientY)>4;
        press=null;
        if (e.detail===1 && !moved && (!selected || selected.isCollapsed)) openPostAt(e);
      },events);
    }
  }

  function message(value) {
    if (hint) { hint.textContent = value; hint.hidden = !value; }
  }

  function forgetHandoff(id) {
    try { if (sessionStorage.getItem(PDF_HANDOFF_KEY) === id) sessionStorage.removeItem(PDF_HANDOFF_KEY); } catch {}
    void pdfHandoff(files=>files.delete(id)).catch(()=>{});
    if (pendingLoginDrop === id) pendingLoginDrop = null;
  }

  function alignSelection() {
    if (!selectionHost) return;
    Object.assign(active.style,{
      left:(board.offsetLeft+board.clientLeft)+'px', top:(board.offsetTop+board.clientTop)+'px',
      width:board.clientWidth+'px', height:board.clientHeight+'px'
    });
  }

  function field(title, control) {
    if (!fullEditor) return control;
    const group = element('div','wbe-field');
    group.append(element('span','wbe-field-label',title),control);
    return group;
  }

  const drawingQuoteCache={};
  function currentQuote() { return draft ? quotePost(draft,inkLimits,drawingQuoteCache) : null; }
  function refresh(quote=currentQuote()) {
    inkCost = quote && (draft.kind !== 'draw' || hasPaint) ? quote.cost : 0;
    limitError = quote?.error || '';
    onCost(inkCost);
    const over = inkCost > Number(getInk());
    if (publishButton) {
      publishButton.disabled = awaitingPlacement || busy || composing || Boolean(stopGesture) || !inkCost || fileBusy || Boolean(validatingDrop) || over || Boolean(limitError);
      publishButton.textContent = busy ? (fullEditor ? 'Posting…' : '…') : 'Post';
      if (costLabel) {
        costLabel.textContent = limitError || (over ? inkCost + ' Ink needed · ' + getInk() + ' available' : inkCost + ' Ink');
        costLabel.classList.toggle('over',over || Boolean(limitError));
      }
      publishButton.setAttribute('aria-label',busy ? 'Posting' : 'Confirm post, ' + inkCost + ' Ink');
      publishButton.title = limitError || (over ? 'This draft needs more Ink than your tank holds.' : 'Publish to this wall');
      if (!costLabel && limitError && hint) message(limitError);
    }
    if (fitButton) {
      fitButton.hidden=!over;
      fitButton.disabled=busy || fileBusy || Boolean(stopGesture);
      const label='Fit to '+getInk()+' Ink';
      if (over && fitButton.textContent!==label) fitButton.textContent=label;
    }
    if (frameFields) for (const input of Object.values(frameFields)) input.disabled=!holder || busy || Boolean(stopGesture);
    if (undoButton) undoButton.disabled = busy || Boolean(stopGesture) || !undo.length;
    if (redoButton) redoButton.disabled = busy || Boolean(stopGesture) || !redo.length;
    if (artSmaller && artLarger) {
      const empty = draft.kind === 'draw' ? !hasPaint : draft.kind === 'pdf' && !file;
      const unavailable = busy || empty || fileBusy || Boolean(stopGesture);
      artSmaller.disabled = unavailable || artworkScale(draft,1/1.2) >= 1;
      artLarger.disabled = unavailable || artworkScale(draft,1.2) <= 1;
    }
  }

  function changed(quote) {
    if (!draft) return;
    draft.requestId = crypto.randomUUID();
    holder?.classList.remove('wbe-ink-limit');
    message('');
    refresh(quote);
  }

  function updateDraftFace() {
    if (!draft || !holder || !face) return;
    // The phone keyboard or inspector can resize the wall just after opening.
    // Only an untouched new text box tracks that space for its starting size.
    if (newTextMinimum) {
      if (draft.content.text) newTextMinimum=0;
      else {
        const frame=artworkFrame(draft,board.clientWidth,board.clientHeight);
        if (frame.width) {
          draft.content.size=clamp(Math.max(.04,newTextMinimum/frame.width),.005,.3);
          typeSizeControl.querySelector('input').value=String(Math.round(draft.content.size*1000));
        }
      }
    }
    renderMark(holder,face,draft,board);
    syncFrameFields();
    if (draft.kind==='draw') updateEraserCursor();
    if (grips.length) {
      gripDiameter ||= grips[0].offsetWidth;
      const positions=draftGripPositions(draft,board.clientWidth,board.clientHeight,gripDiameter);
      grips.forEach((grip,i)=>{
        grip.style.left=positions[i][0]+'px';
        grip.style.top=positions[i][1]+'px';
      });
    }
    if (!fullEditor) return;
    if (typeSizeControl) {
      const pixels = Number.parseFloat(face.style.fontSize);
      const value = Number(pixels.toFixed(1))+' px';
      const readout=typeSizeControl.querySelector('output');
      if (readout.textContent!==value) readout.textContent=value;
      typeSizeControl.querySelector('input').setAttribute('aria-valuetext',value+' on this wall');
    }
  }

  function checkPaint(checkCrop = false) {
    if (draft?.kind !== 'draw' || !face) return;
    const strokes = draft.content.strokes;
    hasPaint = Boolean(strokes.length);
    if (strokes.length && (checkCrop || strokes.at(-1)?.brush === 'eraser')) {
      paint(face,draft);
      const pixels = face.getContext('2d').getImageData(0,0,face.width,face.height).data;
      hasPaint = false;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] > 8) { hasPaint = true; break; }
      }
    }
    holder.classList.toggle('wbe-empty', !hasPaint);
  }

  function scheduleDrawing() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame=0;
      const quote=settleWetStroke?.();
      if (paintWetStroke) paintWetStroke(); else updateDraftFace();
      refresh(quote);
    });
  }

  function screenGeometry() {
    const rect = board.getBoundingClientRect();
    // The board may have its own border and the shell can zoom it as a whole.
    const scaleX = rect.width / (board.offsetWidth || rect.width);
    const scaleY = rect.height / (board.offsetHeight || rect.height);
    return {
      left:rect.left + board.clientLeft * scaleX, top:rect.top + board.clientTop * scaleY,
      width:board.clientWidth * scaleX, height:board.clientHeight * scaleY
    };
  }

  function pointOnDraft(event) {
    const r = screenGeometry();
    const cx = r.left + draft.x * r.width, cy = r.top + draft.y * r.height;
    const dx = event.clientX - cx, dy = event.clientY - cy;
    return strokePoint(draft,dx,dy,r.width,r.height);
  }

  function trackPointer(control, initial, move, finish) {
    const id = initial.pointerId;
    function moved(event) { if (event.pointerId === id) move(event); }
    function up(event) {
      if (event.pointerId !== id) return;
      move(event); stop();
    }
    function cancel(event) { if (event.pointerId === id) stop(); }
    function stop() {
      if (stopGesture !== stop) return;
      stopGesture = null;
      window.removeEventListener('pointermove',moved,true);
      window.removeEventListener('pointerup',up,true);
      window.removeEventListener('pointercancel',cancel,true);
      window.removeEventListener('blur',stop);
      control.removeEventListener('lostpointercapture',cancel);
      if (control.hasPointerCapture?.(id)) control.releasePointerCapture(id);
      finish();
    }
    stopGesture = stop;
    window.addEventListener('pointermove',moved,true);
    window.addEventListener('pointerup',up,true);
    window.addEventListener('pointercancel',cancel,true);
    window.addEventListener('blur',stop);
    control.addEventListener('lostpointercapture',cancel);
    // Mouse input may already have lost capture when an iframe loses focus.
    try { control.setPointerCapture?.(id); } catch {}
  }

  function updateEraserCursor() {
    if (!face || draft?.kind!=='draw') return;
    if (brush!=='eraser' && brush!=='stroke-eraser') {
      if (face.style.cursor) { face.style.cursor=''; delete face.dataset.cursorRadius; }
      return;
    }
    const rect=screenGeometry(), frame=artworkFrame(draft,rect.width,rect.height);
    const {w,h}=draft.content.space;
    const radius=Math.max(2,Math.min(60,Math.round(nibSize(brushWidth,w*frame.width,h*frame.height)*.675)));
    if (face.dataset.cursorRadius===String(radius)) return;
    face.dataset.cursorRadius=String(radius);
    const center=radius+2, size=center*2;
    const ring='<circle cx="'+center+'" cy="'+center+'" r="'+radius+'" fill="none"';
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'">'+
      ring+' stroke="white" stroke-width="2.5"/>'+ring+' stroke="black" stroke-width="1"/></svg>';
    face.style.cursor='url("data:image/svg+xml,'+encodeURIComponent(svg)+'") '+center+' '+center+', crosshair';
  }

  function eraseWholeStrokes(canvas,event) {
    const original=draft.content.strokes.slice(), removed=new Set();
    const hitTest=strokeHitTest(canvas,draft);
    const {width:w,height:h}=drawingUnits(draft,canvas.width,canvas.height);
    const diameter=nibSize(brushWidth,w,h)*1.35;
    let previous=pointOnDraft(event);
    function sweep(point) {
      const hits=hitTest(previous,point,diameter);
      previous=point;
      if (!hits.length) return;
      for (const stroke of hits) removed.add(stroke);
      draft.content.strokes=draft.content.strokes.filter(stroke => !removed.has(stroke));
      scheduleDrawing();
    }
    sweep(previous);
    trackPointer(canvas,event,move => {
      for (const sample of [...(move.getCoalescedEvents?.() || []),move]) {
        const point=pointOnDraft(sample);
        if (point[0]!==previous[0] || point[1]!==previous[1]) sweep(point);
      }
    },() => {
      if (removed.size) {
        // A mask before the first remaining mark can no longer affect any paint.
        while (draft.content.strokes[0]?.brush==='eraser') removed.add(draft.content.strokes.shift());
        const entries=[];
        original.forEach((stroke,index) => {
          if (removed.has(stroke)) { entries.push({index,stroke}); pointCount-=stroke.points.length; }
        });
        undo.push({type:'remove',entries}); redo=[];
        updateDraftFace(); checkPaint(true); changed();
      } else refresh();
    });
    refresh();
  }

  function setSelection(state) {
    if (!holder) return;
    holder.dataset.selection=state;
    if (draft?.kind==='text' && face) face.readOnly=state!=='editing';
  }

  function selectFromWall(event) {
    if (event.defaultPrevented || event.target===placement || event.button!==0 || !holder || stopGesture || busy || holder.contains(event.target)) return;
    setSelection('idle');
    if (face===document.activeElement) face.blur?.();
  }
  (selectionHost || board).addEventListener('pointerdown',selectFromWall,events);

  function selectOnFirstPress(event) {
    if (holder?.dataset.selection!=='idle') return false;
    if (event.isPrimary===false || event.button!==0) return true;
    event.preventDefault();event.stopPropagation();
    setSelection('selected');holder.focus({preventScroll:true});
    return true;
  }

  function wireDraw(canvas) {
    canvas.onpointerdown = event => {
      if (!selectOnFirstPress(event)) beginDraw(canvas,event);
    };
  }

  function beginDraw(canvas,event) {
    if (busy || event.button !== 0 || event.isPrimary === false || stopGesture) return;
    if ((brush==='eraser' || brush==='stroke-eraser') && !hasPaint) return;
    event.preventDefault(); event.stopPropagation();
    if (brush==='stroke-eraser') { eraseWholeStrokes(canvas,event); return; }
    const pointLimit=Math.min(LIMITS.points,inkLimits.drawMax);
    const pointWarning='Drawing point limit reached. Undo or remove a stroke to continue.';
    const budgetWarning='Ink limit reached. Scale down, erase, or undo to keep painting.';
    if (pointCount>=pointLimit) { message(pointWarning); return; }
    const point=pointOnDraft(event);
    const budgetAtStart=Math.max(Number(getInk()),inkCost);
    if (brush==='fill') {
      const pigments=paint(canvas,draft);
      const units=drawingUnits(draft,canvas.width,canvas.height);
      const result=fillCanvasRegion(canvas,units,point,brushColor,pointLimit-pointCount,pigments);
      if (!result.stroke) { message(result.error); return; }
      const stroke=result.stroke;
      draft.content.strokes.push(stroke);
      const quote=currentQuote();
      if (quote.error || quote.cost>budgetAtStart) {
        draft.content.strokes.pop();
        holder.classList.add('wbe-ink-limit');
        updateDraftFace(); message(quote.error || 'This fill needs more Ink. Scale down or fill a smaller area.');
        return;
      }
      undo.push({type:'stroke',stroke}); redo=[];
      pointCount+=stroke.points.length; hasPaint=true;
      updateDraftFace(); changed(quote);
      return;
    }
    const smoothing=brush==='eraser' ? 0 : brushSettings.smoothing;
    const stroke = {brush,width:brushWidth,color:brushColor,points:[point]};
    if (brush!=='eraser') stroke.flow=brushSettings.flow;
    if (Object.hasOwn(SPRAY,brush)) stroke.spread=brushSettings.spread;
    if (Object.hasOwn(SPRAY,brush) || brush==='mop') stroke.seed = crypto.getRandomValues(new Uint32Array(1))[0];
    draft.content.strokes.push(stroke);
    let approvedQuote=currentQuote();
    if (approvedQuote.error || (brush!=='eraser' && approvedQuote.cost>budgetAtStart)) {
      draft.content.strokes.pop();
      holder.classList.add('wbe-ink-limit');
      message(approvedQuote.error || budgetWarning);
      return;
    }
    paintWetStroke=startWetStroke(canvas,draft,stroke);
    undo.push({type:'stroke',stroke}); redo=[];
    if (brush!=='eraser') { hasPaint=true; holder.classList.remove('wbe-empty'); }
    pointCount++;
    let accepted=1,stopped=false;
    settleWetStroke=()=>{
      const length=stroke.points.length;
      if (length===accepted) return approvedQuote;
      const result=trimWetStroke(stroke,accepted,currentQuote,Math.max(approvedQuote.cost,Number(getInk())));
      accepted=stroke.points.length;
      pointCount-=length-accepted;
      approvedQuote=result.quote;
      if (result.stopped) {
        stopped=true;holder.classList.add('wbe-ink-limit');message(result.error || budgetWarning);
      }
      return approvedQuote;
    };
    function add(event) {
      if (!draft || stopped || pointCount>=pointLimit) return;
      for (const sample of [...(event.getCoalescedEvents?.() || []),event]) {
        const p=pointOnDraft(sample);
        if (!appendPaintPoint(stroke.points,p,smoothing,sample.type==='pointerup')) continue;
        pointCount++;
        if (pointCount>=pointLimit) break;
      }
      scheduleDrawing();
    }
    trackPointer(canvas,event,add,() => {
      const quote=settleWetStroke();
      settleWetStroke=null; paintWetStroke=null;
      checkPaint();
      if (pointCount>=pointLimit) message(pointWarning);
      updateDraftFace(); refresh(quote);
    });
    changed(approvedQuote); scheduleDrawing();
  }

  function geometry() {
    const {x,y,w,h,rotation,boardAspect} = draft;
    return {kind:draft.kind,x,y,w,h,rotation,boardAspect,space:draft.content.space && {...draft.content.space}};
  }

  function rememberGeometry(before) {
    if (draft.kind !== 'draw') return;
    const after = geometry();
    if (['x','y','w','h','rotation'].every(key => before[key] === after[key]) &&
        before.space.w === after.space.w && before.space.h === after.space.h) return;
    undo.push({type:'geometry',before,after}); redo = [];
  }

  function replay(forward) {
    if (stopGesture || busy) return;
    const from = forward ? redo : undo, to = forward ? undo : redo;
    const action = from.pop();
    if (!action) return;
    if (action.type === 'stroke') {
      if (forward) { draft.content.strokes.push(action.stroke); pointCount += action.stroke.points.length; }
      else { draft.content.strokes.pop(); pointCount -= action.stroke.points.length; }
    } else if (action.type==='remove') {
      if (forward) {
        const removed=new Set(action.entries.map(entry => entry.stroke));
        draft.content.strokes=draft.content.strokes.filter(stroke => !removed.has(stroke));
      } else draft.content.strokes=restoreErasedStrokes(draft.content.strokes,action.entries);
      const count=action.entries.reduce((total,entry) => total+entry.stroke.points.length,0);
      pointCount+=forward ? -count : count;
    } else {
      const {space,...bounds} = forward ? action.after : action.before;
      Object.assign(draft,bounds); draft.content.space = {...space};
    }
    to.push(action); updateDraftFace(); checkPaint(true); changed();
  }

  function setArtworkScale(start,k) {
    const edge=minFrameEdge(start.kind);
    draft.w=clamp(start.w*k,edge,1);draft.h=clamp(start.h*k,edge,1);
    if (start.space) draft.content.space={w:clamp(start.space.w*k,MIN_ART_EDGE,4),h:clamp(start.space.h*k,MIN_ART_EDGE,4)};
  }

  function scaleArtwork(desired,fitted=false) {
    if (!draft || stopGesture || busy || fileBusy) return;
    const start=geometry(),k=fitted ? desired : artworkScale(draft,desired);
    setArtworkScale(start,k);
    if (draft.kind==='text') updateTypeSize(draft.content.size*k);
    keepOnBoard(draft,board);
    rememberGeometry(start); updateDraftFace(); changed();
  }

  function addArtworkSize(options,kind) {
    const label = {draw:'Drawing scale',text:'Text scale',pdf:'Upload size'}[kind];
    const row = element('div','wbe-art-scale');
    row.append(element('span','',label));
    artSmaller = button('−','', 'Decrease '+label.toLowerCase());
    artLarger = button('+','', 'Increase '+label.toLowerCase());
    artSmaller.onclick = () => scaleArtwork(1/1.2);
    artLarger.onclick = () => scaleArtwork(1.2);
    row.append(artSmaller,artLarger);
    options.append(row);
  }

  function syncFrameFields() {
    if (!frameFields || !draft) return;
    const frame=artworkFrame(draft,board.clientWidth,board.clientHeight);
    for (const [axis,input] of Object.entries(frameFields)) {
      const extent=axis==='w' ? frame.width : frame.height;
      const ratioLimit=draft.content.space ? draft.content.space[axis]*MAX_DRAW_COORDINATE/1000 : 1;
      input.min=String(Math.max(1,Math.ceil(minFrameEdge(draft.kind)*extent)));
      input.max=String(Math.max(Number(input.min),Math.round(Math.min(ratioLimit,inkLimits[draft.kind+'Edge']/100)*extent)));
      if (document.activeElement!==input) input.value=String(Math.round(draft[axis]*extent));
    }
  }

  function addFrameFields(options,kind) {
    const details=element('details','wbe-frame-size');
    details.append(element('summary','',kind==='draw' ? 'Canvas size' : 'Text box size'));
    const row=element('div','wbe-dimensions');
    frameFields={};
    for (const [axis,name] of [['w','Width'],['h','Height']]) {
      const label=element('label'),input=element('input');
      input.type='number';input.inputMode='numeric';input.step='1';
      input.setAttribute('aria-label',name+' in wall pixels');
      label.append(element('span','',name+' (px)'),input);row.append(label);
      frameFields[axis]=input;
      function apply() {
        if (!holder || !draft || busy || stopGesture) return;
        const frame=artworkFrame(draft,board.clientWidth,board.clientHeight);
        const extent=axis==='w' ? frame.width : frame.height;
        const value=input.value.trim()==='' ? NaN : Number(input.value);
        if (Number.isFinite(value) && extent>0) {
          const start=geometry(),fraction=clamp(value,Number(input.min),Number(input.max))/extent;
          resizeFrom(start,board.clientWidth,board.clientHeight)(axis==='w' ? fraction : start.w,axis==='h' ? fraction : start.h);
          rememberGeometry(start);updateDraftFace();checkPaint(true);changed();
        }
        input.value=String(Math.round(draft[axis]*extent));
      }
      input.onchange=apply;
      input.onkeydown=event=>{
        if (event.key==='Enter') { event.preventDefault();apply(); }
      };
    }
    details.append(row);options.append(details);
  }

  function updateTypeSize(value) {
    if (draft?.kind !== 'text') return;
    newTextMinimum = 0;
    draft.content.size = clamp(value,.005,.3);
    if (typeSizeControl) {
      const display = Math.round(draft.content.size * 1000);
      typeSizeControl.querySelector('input').value = String(display);
      if (!fullEditor) typeSizeControl.querySelector('output').textContent = String(display);
    }
  }

  function resizeFrom(start,wallWidth,wallHeight) {
    const guard=draft.kind==='text' ? createTextResizeGuard(draft,face,board) : null;
    return (w,h)=>{
      const bounds=resizeCanvasBounds(start,w,h,wallWidth,wallHeight);
      Object.assign(draft,guard ? guard(bounds) : bounds);
    };
  }

  function transformHandle(control, mode) {
    control.onpointerdown = event => {
      if (busy || event.button !== 0 || event.isPrimary === false || stopGesture) return;
      event.preventDefault(); event.stopPropagation();
      if (composing) return;
      setSelection('selected');
      holder.focus({preventScroll:true});
      const r = screenGeometry(), start = geometry();
      const scaling=mode==='scale' || (mode==='bounds' && draft.kind==='draw' && event.shiftKey);
      const resizeBase={...start,content:{space:start.space}};
      const resizing=!scaling && ['width','height','bounds'].includes(mode);
      const resize=resizing ? resizeFrom(start,r.width,r.height) : null;
      const cx = r.left + start.x*r.width, cy = r.top + start.y*r.height;
      const sx = event.clientX, sy = event.clientY, a = radians(start.rotation);
      const startAngle = Math.atan2(sy-cy,sx-cx), startDistance = Math.max(1,Math.hypot(sx-cx,sy-cy));
      function move(e) {
        if (!draft) return;
        const dx = e.clientX-sx, dy = e.clientY-sy;
        if (mode === 'rotate') {
          const delta = (Math.atan2(e.clientY-cy,e.clientX-cx)-startAngle)*180/Math.PI;
          const angle = normalizeAngle(start.rotation+delta);
          draft.rotation = e.shiftKey ? Math.round(angle/15)*15 : angle;
        } else if (resize) {
          const frame = artworkFrame(start,r.width,r.height);
          const w = mode==='height' ? start.w : start.w + (dx*Math.cos(a)+dy*Math.sin(a))/frame.width;
          const h = mode==='width' ? start.h : start.h + (-dx*Math.sin(a)+dy*Math.cos(a))/frame.height;
          resize(w,h);
        } else if (scaling) {
          const ratio=Math.hypot(e.clientX-cx,e.clientY-cy)/startDistance;
          setArtworkScale(start,artworkScale(resizeBase,ratio));
        } else {
          draft.x = start.x + dx/r.width; draft.y = start.y + dy/r.height;
        }
        if (!resize) keepOnBoard(draft,board);
        updateDraftFace();
        if (resize || scaling) refresh();
      }
      trackPointer(control,event,move,() => {
        if (draft) { rememberGeometry(start); updateDraftFace(); checkPaint(resizing); changed(); }
      });
      refresh();
    };
  }

  function drawingShortcut(event) {
    if (draft?.kind!=='draw' || busy || stopGesture || event.altKey || event.isComposing ||
        !(event.ctrlKey || event.metaKey) || ['INPUT','TEXTAREA'].includes(event.target?.tagName)) return false;
    const key=event.key.toLowerCase();
    if (key!=='z' && key!=='y') return false;
    event.preventDefault();replay(key==='y' || event.shiftKey);return true;
  }

  function handleKey(event) {
    if (drawingShortcut(event)) return;
    if (!draft || busy || composing || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target === face && draft.kind === 'text') return;
    if (fullEditor && event.key === 'Escape') {
      event.preventDefault(); close(); return;
    }
    const step = event.shiftKey ? .04 : .006, start = geometry();
    const edge=['width','height','bounds'].find(mode=>event.target.classList?.contains('wbe-'+mode));
    if (edge && event.key.startsWith('Arrow')) {
      const dx=(Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'))*step;
      const dy=(Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp'))*step;
      event.preventDefault();
      if ((edge==='width' && !dx) || (edge==='height' && !dy)) return;
      resizeFrom(start,board.clientWidth,board.clientHeight)(start.w+dx,start.h+dy);
      rememberGeometry(start); updateDraftFace(); checkPaint(true); changed();
      return;
    }
    if (event.key==='Enter' && draft.kind==='text' && event.target===holder) {
      event.preventDefault();setSelection('editing');face.focus({preventScroll:true});return;
    }
    if (event.key === 'ArrowRight') draft.x += step;
    else if (event.key === 'ArrowLeft') draft.x -= step;
    else if (event.key === 'ArrowUp') draft.y -= step;
    else if (event.key === 'ArrowDown') draft.y += step;
    else if (event.key === '[' || event.key === ']') draft.rotation = normalizeAngle(draft.rotation + (event.key === ']' ? 5 : -5));
    else if (['+', '=', '-'].includes(event.key)) {
      const k = event.key === '-' ? 1/1.08 : 1.08;
      if (draft.kind !== 'pdf') resizeFrom(start,board.clientWidth,board.clientHeight)(start.w*k,start.h*k);
      else setArtworkScale(start,artworkScale(draft,k));
    } else return;
    event.preventDefault();
    keepOnBoard(draft,board); rememberGeometry(start); updateDraftFace(); checkPaint(true); changed();
  }

  function wallTextInput() {
    const input = element('textarea','wbe-text-face wbe-text-edit');
    input.value = draft.content.text;input.readOnly=true;input.tabIndex=-1;
    input.onpointerdown=event=>{ if (!selectOnFirstPress(event)) setSelection('editing'); };
    input.onfocus=()=>setSelection('editing');
    if (fullEditor) input.style.colorScheme=writingPaper(draft.content.color);
    input.setAttribute('aria-label','Write your wall text');
    let committed = input.value;
    function syncText(final) {
      if (!draft || draft.kind !== 'text' || face !== input) return;
      const value = input.value;
      const text = final ? limitTextChange(committed,value) : value;
      if (text !== value) {
        const caret = input.selectionStart;
        input.value = text;
        const adjusted = Math.max(0,caret-(value.length-text.length));
        input.setSelectionRange(adjusted,adjusted);
      }
      if (final) committed = text;
      draft.content.text = text;
      const frame = artworkFrame(draft,board.clientWidth,board.clientHeight);
      textStyle(input,draft.content,frame.width);
      if (input.scrollHeight > input.clientHeight+1 && frame.height) {
        const h = Math.min(.90,(input.scrollHeight+2)/frame.height);
        if (h > draft.h) Object.assign(draft,resizeCanvasBounds(draft,draft.w,h,board.clientWidth,board.clientHeight));
      }
      updateDraftFace(); changed();
      if (text !== value) message('2,000 characters maximum.');
    }
    input.addEventListener('compositionstart',() => { composing = true; refresh(); });
    input.addEventListener('compositionend',() => { composing = false; syncText(true); });
    input.oninput = event => syncText(!composing && !event.isComposing);
    input.onblur = () => {
      if (composing) { composing=false;syncText(true); }
      if (holder?.dataset.selection==='editing') setSelection('selected');
    };
    input.onkeydown = event => {
      if (event.key === 'Escape' && !composing && !event.isComposing) {
        event.preventDefault(); event.stopPropagation(); setSelection('selected');holder.focus({preventScroll:true});
      }
    };
    return input;
  }

  function placeDraftAt(position) {
    if (!isAwaitingPlacement() || busy || !Number.isFinite(position?.x) || !Number.isFinite(position?.y) ||
        !board.clientWidth || !board.clientHeight) return false;
    const x=clamp(position.x,0,1), y=clamp(position.y,0,1);
    draft.x=x; draft.y=y;
    if (draft.kind==='text') {
      // Anchor the first line at the chosen spot. Leave room to type at a wall edge.
      const frame=artworkFrame(draft,board.clientWidth,board.clientHeight);
      const fw=frame.width/board.clientWidth, fh=frame.height/board.clientHeight;
      const align=draft.content.align || 'left';
      const room=align==='right' ? x : align==='center' ? 2*Math.min(x,1-x) : 1-x;
      draft.w=clamp(room/fw,Math.min(draft.w,.08),draft.w);
      draft.h=clamp((1-y)/fh,Math.min(draft.h,.06),draft.h);
      const half=draft.w*fw/2;
      draft.x=clamp(x+(align==='left' ? half : align==='right' ? -half : 0),half,1-half);
      draft.y=y+draft.h*fh/2;
    }
    awaitingPlacement=false;
    keepOnBoard(draft,board);
    showDraft();
    changed();
    return true;
  }

  function startAt(position,event) {
    if (!isAwaitingPlacement() || document.body.classList.contains('map-open') || document.querySelector('dialog[open]')) return;
    if (!placeDraftAt(position)) return;
    if (draft.kind==='text') { setSelection('editing');face.focus({preventScroll:true}); }
    else if (draft.kind==='draw' && event && !draft.content.strokes.length) beginDraw(face,event);
    else holder.focus({preventScroll:true});
  }
  placement.onpointerdown=event=>{
    if (event.button!==0 || event.isPrimary===false || !isAwaitingPlacement()) return;
    const rect=screenGeometry();
    if (!rect.width || !rect.height) return;
    event.preventDefault();
    startAt({x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height},event);
  };
  placement.onclick=event=>{
    if (event.detail===0) startAt(keyboardSpot);
  };
  placement.onkeydown=event=>{
    if (event.key==='Escape') { event.preventDefault(); close(); return; }
    if (event.key==='Enter' || event.key===' ') {
      event.preventDefault();
      if (!event.repeat) startAt(keyboardSpot);
      return;
    }
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if (!direction || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const step=event.shiftKey ? .1 : .02;
    keyboardSpot={x:clamp(keyboardSpot.x+direction[0]*step,0,1),y:clamp(keyboardSpot.y+direction[1]*step,0,1)};
    placement.style.setProperty('--spot-x',pct(keyboardSpot.x));
    placement.style.setProperty('--spot-y',pct(keyboardSpot.y));
  };

  function showDraft() {
    alignSelection();
    if (placementHint) {
      placementHint.hidden=!awaitingPlacement && draft.kind==='pdf';
      if (!awaitingPlacement && draft.kind!=='pdf') placementHint.textContent=draft.kind==='text'
        ? 'Click text to edit. Drag its border to move.' : 'Draw inside. Drag the border to move.';
    }
    if (awaitingPlacement) {
      holder=null; face=null; grips=[];
      const prompt=draft.kind==='text' ? 'Choose a spot on the wall to type.' :
        draft.kind==='pdf' ? 'Choose a spot on the wall for your file.' :
        draft.content.strokes.length ? 'Choose a spot for your drawing.' : 'Draw anywhere on the wall to start.';
      if (placementHint) placementHint.textContent=prompt;
      placement.dataset.kind=draft.kind;
      placement.setAttribute('aria-label',prompt+' Use the arrow keys to choose a spot, then press Enter.');
      placement.style.setProperty('--spot-x',pct(keyboardSpot.x));
      placement.style.setProperty('--spot-y',pct(keyboardSpot.y));
      active.replaceChildren(placement);
      return;
    }
    active.replaceChildren();
    holder = element('div','wbe-draft');
    holder.dataset.kind = draft.kind;holder.dataset.selection='selected';
    holder.onpointerdown=event=>{ if (event.target===holder) selectOnFirstPress(event); };
    holder.onfocus=()=>{ if (holder.dataset.selection==='idle') setSelection('selected'); };
    holder.tabIndex = 0;
    holder.setAttribute('role','group');
    holder.setAttribute('aria-label','Draft. Use arrow keys to move, brackets to rotate, and plus or minus to resize.');
    holder.onkeydown = handleKey;
    if (draft.kind === 'text') face = wallTextInput();
    if (draft.kind === 'draw') {
      face = element('canvas','wbe-draw-face'); wireDraw(face);
      holder.append(element('span','wbe-draw-hint','Draw here'));
    }
    if (draft.kind === 'pdf') {
      face = file ? uploadFace(draft.content.name,null,draft.content.mediaType) : button('Choose a file','wbe-pdf-face wbe-upload-empty');
      if (!file) face.onclick=()=>panel.querySelector('.wbe-file')?.click();
      if (uploadPreview) face.replaceChildren(uploadPreview.canvas);
    }
    holder.append(face);
    if (draft.kind === 'pdf' && file) transformHandle(face,'move');
    // Hit targets sit just outside the frame so tiny text boxes still accept a caret.
    for (const side of ['top','right','bottom','left']) {
      const edge=element('span','wbe-frame-edge wbe-frame-'+side);
      edge.setAttribute('aria-hidden','true');
      transformHandle(edge,'move');holder.append(edge);
    }
    const resizeLabel=draft.kind==='text' ? 'text box' : 'canvas';
    const handles = [
      ['move','Move draft','M8 1v14M1 8h14M5 4l3-3 3 3m-6 8 3 3 3-3M4 5 1 8l3 3m8-6 3 3-3 3'],
      ['rotate','Rotate draft','M12.5 6a5 5 0 1 0 .3 4.6M13 2.5V6H9.5']
    ];
    if (draft.kind!=='pdf') {
      handles.push(
        ['width','Resize '+resizeLabel+' width','M2 8h12M5.5 4.5 2 8l3.5 3.5m5-7L14 8l-3.5 3.5'],
        ['height','Resize '+resizeLabel+' height','M8 2v12M4.5 5.5 8 2l3.5 3.5m-7 5L8 14l3.5-3.5']
      );
    }
    handles.push([draft.kind==='pdf' ? 'scale' : 'bounds',draft.kind==='pdf' ? 'Resize draft' : 'Resize '+resizeLabel+' bounds',
      'M2.5 6V2.5H6m4 11h3.5V10m-10.7-7.2 10.4 10.4']);
    grips=[];
    for (const [mode,name,path] of handles) {
      const handle=button('','wbe-handle wbe-'+mode,name);
      const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');
      glyph.setAttribute('viewBox','0 0 16 16');
      glyph.setAttribute('aria-hidden','true');
      glyph.innerHTML='<path d="'+path+'"/>';
      const grip=element('span','wbe-grip');
      grip.append(glyph);
      handle.append(grip);
      const adjustBounds=mode==='width' || mode==='height' || mode==='bounds';
      handle.tabIndex=adjustBounds ? 0 : -1;
      if (adjustBounds) {
        const help=mode==='bounds' && draft.kind==='draw' ? 'Use arrow keys to resize. Shift-drag to scale the drawing.' : 'Use arrow keys to resize.';
        handle.setAttribute('aria-description',help);handle.title=name+'. '+help;
      }
      transformHandle(handle,mode);
      grips.push(handle);
      holder.append(handle);
    }
    active.append(holder);
    updateDraftFace(); checkPaint(true);
  }

  function showMyDrawings() {
    if (busy || stopGesture || draft?.kind!=='draw' || !editorMember) return;
    const opened=draft, owner=editorMember;
    dismissDrawings?.();
    dismissDrawings=openDrawingLibrary({
      memberId:owner,paint,notify,hasDrawing:()=>Boolean(opened.content.strokes.length || undo.length || redo.length),
      onUse(post) {
        if (draft!==opened || editorMember!==owner || busy || stopGesture) return;
        draft=reuseDrawing(post,opened.board);
        awaitingPlacement=true;
        keyboardSpot={x:.5,y:.5};
        undo=[];redo=[];
        pointCount=draft.content.strokes.reduce((count,stroke)=>count+stroke.points.length,0);
        showDraft();refresh();placement.focus({preventScroll:true});
      }
    });
  }

  function drawTools(options) {
    const tools = element('div','wbe-brushes');
    const caption=element('div','wbe-brush-caption','Brushes'), sample=element('canvas','wbe-brush-sample');
    sample.width=180; sample.height=48; sample.setAttribute('aria-hidden','true'); caption.append(sample);
    if (editorMember) {
      const library=button('My drawings','wbe-library-open','My drawings');
      library.setAttribute('aria-haspopup','dialog');
      library.onclick=showMyDrawings;
      caption.append(library);
    }
    function previewBrush() {
      const stroke={brush,width:brushWidth,color:brushColor,seed:741,
        points:[[45,665],[155,470],[260,285],[370,310],[480,540],[590,665],[720,550],[825,353],[945,315]]};
      const samplePost={w:1,h:1,boardAspect:sample.width/sample.height,content:{strokes:[stroke]}};
      if (brush==='fill') {
        samplePost.content.strokes=[{brush:'chisel',width:36,color:brushColor,points:[[140,750],[410,280],[720,310],[840,720],[140,750]]}];
      } else if (brush==='eraser' || brush==='stroke-eraser') {
        const strip=x => ({brush:'chisel',width:36,color:brushColor,points:[[x,810],[x+170,205]]});
        const strips=[strip(70),strip(360),strip(645)];
        samplePost.content.strokes=brush==='stroke-eraser' ? [strips[0],strips[2]] : [...strips,
          {brush:'eraser',width:brushWidth,color:brushColor,points:[[240,665],[680,390]]}];
      }
      else { stroke.flow=brushSettings.flow; if (Object.hasOwn(SPRAY,brush)) stroke.spread=brushSettings.spread; }
      // Show the nib at its wall scale in this small swatch.
      samplePost.content.space={w:3,h:3};
      for (const mark of samplePost.content.strokes) mark.points=mark.points.map(([x,y]) => [x/3,y/3]);
      paint(sample,samplePost); updateEraserCursor();
    }
    const presets=Object.entries(BRUSH_NAMES);
    const pick=(title,entries)=>choices(title,entries,brush,brushSample,value=>brushProfile.edit({brush:value}),fullEditor);
    const picker=pick('Brush',presets.filter(([id])=>BASIC_TOOLS.includes(id)));
    const extras=pick('More brushes',presets.filter(([id])=>!BASIC_TOOLS.includes(id)));
    const sizeControl=sizeSlider('Brush size',brushWidth,1,36,width=>brushProfile.edit({width}),'Brush size');
    const colors=colorPicker('Paint color',brushColor,color=>brushProfile.edit({color:color.toLowerCase()}));
    tools.append(caption,picker);
    const advanced=element('details','wbe-customize'), summary=element('summary','','Brush settings');
    const tuning=element('div','wbe-brush-tuning'), extraTools=element('div','wbe-brushes');
    extraTools.append(extras);tuning.append(extraTools);
    const controls={};
    for(const [key,label] of Object.entries({flow:'Paint flow',spread:'Spray spread',smoothing:'Stroke smoothing'})) {
      const [min,max]=BRUSH_RANGES[key];
      controls[key]=sizeSlider(label,brushSettings[key],min,max,value=>brushProfile.edit({[key]:value}),label);
      tuning.append(controls[key]);
    }
    const notice=element('span','wbe-brush-save',preferenceStatus);notice.setAttribute('role','status');tuning.append(notice);
    advanced.append(summary,tuning);
    options.append(tools,field('Paint color',colors),sizeControl,advanced);
    syncBrushControls=()=>{
      const label=BRUSH_NAMES[brush];
      for(const group of [picker,extras]) {
        for(const item of group.querySelectorAll('button')) item.setAttribute('aria-pressed',String(item.title===label));
        const select=group.querySelector('select');
        if(select) {
          if([...select.options].some(option=>option.value===brush)) select.value=brush;
          else {
            let placeholder=select.querySelector('[data-placeholder]');
            if(!placeholder) {
              placeholder=element('option');placeholder.dataset.placeholder='';placeholder.disabled=true;placeholder.value='';select.prepend(placeholder);
            }
            placeholder.textContent=group===picker ? label : 'More brushes';
            select.value='';
          }
        }
      }
      summary.textContent=BASIC_TOOLS.includes(brush) ? 'Brush settings' : 'Brush settings · '+label;
      const utility=['fill','eraser','stroke-eraser'].includes(brush);
      for(const [key,control] of Object.entries({width:sizeControl,...controls})) {
        const input=control.querySelector('input'), value=key==='width' ? brushWidth : brushSettings[key];
        input.disabled=key==='width' ? brush==='fill' : utility || (key==='spread' && !Object.hasOwn(SPRAY,brush));
        input.value=value;control.querySelector('output').textContent=key==='width' ? String(value) : value+'%';
      }
      colors.setColor(brushColor);previewBrush();
    };
    syncBrushControls();

  }

  function drawingHistory() {
    const group = element('div','wbe-edit-actions');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Drawing edits');
    function editAction(name,label,forward) {
      const item = button('','wbe-edit-action',label);
      item.append(editorIcon(name));
      item.onclick = () => replay(forward);
      return item;
    }
    undoButton = editAction('undo','Undo',false);
    redoButton = editAction('redo','Redo',true);
    group.append(undoButton,redoButton);
    return group;
  }

  function textTools(options) {
    const fonts = choices('Typeface',Object.entries(FONTS).map(([key,[name]]) => [key,name]),draft.content.font,
      (item,key) => {
        item.textContent = fullEditor ? FONTS[key][0] : 'Aa';
        item.style.fontFamily = FONTS[key][1]; item.style.fontWeight = key === 'display' ? '800' : '500';
      },
      value => {draft.content.font = value; updateDraftFace(); changed();},fullEditor);
    typeSizeControl = sizeSlider('Font size',Math.round(draft.content.size*1000),5,300,value => {
      updateTypeSize(value/1000); updateDraftFace(); changed();
    },'Font size');
    const alignment = element('div','wbe-alignment');
    alignment.setAttribute('role','group');
    alignment.setAttribute('aria-label','Text alignment');
    for (const align of ['left','center','right']) {
      const item = button('','wbe-align','Align '+align);
      item.append(editorIcon(align));
      item.setAttribute('aria-pressed',String(align === (draft.content.align || 'left')));
      item.onclick = () => {
        draft.content.align = align;
        for (const choice of alignment.children) choice.setAttribute('aria-pressed',String(choice === item));
        updateDraftFace(); changed();
      };
      alignment.append(item);
    }
    const strokeRow = element('div','wbe-stroke-row');
    const strokeControl = element('label','wbe-stroke-color');
    const strokeInput = element('input');
    strokeInput.type = 'color';
    strokeInput.value = draft.content.strokeColor;
    strokeInput.disabled = draft.content.strokeEnabled === false;
    strokeInput.oninput = () => {
      draft.content.strokeColor = strokeInput.value;
      updateDraftFace(); changed();
    };
    strokeControl.append(element('span','wbe-field-label','Stroke color'),strokeInput);
    const noStroke = element('label','wbe-no-stroke');
    const noStrokeInput = element('input');
    noStrokeInput.type = 'checkbox';
    noStrokeInput.checked = strokeInput.disabled;
    noStrokeInput.setAttribute('aria-label','No text stroke');
    noStrokeInput.onchange = () => {
      draft.content.strokeEnabled = !noStrokeInput.checked;
      strokeInput.disabled = noStrokeInput.checked;
      updateDraftFace(); changed();
    };
    noStroke.append(noStrokeInput,element('span','','None'));
    strokeRow.append(strokeControl,noStroke);
    options.append(field('Typeface', fonts),field('Text color', colorPicker('Text color',draft.content.color,value => {
      draft.content.color = value;
      if (fullEditor && face) face.style.colorScheme=writingPaper(value);
      updateDraftFace(); changed();
    })),strokeRow,typeSizeControl,field('Alignment',alignment));
  }

  async function loadUpload(chosen,position,positionRevision=draft?.requestId) {
    if (!chosen || draft?.kind!=='pdf') return;
    const token = ++previewToken, current = draft;
    const input = panel.querySelector('.wbe-file');
    let mediaType;
    fileBusy = true; refresh(); message('Reading file…');
    try {
      try { ({mediaType}=await inspectUpload([chosen],inkLimits.pdfMaxKiB)); }
      catch (error) { if (token===previewToken) message(error.message); return; }
      if (token!==previewToken || draft!==current) return;
      const preview = isWallImage(mediaType) ? await readImagePreview(chosen,mediaType) : await firstPage(chosen);
      const prepared=await prepareWallUpload(chosen,mediaType,preview.canvas);
      chosen=prepared.file; mediaType=prepared.mediaType;
      if (!file) await limitsReady;
      if (token!==previewToken || draft!==current) return;
      const replacing = Boolean(file);
      file = chosen; uploadPreview = preview;
      current.content = {name:chosen.name.slice(0,200),bytes:chosen.size,mediaType};
      Object.assign(current,placeUpload(current,preview.ratio,replacing,getInk(),inkLimits));
      panel.querySelector('.wbe-file-name').textContent = chosen.name;
      // A click or edit made while the file was being decoded takes priority
      // over the older drop location. A panel pick has no location of its own.
      const dropPosition=positionRevision===current.requestId && Number.isFinite(position?.x) && Number.isFinite(position?.y)
        && position.x>=0 && position.x<=1 && position.y>=0 && position.y<=1 ? position : null;
      if (isAwaitingPlacement()) {
        if (dropPosition && placeDraftAt(dropPosition)) return;
      } else {
        if (dropPosition) { current.x=dropPosition.x; current.y=dropPosition.y; }
        keepOnBoard(current,board);
        showDraft();
      }
      changed();
    } catch (error) {
      if (token===previewToken) message(error.name==='PasswordException' ? 'Unlock the PDF before adding it to the wall.' :
        isWallImage(mediaType) ? 'This image could not be read. Choose another image.' : 'The first page could not be read. Choose another PDF.');
    } finally {
      if (token===previewToken) { input.value=''; fileBusy=false; refresh(); }
    }
  }

  function uploadTools(options) {
    const label = element('label','wbe-file-label'), input = element('input','wbe-file');
    input.type = 'file'; input.accept = UPLOAD_ACCEPT;
    const maxLabel=uploadSizeLabel(inkLimits.pdfMaxKiB);
    input.setAttribute('aria-label','Choose a WebP, PNG, JPEG or PDF, up to '+maxLabel);
    const name = element('span','wbe-file-name',file ? file.name : 'Choose or drop a file');
    label.append(input,name,element('small','wbe-file-limit','WebP, PNG, JPEG, PDF · Up to '+maxLabel));
    options.append(label);
    input.onchange = () => {
      if (!input.files.length) return;
      dropReading++; void loadUpload(input.files[0]);
    };
    if (restoreDrop) {
      restoreDrop=false;
      let id;
      try { id=sessionStorage.getItem(PDF_HANDOFF_KEY); } catch {}
      if (!id) return;
      const current=draft, sequence=++dropReading, positionRevision=current.requestId;
      void pdfHandoff(store=>store.get(id)).then(entry=>{
        if (current!==draft || sequence!==dropReading) return;
        if (entry?.board===current.board && entry.expires>Date.now()) return loadUpload(entry.file,entry.position,positionRevision);
        message('Drop your file again to preview it.');
      }).catch(()=>{
        if (current===draft && sequence===dropReading) message('Drop your file again to preview it.');
      }).finally(()=>forgetHandoff(id));
    }
  }

  function clearDrag() {
    board.classList.remove('wbe-drop-target'); panel.classList.remove('wbe-drop-target');
    pdfTrigger?.classList.remove('wbe-drop-target');
  }
  const fileDrag = transfer => transfer && (Array.from(transfer.types || []).includes('Files') || transfer.files?.length);
  const canDrop = () => !busy && !stopGesture && !document.body.classList.contains('map-open') && !document.querySelector('dialog[open]');
  const pdfTrigger=document.querySelector('[data-tool="pdf"]');
  const dropHosts = [selectionHost || board,panel,pdfTrigger].filter(Boolean);
  for (const target of dropHosts) {
    const visual = target===panel || target.matches('[data-tool="pdf"]') ? panel : board;
    const drag = event => {
      if (!fileDrag(event.dataTransfer)) return;
      event.preventDefault(); event.stopPropagation(); clearDrag();
      event.dataTransfer.dropEffect = canDrop() ? 'copy' : 'none';
      if (canDrop()) (visual.hidden ? target : visual).classList.add('wbe-drop-target');
    };
    target.addEventListener('dragenter',drag,events);
    target.addEventListener('dragover',drag,events);
    target.addEventListener('dragleave',event=>{
      if (!target.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) {
        target.classList.remove('wbe-drop-target'); visual.classList.remove('wbe-drop-target');
      }
    },events);
    target.addEventListener('drop',async event=>{
      if (!fileDrag(event.dataTransfer)) return;
      event.preventDefault(); event.stopPropagation(); clearDrag(); target.classList.remove('wbe-drop-target');
      if (!canDrop()) return;
      const sequence=++dropReading, originalBoard=getBoardId(), originalDraft=draft;
      const positionRevision=originalDraft?.kind==='pdf' ? originalDraft.requestId : undefined;
      // Read the file list before this event's protected DataTransfer expires.
      const selection=Array.from(event.dataTransfer.files), rect=screenGeometry();
      const position=visual===board ? {x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height} : null;
      if (position && !(position.x>=0 && position.x<=1 && position.y>=0 && position.y<=1)) return;
      let chosen;
      if (draft?.kind==='pdf') {
        // A new drop supersedes a picker preview even if its own validation fails.
        previewToken++; fileBusy=false; validatingDrop=sequence; refresh();
      }
      try { ({file:chosen}=await inspectUpload(selection,inkLimits.pdfMaxKiB)); }
      catch (error) {
        if (sequence===dropReading && getBoardId()===originalBoard) {
          if (draft?.kind==='pdf') message(error.message); else notify(error.message);
        }
        return;
      } finally { if (validatingDrop===sequence) { validatingDrop=0; refresh(); } }
      if (sequence!==dropReading || !canDrop() || getBoardId()!==originalBoard || draft!==originalDraft) return;
      if (!draft) pdfTrigger?.focus({preventScroll:true});
      let continued=false, id;
      const needsLogin=guardDrop(()=>{
        continued=true;
        if (id) forgetHandoff(id);
        if (getBoardId()!==originalBoard || busy || sequence!==dropReading || draft!==originalDraft) return;
        if (draft?.kind!=='pdf') {
          if (!open('pdf',pdfTrigger,{focus:false})) return;
          // Opening after a login redirect can also queue an older saved drop.
          dropReading++;
        }
        void loadUpload(chosen,position,positionRevision);
      });
      const dialog=document.querySelector('#account-dialog[open]');
      if (!continued && dialog && needsLogin !== false) {
        id=crypto.randomUUID(); pendingLoginDrop=id;
        try {
          sessionStorage.setItem(PDF_HANDOFF_KEY,id);
          await pdfHandoff(store=>store.put({file:chosen,position,board:originalBoard,expires:Date.now()+1800000},id));
          if (pendingLoginDrop!==id) forgetHandoff(id);
        } catch { /* The open tab still has its pending file. */ }
        if (dialog.open) dialog.addEventListener('close',()=>forgetHandoff(id),{once:true,signal:listeners.signal});
        else forgetHandoff(id);
      }
    },events);
  }
  // A rejected file must never replace the wall with a browser download or PDF tab.
  for (const name of ['dragover','drop']) window.addEventListener(name,event=>{
    if (!fileDrag(event.dataTransfer)) return;
    event.preventDefault(); clearDrag();
    event.dataTransfer.dropEffect='none';
  },events);
  window.addEventListener('dragend',clearDrag,events);

  function stash() {
    if (!draft) return;
    if (!awaitingPlacement || draft.content.text?.trim() || draft.content.strokes?.length || file) {
      drafts.set(draft.board + '/' + draft.kind,{draft,file,uploadPreview,undo,redo,awaitingPlacement});
    } else drafts.delete(draft.board + '/' + draft.kind);
  }

  function reset(fold = false) {
    if (fold) toolMotion.close(draft?.kind,activeTrigger);
    else toolMotion.stop();
    dismissDrawings?.(); dismissDrawings=null;
    stopGesture?.(); composing = false; syncBrushControls=null;
    previewToken++;
    if (frame) cancelAnimationFrame(frame);
    frame = 0; fileBusy = false; validatingDrop = 0;
    draft = null; file = null; uploadPreview = null;
    awaitingPlacement=false; placementHint=null;
    syncPostFocus();
    holder = null; face = null; grips = []; gripDiameter = 0; undoButton = null; redoButton = null;
    publishButton = null; hint = null; costLabel = null; fitButton=null; frameFields=null; settleWetStroke=null;
    activeTrigger?.setAttribute('aria-expanded','false'); activeTrigger = null;
    hasPaint = false; typeSizeControl = null; newTextMinimum = 0; artSmaller = null; artLarger = null;
    if (!fullEditor) panel.parentElement?.removeAttribute('data-editor-open');
    active.replaceChildren(); panel.replaceChildren(); panel.hidden = true; panel.inert = false;
  }

  function close() {
    if (busy) return false;
    const origin = panel.contains(document.activeElement) || active.contains(document.activeElement) ? activeTrigger : null;
    stash(); reset(true); refresh(); onMode(null);
    origin?.focus({preventScroll:true});
    return true;
  }

  async function publish() {
    if (!draft || awaitingPlacement || busy || composing || fileBusy || validatingDrop || stopGesture || !inkCost || limitError || inkCost > getInk()) return;
    busy = true;
    const current = draft, sentFile = file, origin = activeTrigger;
    const transactionRevision = revision;
    panel.inert = true;
    holder.inert = true;
    refresh();
    try {
      const post = await submit({...structuredClone(current),expectedInkCost:inkCost},sentFile);
      if (!post?.id) throw new Error('The server did not confirm this post. Try again.');
      if (revision !== transactionRevision) return;
      drafts.delete(current.board + '/' + current.kind);
      reset(true);
      onMode(null);
      if (document.activeElement === document.body || document.activeElement === origin) origin?.focus({preventScroll:true});
      notify(current.kind==='draw' ? 'Posted. Saved in My drawings.' : 'Posted to the wall.');
    } catch (error) {
      if (revision === transactionRevision) {
        if (error.status===400 || error.status===409 || error.status===413) await (limitsReady=reloadLimits(true));
        message(error.message || 'Your draft is still here. Try posting again.');
      }
    } finally {
      if (revision === transactionRevision) {
        busy = false; panel.inert = false;
        if (holder) holder.inert = false;
        refresh();
      }
    }
  }

  function open(kind, trigger, {focus = true} = {}) {
    if (busy || !['text','draw','pdf'].includes(kind)) return false;
    if (draft?.kind === kind && draft.board === getBoardId()) return close();
    const toolBounds=trigger?.getBoundingClientRect();
    stash(); reset();
    activeTrigger = trigger || null;
    if (trigger) {
      if (!fullEditor && trigger.parentElement !== panel.parentElement) trigger.parentElement.append(panel);
      trigger.setAttribute('aria-expanded','true');
      if (panel.id) trigger.setAttribute('aria-controls',panel.id);
    }
    if (!fullEditor) panel.parentElement?.setAttribute('data-editor-open',kind);
    onMode(kind);
    panel.hidden = false; panel.dataset.kind = kind;
    const boardId = getBoardId();
    const old = drafts.get(boardId + '/' + kind);
    draft = old?.draft || defaultDraft(kind,boardId,board.clientWidth && board.clientHeight ? board.clientWidth/board.clientHeight : LEGACY_WALL_ASPECT);
    awaitingPlacement=old ? old.awaitingPlacement : true;
    keyboardSpot={x:.5,y:.5};
    if (Date.now()-limitsReadAt>30000) limitsReady=reloadLimits(true);
    if (!old && inkLimits[kind+'Edge']<100) {
      const scale = Math.min(1,inkLimits[kind+'Edge']/100/Math.max(draft.w,draft.h));
      const edge=minFrameEdge(kind);
      draft.w=Math.max(edge,draft.w*scale);draft.h=Math.max(edge,draft.h*scale);
      if (kind==='draw') draft.content.space={w:draft.w,h:draft.h};
    }
    if (fullEditor && kind === 'text' && !old)
      newTextMinimum=parseFloat(getComputedStyle(document.documentElement).fontSize) || 0;
    syncPostFocus();
    file = old?.file || null; uploadPreview = old?.uploadPreview || null;
    undo = old?.undo || []; redo = old?.redo || [];
    pointCount = draft.content.strokes?.reduce((sum,stroke) => sum + stroke.points.length,0) || 0;
    panel.setAttribute('role','group');
    const title = fullEditor
      ? {text:'Text settings',draw:'Drawing tools',pdf:'Upload preview'}[kind]
      : {text:'Add Text',draw:'Draw',pdf:'Upload file'}[kind];
    panel.setAttribute('aria-label',title);
    const heading = element('h2','wbe-title',title);
    if (kind === 'draw') {
      const row = element('div','wbe-draw-heading');
      row.append(heading,drawingHistory());
      panel.append(row);
    } else panel.append(heading);
    placementHint=element('p','wbe-placement-hint');
    panel.append(placementHint);
    const options = fullEditor ? element('div','wbe-options') : panel;
    if (fullEditor) panel.append(options);
    if (kind === 'text') textTools(options);
    if (kind === 'draw') drawTools(options);
    if (kind === 'pdf') uploadTools(options);
    addArtworkSize(options,kind);
    if (kind!=='pdf') addFrameFields(options,kind);
    hint = element('div','wbe-hint'); hint.setAttribute('role','status'); hint.hidden = true; panel.append(hint);
    fitButton=button('Fit to Ink','wbe-fit-budget','Scale this draft to fit the available Ink');
    fitButton.hidden=true;
    fitButton.onclick=()=>{
      if (!draft || busy || fileBusy || stopGesture) return;
      const available=Number(getInk()),fit=fitArtworkToInk(draft,available,inkLimits);
      if (!fit.fits) {
        const minimum=fit.quote.cost ? 'The smallest size needs '+fit.quote.cost+' Ink.' : 'This mark needs more Ink to stay visible.';
        const recourse=draft.kind==='draw' ? ' Erase or crop some paint.' : '';
        message(fit.quote.error || minimum+recourse);
        return;
      }
      scaleArtwork(fit.scale,true);
      message('Scaled to '+inkCost+' Ink.');
    };
    panel.append(fitButton);
    const foot = element('div','wbe-footer');
    const cancel = button('Cancel','wbe-discard','Discard this draft');
    cancel.onclick = () => {
      drafts.delete(draft.board + '/' + draft.kind);
      const origin = activeTrigger;
      reset(true); refresh(); onMode(null); origin?.focus({preventScroll:true});
    };
    publishButton = button('Post','wbe-confirm','Confirm post');
    publishButton.onclick = publish;
    if (fullEditor) {
      costLabel = element('span','wbe-cost');
      foot.append(costLabel);
    }
    foot.append(cancel,publishButton);
    panel.append(foot);
    toolMotion.open(kind,trigger,toolBounds);
    if (!old && board.clientWidth && board.clientHeight) draft.boardAspect = board.clientWidth / board.clientHeight;
    showDraft();
    panel.onkeydown = e => {
      if (drawingShortcut(e)) return;
      if (e.key === 'Escape' && !busy) { e.preventDefault(); close(); }
    };
    if (focus && awaitingPlacement && kind!=='pdf') {
      placement.focus({preventScroll:true});
    } else if (focus && holder) {
      holder.focus({preventScroll:true});
    } else if (focus) {
      const opened = draft;
      requestAnimationFrame(() => {
        if (draft !== opened || active.contains(document.activeElement)) return;
        const controls = [...options.querySelectorAll('button:not(:disabled),input,select')];
        controls.find(control => control.getClientRects().length)?.focus({preventScroll:true});
      });
    }
    refresh();
    return true;
  }

  async function reloadLimits(fresh = false) {
    const sequence=++limitsRequest;
    limitsReadAt=Date.now();
    try {
      const saved = await getPublishedSettings('limits',{fresh});
      if (listeners.signal.aborted || sequence!==limitsRequest) return;
      const savedBrushes=await getPublishedSettings('brushes');
      if (listeners.signal.aborted || sequence!==limitsRequest) return;
      brushProfile.setDefaults(savedBrushes);
      inkLimits = normalizeLimits(saved);
      if (draft?.kind==='pdf') {
        const display=uploadSizeLabel(inkLimits.pdfMaxKiB);
        const label=panel.querySelector('.wbe-file-limit'), input=panel.querySelector('.wbe-file');
        if(label) label.textContent='WebP, PNG, JPEG, PDF · Up to '+display;
        if(input) input.setAttribute('aria-label','Choose a WebP, PNG, JPEG or PDF, up to '+display);
      }
      refresh();
    } catch { /* A failed read keeps the last quote; the server verifies it on confirmation. */ }
  }
  limitsReady=reloadLimits();
  window.addEventListener('focus',() => { void brushProfile.refresh();if (draft) limitsReady=reloadLimits(true); },events);
  window.addEventListener('pagehide',()=>{void brushProfile.flush();},events);
  document.addEventListener('visibilitychange',()=>{if(document.hidden) void brushProfile.flush();},events);

  const observer = new ResizeObserver(() => {
    gripDiameter = 0;
    alignSelection();
    published.redraw();
    updateDraftFace();
  });
  // A webfont can finish after the post's first measurement or a typeface switch.
  document.fonts?.addEventListener('loadingdone', () => {
    published.redraw(true);
    if (draft?.kind === 'text') updateDraftFace();
  },events);
  observer.observe(board);
  if (selectionHost) observer.observe(selectionHost);
  return {open,close,setPosts:published.setPosts,refresh,setBrushMember(id) {
    if (editorMember!==id) {dismissDrawings?.();dismissDrawings=null;}
    editorMember=id;brushProfile.setMember(id);
  },hasDraft:() => Boolean(draft),clearDrafts() {
    revision++; busy=false; dropReading++; if (pendingLoginDrop) forgetHandoff(pendingLoginDrop); drafts.clear(); reset(); refresh(); onMode(null);
  },destroy() {
    brushProfile.destroy();revision++; reset(); drafts.clear(); observer.disconnect(); published.dispose(); mapState.disconnect(); listeners.abort();
    active.remove(); root.remove();
  }};
}
