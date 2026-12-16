// Every quote fits the author's coordinate frame into this fixed wall. Browser
// zoom, screen density, placement and a rigid rotation do not buy extra ink.
import { GLYPH_METRICS } from './ink-glyphs.js';
import {LEGACY_WALL_ASPECT,SPRAY,noise,forEachSprayDab} from './spray-geometry.js';
import {paintOpacity,rollerAlphaStop,paintChisel,paintMop,paintTwinTip} from './graffiti.js';
import {paintFill} from './paint-fill.js';
import {sprayAlphaTiles,scaledDab} from './spray-coverage.js';

export const REFERENCE_WALL = Object.freeze({width:1000,height:625});


export function referenceFrame(aspect = LEGACY_WALL_ASPECT) {
  return {width:Math.min(1000,625*aspect),height:Math.min(625,1000/aspect)};
}

function glyphMetric(glyph, table) {
  const cp = glyph.codePointAt(0);
  const index = cp>=32 && cp<=126 ? cp-32 : cp>=160 && cp<=255 ? cp-65 : -1;
  if (index>=0) return [table[index*2]/1000,table[index*2+1]/1000];
  if (/^[\p{Mark}\p{Cf}\p{Cc}]+$/u.test(glyph)) return [0,0];
  if (/^\s+$/u.test(glyph)) return [table[0]/1000,0];
  // Platform fallback fonts differ. Use the same representative silhouette on
  // all clients, with wide cells for emoji, CJK and Hangul.
  if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(glyph)) return [1,.56];
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(glyph)) return [1,.34];
  return [table[('n'.charCodeAt(0)-32)*2]/1000,.19];
}
const graphemes = new Intl.Segmenter('en',{granularity:'grapheme'});

export function measureTextLayout(content) {
  const table=GLYPH_METRICS[content.font] || GLYPH_METRICS.sans;
  let emArea=0;
  const paragraphs=String(content.text || '').normalize('NFC').replace(/\r\n?/g,'\n').split('\n').map(line=>{
    const words=[];
    for (const token of line.match(/\s+|\S+/gu) || []) {
      const advances=[];
      for (const {segment} of graphemes.segment(token)) {
        const [advance,area]=glyphMetric(segment,table);
        advances.push(segment==='\t' ? 8*table[0]/1000 : advance);
        emArea+=area;
      }
      words.push({width:advances.reduce((s,n)=>s+n,0),advances});
    }
    return words;
  });
  function heightAt(width,size) {
    const maxWidth=width/size;
    let lines=paragraphs.length;
    for (const words of paragraphs) {
      let x=0;
      for (const word of words) {
        if (x && x+word.width>maxWidth) { x=0; lines++; }
        if (word.width<=maxWidth) x+=word.width;
        else for (const advance of word.advances) {
          if (x && x+advance>maxWidth) { x=0; lines++; }
          x+=advance;
        }
      }
    }
    return lines*1.08*size;
  }
  return {emArea,heightAt};
}

export function textCoverage(content,frame,width,height,layout=measureTextLayout(content)) {
  const fits=size=>layout.heightAt(width,size)<=height;
  let size=frame.width*(content.size ?? .04);
  if (!fits(size)) {
    let lo=0,hi=size;
    for (let i=0;i<12;i++) {
      const mid=(lo+hi)/2;
      if (fits(mid)) lo=mid; else hi=mid;
    }
    size=lo;
  }
  return {pixels:Math.min(width*height,layout.emArea*size*size),fontSize:size};
}

class StrokeLayer {
  constructor(mask) {
    this.alpha=new Uint8Array(mask.alpha.length);
    this.left=new Uint16Array(mask.h).fill(mask.w);
    this.right=new Uint16Array(mask.h);
    this.top=mask.h;this.bottom=0;
    this.pass=0;
  }
  touch(row,from,to) {
    this.left[row]=Math.min(this.left[row],from);this.right[row]=Math.max(this.right[row],to);
    this.top=Math.min(this.top,row);this.bottom=Math.max(this.bottom,row+1);
  }
  startPath() {
    this.visited??=new Uint16Array(this.alpha.length);
    if(this.pass===65535){this.visited.fill(0);this.pass=0;}
    this.pass++;
  }
  merge(mask) {
    for(let y=this.top;y<this.bottom;y++){
      const row=y*mask.w,lo=row+this.left[y],hi=row+this.right[y];
      if(hi<=lo)continue;
      for(let i=lo;i<hi;i++)if(mask.alpha[i]<this.alpha[i])mask.alpha[i]=this.alpha[i];
      this.alpha.fill(0,lo,hi);this.left[y]=mask.w;this.right[y]=0;
      mask.work+=(hi-lo)/4;
    }
    this.top=mask.h;this.bottom=0;
    checkWork(mask);
  }
}

