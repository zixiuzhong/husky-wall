// Paint from a dab has the alpha of its actual grain texture, including the
// radial mist. Bake the six small atlases lazily; color never affects coverage.
import {SPRAY_HAZE,sprayStamps} from './spray-geometry.js';

const atlases=new Map();
const tileSize=80;
function hazeAt(stops,distance) {
  if (distance>=1) return 0;
  for (let i=1;i<stops.length;i++) {
    const [right,b]=stops[i];
    if (distance<=right) {
      const [left,a]=stops[i-1];
      return a+(b-a)*(distance-left)/(right-left);
    }
  }
  return 0;
}

function circleArea(cx,cy,r) {
  const d=Math.hypot(cx,cy);
  if (d<r-.708) return 1;
  if (d>r+.708) return 0;
  let hits=0;
  for (const dy of [-.375,-.125,.125,.375]) for (const dx of [-.375,-.125,.125,.375]) {
    if ((cx+dx)**2+(cy+dy)**2<=r*r) hits++;
  }
  return hits/16;
}

function quarter(source,size) {
  const edge=size/4,result=new Uint8Array(edge*edge);
  for(let y=0;y<edge;y++)for(let x=0;x<edge;x++){
    let sum=0;
    for(let v=0;v<4;v++)for(let u=0;u<4;u++)sum+=source[(4*y+v)*size+4*x+u];
    result[y*edge+x]=Math.round(sum/16);
  }
  return result;
}

export function sprayAlphaTiles(brush) {
  if(atlases.has(brush))return atlases.get(brush);
  const base=new Uint8Array(tileSize*tileSize),stops=SPRAY_HAZE[brush];
  if(stops)for(let y=0;y<tileSize;y++)for(let x=0;x<tileSize;x++){
    base[y*tileSize+x]=Math.round(hazeAt(stops,Math.hypot(x+.5-40,y+.5-40)/39));
  }
  const tiles=sprayStamps(brush).map(({grains})=>{
    const pixels=base.slice();
    for(const grain of grains) {
      const rectangular=Boolean(grain.width);
      const x0=Math.max(0,Math.floor(rectangular?grain.x:grain.x-grain.r));
      const y0=Math.max(0,Math.floor(rectangular?grain.y:grain.y-grain.r));
      const x1=Math.min(tileSize,Math.ceil(grain.x+(rectangular?grain.width:grain.r)));
      const y1=Math.min(tileSize,Math.ceil(grain.y+(rectangular?grain.height:grain.r)));
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        const area=rectangular ? (Math.min(x+1,grain.x+grain.width)-Math.max(x,grain.x))*
          (Math.min(y+1,grain.y+grain.height)-Math.max(y,grain.y)) : circleArea(x+.5-grain.x,y+.5-grain.y,grain.r);
        const i=y*tileSize+x;
        pixels[i]+=Math.round((255-pixels[i])*area*grain.alpha);
      }
    }
    const medium=quarter(pixels,tileSize);
    return {full:pixels,medium,tiny:quarter(medium,20)};
  });
  atlases.set(brush,tiles);
  return tiles;
}

const scaledCache=new Map();
let cacheBytes=0;

// For ordinary brush sizes every dab in a stroke has the same diameter. Area
// resampling once per tile preserves the amount of pigment even when a speck
// is smaller than one sample and removes texture sampling from the hot loop.
export function scaledDab(brush,tile,diameter,levels) {
  const key=brush+'/'+tile+'/'+diameter;
  if(scaledCache.has(key))return scaledCache.get(key);
  const source=diameter<=8 ? levels.tiny : diameter<=32 ? levels.medium : levels.full;
  const edge=Math.sqrt(source.length),size=Math.ceil(diameter),step=edge/diameter,pad=(edge-size*step)/2;
  const columns=new Float32Array(size*edge);
  const pixels=new Uint8Array(size*size),bounds=new Uint16Array(2*size);
  for(let x=0;x<size;x++) {
    const lo=Math.max(0,pad+x*step),hi=Math.min(edge,pad+(x+1)*step);
    for(let u=Math.floor(lo);u<hi;u++){
      const weight=(Math.min(u+1,hi)-Math.max(u,lo))/step;
      for(let v=0;v<edge;v++)columns[v*size+x]+=weight*source[v*edge+u];
    }
  }
  for(let y=0;y<size;y++){
    const lo=Math.max(0,pad+y*step),hi=Math.min(edge,pad+(y+1)*step);
    let left=size,right=0;
    for(let x=0;x<size;x++){
      let value=0;
      for(let v=Math.floor(lo);v<hi;v++)value+=columns[v*size+x]*(Math.min(v+1,hi)-Math.max(v,lo))/step;
      const alpha=Math.round(value);
      pixels[y*size+x]=alpha;
      if(alpha){left=Math.min(left,x);right=x+1;}
    }
    bounds[y*2]=left;bounds[y*2+1]=right;
  }
  const bytes=pixels.byteLength+bounds.byteLength;
  while(scaledCache.size>=128||cacheBytes+bytes>1024*1024){
    const first=scaledCache.keys().next().value;
    cacheBytes-=scaledCache.get(first).bytes;scaledCache.delete(first);
  }
  const stamp={size,pixels,bounds,bytes};
  scaledCache.set(key,stamp);cacheBytes+=bytes;
  return stamp;
}