// Each sample holds the strongest deposited coverage at this point on the
// wall. Recoloring or tracing the same mark therefore costs no extra Ink.
class CoverageMask {
  constructor(width,height,zoom) {
    this.w=Math.max(1,Math.ceil(width*zoom));
    this.h=Math.max(1,Math.ceil(height*zoom));
    this.alpha=new Uint8Array(this.w*this.h);
    this.opacity=255;
    this.rowOpacity=null;
    this.work=0;
  }
  span(y,left,right,erase=false) {
    const start=Math.max(0,Math.ceil(left-.5)),end=Math.min(this.w,Math.ceil(right-.5));
    if (end<=start) return;
    const offset=y*this.w,lo=offset+start,hi=offset+end;
    const alpha=erase?0:this.rowOpacity?this.rowOpacity(y):this.opacity;
    if(this.nibLayer) {
      const layer=this.nibLayer;
      layer.touch(y,start,end);
      for(let i=lo;i<hi;i++)if(layer.visited[i]!==layer.pass) {
        layer.alpha[i]=blend[(layer.alpha[i]<<8)+alpha];
        layer.visited[i]=layer.pass;
      }
    } else if(erase||alpha===255)this.alpha.fill(alpha,lo,hi);
    else for(let i=lo;i<hi;i++)if(this.alpha[i]<alpha)this.alpha[i]=alpha;
    this.work+=1+(end-start)/8;
  }
  capsule(x,y,endX,endY,r,erase) {
    if (Math.max(x,endX)+r<0 || Math.min(x,endX)-r>=this.w) return;
    const dx=endX-x, dy=endY-y, length=Math.hypot(dx,dy);
    const nx=length ? -dy*r/length : 0, ny=length ? dx*r/length : 0;
    const begin=Math.max(0,Math.ceil(Math.min(y,endY)-r-.5));
    const end=Math.min(this.h,Math.ceil(Math.max(y,endY)+r-.5));
    if (end<=begin) return;
    for (let row=begin;row<end;row++) {
      const cy=row+.5, a=cy-y, b=cy-endY;
      let left=Infinity,right=-Infinity;
      if (Math.abs(a)<=r) {const h=Math.sqrt(Math.max(0,r*r-a*a));left=x-h;right=x+h;}
      if (Math.abs(b)<=r) {const h=Math.sqrt(Math.max(0,r*r-b*b));left=Math.min(left,endX-h);right=Math.max(right,endX+h);}
      if (dy) {
        for (const side of [-1,1]) {
          const t=(a-side*ny)/dy;
          if (t>=0 && t<=1) {const crossing=x+side*nx+t*dx;left=Math.min(left,crossing);right=Math.max(right,crossing);}
        }
      } else if (Math.abs(a)<=Math.abs(ny)) {left=Math.min(left,x,endX);right=Math.max(right,x,endX);}
      this.span(row,left,right,erase);
    }
    this.work+=end-begin;
  }
  count() {
    let coverage=0;
    for(let i=0;i<this.alpha.length;i++)coverage+=this.alpha[i];
    return coverage/255;
  }
}

// A single alpha-compositing table serves every texture, color and flow.
const blend=new Uint8Array(256*256);
for(let prior=0;prior<256;prior++)for(let dab=0;dab<256;dab++)
  blend[(prior<<8)+dab]=prior+Math.round((255-prior)*dab/255);

// Within one spray stroke, successive dabs build up just as they do on the
// canvas. Across finished strokes, keep their maximum rather than charging
// again for grinding the same spot. Reset only rows actually used by a dab.
function sprayStroke(mask,post,stroke,sx,sy) {
  const tiles=sprayAlphaTiles(stroke.brush),flow=(stroke.flow??100)/100;
  const opacity=new Uint8Array(256),prepared=[];
  for(let i=0;i<256;i++)opacity[i]=Math.round(i*flow);
  const layer=mask.layer??=new StrokeLayer(mask),local=layer.alpha;
  forEachSprayDab(post,stroke,(x,y,unitRadius,tile)=>{
    const r=unitRadius*Math.min(sx,sy),left=x*sx-r,top=y*sy-r,diameter=2*r;
    if(diameter<=192) {
      const size=Math.ceil(diameter),ox=Math.round(x*sx-size/2),oy=Math.round(y*sy-size/2);
      const y0=Math.max(0,oy),y1=Math.min(mask.h,oy+size);
      mask.work+=8;
      if(ox+size<=0||ox>=mask.w||y0>=y1){checkWork(mask);return;}
      if(!prepared[tile]){
        // Charge the same bounded setup work on a cold server or a warm draft.
        mask.work+=Math.max(25,size*size);
        checkWork(mask);
        prepared[tile]=scaledDab(stroke.brush,tile,diameter,tiles[tile]);
      }
      const {pixels,bounds}=prepared[tile];
      for(let row=y0;row<y1;row++){
        const j=(row-oy)*2;
        const x0=Math.max(0,ox+bounds[j]),x1=Math.min(mask.w,ox+bounds[j+1]);
        if(x0>=x1)continue;
        layer.touch(row,x0,x1);
        const i0=row*mask.w+x0,i1=row*mask.w+x1,shift=(row-oy)*size-ox-row*mask.w;
        for(let i=i0;i<i1;i++)local[i]=blend[(local[i]<<8)+opacity[pixels[i+shift]]];
        mask.work+=1+(x1-x0)/4;
      }
      checkWork(mask);
      return;
    }
    const x0=Math.max(0,Math.ceil(left-.5)),x1=Math.min(mask.w,Math.ceil(left+diameter-.5));
    const y0=Math.max(0,Math.ceil(top-.5)),y1=Math.min(mask.h,Math.ceil(top+diameter-.5));
    mask.work+=8;
    if(x0>=x1||y0>=y1){checkWork(mask);return;}
    mask.work+=(x1-x0)*(y1-y0);
    checkWork(mask);
    const size=80,pixels=tiles[tile].full,step=size/diameter;
    for(let row=y0;row<y1;row++){
      const v=Math.min(size-1,Math.max(0,(row+.5-top)*step-.5));
      const y=Math.floor(v),fy=v-y,j=y*size,j2=Math.min(size-1,y+1)*size;
      const base=row*mask.w;
      layer.touch(row,x0,x1);
      for(let col=x0;col<x1;col++){
        const u=Math.min(size-1,Math.max(0,(col+.5-left)*step-.5));
        const x=Math.floor(u),fx=u-x,x2=Math.min(x+1,size-1);
        const above=pixels[j+x]+fx*(pixels[j+x2]-pixels[j+x]);
        const below=pixels[j2+x]+fx*(pixels[j2+x2]-pixels[j2+x]);
        const i=base+col;
        local[i]=blend[(local[i]<<8)+opacity[Math.round(above+(below-above)*fy)]];
      }
    }
  });
  layer.merge(mask);
}

const complexityError=new Error('This drawing is too detailed to measure. Shorten a stroke or split the piece.');
function checkWork(mask) {
  if (mask.work>8000000) throw complexityError;
}

function polygon(mask,vertices) {
  let top=Infinity,bottom=-Infinity;
  for (const [,y] of vertices) {top=Math.min(top,y);bottom=Math.max(bottom,y);}
  const end=Math.min(mask.h,Math.ceil(bottom-.5));
  for (let y=Math.max(0,Math.ceil(top-.5));y<end;y++) {
    const crossings=[],cy=y+.5;
    for (let i=0,j=vertices.length-1;i<vertices.length;j=i++) {
      const [ax,ay]=vertices[j],[bx,by]=vertices[i];
      if ((ay>cy)!==(by>cy)) crossings.push(ax+(cy-ay)*(bx-ax)/(by-ay));
    }
    crossings.sort((a,b)=>a-b);
    for (let i=0;i+1<crossings.length;i+=2) mask.span(y,crossings[i],crossings[i+1]);
    mask.work+=vertices.length;
  }
}

// Reuse the actual nib sweeps and seeded drip paths. This small drawing
// context unions the segments of each Canvas draw call before applying flow.
function nibContext(mask) {
  let path=[],circle;
  return {
    lineWidth:1,
    beginPath(){path=[];circle=null;},
    moveTo(x,y){path=[[x,y]];},
    lineTo(x,y){path.push([x,y]);},
    closePath(){if(path.length) path.push(path[0]);},
    arc(x,y,r){circle={x,y,r};},
    quadraticCurveTo(mx,my,bx,by){
      const [ax,ay]=path.at(-1);
      for (let i=1;i<=6;i++) {
        const t=i/6,u=1-t;
        path.push([u*u*ax+2*u*t*mx+t*t*bx,u*u*ay+2*u*t*my+t*t*by]);
      }
    },
    fill(){
      mask.nibLayer?.startPath();
      if (circle) mask.capsule(circle.x,circle.y,circle.x,circle.y,circle.r,false);
      if (path.length) polygon(mask,path);
      checkWork(mask);
    },
    stroke(){
      mask.nibLayer?.startPath();
      for (let i=1;i<path.length;i++) {
        mask.capsule(...path[i-1],...path[i],this.lineWidth/2,false);
        checkWork(mask);
      }
    }
  };
}

function chalkStroke(mask,coords,size,zoom) {
  const dash=Math.max(zoom,size*.3),gap=Math.max(zoom,size*.6),period=dash+gap,r=size/2;
  let phase=0;
  for(let i=1;i<coords.length;i++) {
    const [x,y]=coords[i-1],dx=coords[i][0]-x,dy=coords[i][1]-y,length=Math.hypot(dx,dy);
    if(!length)continue;
    let from=0,to=length;
    // A cropped paper can leave a long path outside its viewport. Jump to
    // the visible dashes while preserving the phase along the author's line.
    for(const [origin,direction,edge] of [[x,dx,mask.w],[y,dy,mask.h]]) {
      if(!direction){
        if(origin < -r || origin > edge+r)to=0;
        continue;
      }
      const a=(-r-origin)*length/direction,b=(edge+r-origin)*length/direction;
      from=Math.max(from,Math.min(a,b));to=Math.min(to,Math.max(a,b));
    }
    if(to>from)for(let at=from-(from+phase)%period;at<to;at+=period) {
      const first=Math.max(0,at),last=Math.min(length,at+dash);
      if(last<=first)continue;
      mask.capsule(x+dx*first/length,y+dy*first/length,x+dx*last/length,y+dy*last/length,r,false);
      checkWork(mask);
    }
    phase=(phase+length)%period;
  }
}

function replayStroke(mask,post,stroke,sx,sy,zoom) {
  const {brush,points,width:nib=1,rowHeight}=stroke;
  if (!points?.length) return;
  mask.opacity=255;mask.rowOpacity=null;
  if (brush==='fill') {
    if (stroke.underpaint) {
      let vertices=[];
      // The smoothed fill consists of one closed, hole-free strip per run.
      paintFill({
        save(){},restore(){},beginPath(){},fill(){},
        moveTo(x,y){vertices=[[x,y]];},
        lineTo(x,y){vertices.push([x,y]);},
        closePath(){polygon(mask,vertices);checkWork(mask);}
      },stroke,sx*1000,sy*1000);
      return;
    }
    for (let i=0;i+1<points.length;i+=2) {
      const [x,y]=points[i], endX=points[i+1][0];
      const from=Math.max(0,Math.ceil(y*sy-.5)),end=Math.min(mask.h,Math.ceil((y+rowHeight)*sy-.5));
      for (let row=from;row<end;row++) mask.span(row,x*sx,endX*sx);
      checkWork(mask);
    }
    return;
  }
  if (Object.hasOwn(SPRAY,brush)) {
    sprayStroke(mask,post,stroke,sx,sy);
    return;
  }
  const size=Math.max(.65*zoom,nib*Math.min(sx,sy)*2.5);
  mask.opacity=Math.round(255*paintOpacity(brush,stroke.flow));
  if(brush==='paint-roller') {
    const period=Math.max(3,Math.round(size*2.8/zoom)),flow=(stroke.flow??100)/100;
    mask.rowOpacity=y=>{
      const t=16*(((y+.5)/zoom)%period)/period,i=Math.floor(t);
      return Math.round((rollerAlphaStop(i)+(rollerAlphaStop(i+1)-rollerAlphaStop(i))*(t-i))*flow);
    };
  }
  if (brush==='chisel' || brush==='mop' || brush==='twin-tip') {
    // A translucent angled nib or mop can deposit several paths on the same
    // point in one stroke. Composite their real passes into one reusable layer.
    if(mask.opacity<255)mask.nibLayer=mask.layer??=new StrokeLayer(mask);
    const ctx=nibContext(mask),args=[ctx,points,sx*1000,sy*1000,size];
    if (brush==='chisel') paintChisel(...args,zoom);
    else if (brush==='mop') paintMop(...args,noise(stroke.seed ?? points[0][0]));
    else paintTwinTip(...args);
    mask.nibLayer?.merge(mask);mask.nibLayer=null;
    return;
  }
  const erase=brush==='eraser', square=brush==='marker' || brush==='paint-roller';
  const r=size*(erase ? .675 : brush==='paint-roller' ? 1.4 : .5);
  const coords=points.map(([x,y])=>[x*sx,y*sy]);
  if (coords.length===1) {
    const [x,y]=coords[0];
    if (brush==='paint-roller') polygon(mask,[[x-r,y-r],[x+r,y-r],[x+r,y+r],[x-r,y+r]]);
    else mask.capsule(x,y,x,y,r,erase);
    return;
  }
  if(brush==='chalk') {chalkStroke(mask,coords,size,zoom);return;}
  for (let i=1;i<coords.length;i++) {
    let [x,y]=coords[i-1], [ex,ey]=coords[i];
    const dx=ex-x,dy=ey-y,length=Math.hypot(dx,dy);
    if (square && length && (i===1 || i===coords.length-1)) {
      const alongX=r*dx/length,alongY=r*dy/length;
      if (i===1) {x-=alongX;y-=alongY;}
      if (i===coords.length-1) {ex+=alongX;ey+=alongY;}
      polygon(mask,[[x-alongY,y+alongX],[ex-alongY,ey+alongX],[ex+alongY,ey-alongX],[x+alongY,y-alongX]]);
    }
    // Chalk's short gaps are overlapped by round caps at reference resolution.
    mask.capsule(...coords[i-1],...coords[i],r,erase);
    checkWork(mask);
  }
}

export function drawingCoverage(post,frame,cache) {
  const width=frame.width*post.w,height=frame.height*post.h;
  if (!width || !height) return {pixels:0};
  const zoom=Math.min(3,640/Math.max(width,height));
  const space=post.content.space || post;
  const sx=frame.width*space.w*zoom/1000,sy=frame.height*space.h*zoom/1000;
  const strokes=post.content.strokes || [];
  const mask=new CoverageMask(width,height,zoom);
  // An open editor keeps a snapshot of completed strokes. Each pointer frame
  // only replays its wet stroke. The server always calculates from scratch.
  const key=[width,height,sx,sy].join('/');
  const fixed=Math.max(0,strokes.length-1);
  let start=0;
  if (cache?.key===key && cache.fixed.length<=fixed &&
      cache.fixed.every((stroke,i)=>stroke===strokes[i])) {
    mask.alpha.set(cache.alpha);mask.work=cache.work;start=cache.fixed.length;
  }
  try {
    for (let i=start;i<fixed;i++) {
      replayStroke(mask,post,strokes[i],sx,sy,zoom);
      checkWork(mask);
    }
    if (cache && (cache.key!==key || cache.fixed.length!==fixed || start!==fixed)) {
      Object.assign(cache,{key,fixed:strokes.slice(0,fixed),alpha:mask.alpha.slice(),work:mask.work});
    }
    if (strokes.length) {
      replayStroke(mask,post,strokes[fixed],sx,sy,zoom);
      checkWork(mask);
    }
    return {pixels:Math.min(width*height,mask.count()/(zoom*zoom))};
  } catch (error) {
    if (error===complexityError) return {error:error.message};
    throw error;
  }
}
