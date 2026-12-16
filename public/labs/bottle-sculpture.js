// Software rendering for collectible thumbnails and devices without WebGL. The
// front and back pictures sandwich the live liquid and share the GPU's mesh.
import {getGlassMesh} from './bottle-glass-mesh.js';
import {cameraPitch,cameraUp} from './bottle-model.js';

const pixelsPerUnit=150;
const cache=new Map();
const clamp=value=>Math.min(1,Math.max(0,value));

// The same neutral glass palette feeds bitmap and vector stills. Color zero
// lets the wall or the live liquid show through.
const tones=32,densities=48,colors=1+tones*densities;
const palette=new Uint8Array(colors*3),opacity=new Uint8Array(colors);
for(let tone=0;tone<tones;tone++) for(let density=0;density<densities;density++){
  const index=1+tone*densities+density,grey=Math.round(49+206*tone/(tones-1));
  palette.set([grey,Math.min(255,grey+1),Math.min(255,grey+2)],index*3);
  opacity[index]=Math.round(255*(density+1)*.82/densities);
}
function shade(nx,ny,nz,back,thickness,crease){
  const length=Math.hypot(nx,ny,nz)||1;
  nx/=length;ny/=length;nz/=length;
  if(nz<0){nx=-nx;ny=-ny;nz=-nz;}
  const grazing=(1-nz)**2;
  // Wide softbox on the left, narrow strip on the right. Light rolls
  // continuously across the rounded keys, spine and arm roots.
  const band=(x,y,width)=>Math.exp(-(((nx-x+.13*ny)/width)**2+((ny-y)/.86)**4));
  const light=clamp(.91*band(-.53,.22,.135)+.73*band(.73,.18,.085)+.26*Math.max(0,ny)**5);
  // The pale wall transmits through the middle. Soft darker reflections define
  // each turn of the glass even where a white highlight would disappear.
  const dark=.015+.62*grazing+.24*band(.50,-.18,.22)+.19*band(-.78,.13,.18)
    +.075*clamp(thickness)+.36*crease;
  const white=light*(back?.31:.72);
  const alpha=clamp((dark+white)*(back?.53:.97));
  const tone=Math.round((tones-1)*white/(dark+white));
  return 1+tone*densities+Math.min(densities-1,Math.floor(densities*alpha/.82));
}
function rasterize(mesh,roll,nod){
  const {positions,normals,indices}=mesh;
  const cr=Math.cos(roll),sr=Math.sin(roll),cn=Math.cos(nod),sn=Math.sin(nod);
  const transform=(x,y,z,to,at)=>{
    const yn=y*cn-z*sn,zn=y*sn+z*cn,yr=x*sr+yn*cr;
    to[at]=x*cr-yn*sr;
    to[at+1]=yr*cameraUp-zn*cameraPitch;
    to[at+2]=yr*cameraPitch+zn*cameraUp;
  };
  const p=new Float32Array(positions.length),n=new Float32Array(normals.length);
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
  for(let i=0;i<p.length;i+=3){
    transform(positions[i],positions[i+1],positions[i+2],p,i);
    transform(normals[i],normals[i+1],normals[i+2],n,i);
    left=Math.min(left,p[i]);right=Math.max(right,p[i]);top=Math.max(top,p[i+1]);bottom=Math.min(bottom,p[i+1]);
  }
  left-=2/pixelsPerUnit;top+=2/pixelsPerUnit;
  const width=Math.ceil((right-left)*pixelsPerUnit)+2,height=Math.ceil((top-bottom)*pixelsPerUnit)+2;
  for(let i=0;i<p.length;i+=3){
    p[i]=(p[i]-left)*pixelsPerUnit-.5;p[i+1]=(top-p[i+1])*pixelsPerUnit-.5;
  }
  const count=width*height,nearDepth=new Float32Array(count).fill(-Infinity),farDepth=new Float32Array(count).fill(Infinity);
  const nearNormals=new Float32Array(count*3),farNormals=new Float32Array(count*3);
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
    const abx=p[b]-p[a],aby=p[b+1]-p[a+1],acx=p[c]-p[a],acy=p[c+1]-p[a+1];
    const area=abx*acy-aby*acx;
    if(Math.abs(area)<.00001)continue;
    const x0=Math.ceil(Math.min(p[a],p[b],p[c])),x1=Math.floor(Math.max(p[a],p[b],p[c]));
    const y0=Math.ceil(Math.min(p[a+1],p[b+1],p[c+1])),y1=Math.floor(Math.max(p[a+1],p[b+1],p[c+1]));
    for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++){
      const dx=x-p[a],dy=y-p[a+1];
      const u=(dx*acy-dy*acx)/area,v=(dy*abx-dx*aby)/area,w=1-u-v;
      if(u<0||v<0||w<0)continue;
      const k=y*width+x,z=w*p[a+2]+u*p[b+2]+v*p[c+2];
      const front=z>nearDepth[k],back=z<farDepth[k];
      if(!front&&!back)continue;
      for(let axis=0;axis<3;axis++){
        const value=w*n[a+axis]+u*n[b+axis]+v*n[c+axis];
        if(front)nearNormals[3*k+axis]=value;
        if(back)farNormals[3*k+axis]=value;
      }
      if(front)nearDepth[k]=z;
      if(back)farDepth[k]=z;
    }
  }
  function makeLayer(depth,normals,back){
    const pixels=new Uint16Array(count);
    for(let i=0;i<count;i++) if(Number.isFinite(depth[i])){
      const z=depth[i],dx=3,dy=3*width;
      // Opposite samples cancel on a sloping flat face. A concave fold retains
      // a positive difference where light is occluded by the adjoining glass.
      const pair=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?(a+b-2*z):0;
      const surround=pair(depth[i-dx],depth[i+dx])+pair(depth[i-dy],depth[i+dy]);
      const crease=clamp((back?-surround:surround)*4.5);
      pixels[i]=shade(normals[3*i],normals[3*i+1],normals[3*i+2],back,nearDepth[i]-farDepth[i],crease);
    }
    return {pixels,width,height,left,top};
  }
  return {near:makeLayer(nearDepth,nearNormals,false),far:makeLayer(farDepth,farNormals,true)};
}
export function projectSculpture(shape,roll,nod){
  const mesh=getGlassMesh(shape);
  if(!mesh)return null;
  const key=shape+'/'+Math.round(roll*240)+'/'+Math.round(nod*240);
  if(cache.has(key))return cache.get(key);
  const picture=rasterize(mesh,roll,nod);
  if(cache.size>=8)cache.delete(cache.keys().next().value);
  cache.set(key,picture);
  return picture;
}
function glassCanvas(layer,doc){
  if(layer.canvas)return layer.canvas;
  const canvas=doc?.createElement?.('canvas');
  if(!canvas)return null;
  canvas.width=layer.width;canvas.height=layer.height;
  const dc=canvas.getContext('2d');
  if(!dc)return null;
  const image=dc.createImageData(layer.width,layer.height);
  for(let i=0;i<layer.pixels.length;i++){
    const code=layer.pixels[i],offset=4*i;
    image.data[offset]=palette[code*3];image.data[offset+1]=palette[code*3+1];
    image.data[offset+2]=palette[code*3+2];image.data[offset+3]=opacity[code];
  }
  dc.putImageData(image,0,0);layer.canvas=canvas;
  return canvas;
}
export function paintSculpture(ctx,layer){
  const canvas=glassCanvas(layer,ctx.canvas.ownerDocument);
  if(!canvas)return;
  ctx.save();ctx.scale(1,-1);
  ctx.drawImage(canvas,layer.left,-layer.top,layer.width/pixelsPerUnit,layer.height/pixelsPerUnit);
  ctx.restore();
}
export function sculptureImage(layer,doc){
  if(layer.markup)return layer.markup;
  try {
    const url=glassCanvas(layer,doc)?.toDataURL();
    if(url?.startsWith('data:image/')){
      layer.markup='<image transform="scale(1 -1)" x="'+layer.left+'" y="'+(-layer.top)+'" width="'+layer.width/pixelsPerUnit+'" height="'+layer.height/pixelsPerUnit+'" href="'+url+'"/>';
      return layer.markup;
    }
  } catch { /* Some privacy modes disable bitmap export. Use SVG color runs. */ }
  const paths=Array.from({length:palette.length/3},()=>[]);
  const {width,height,pixels}=layer;
  for(let y=0;y<height;y++){
    for(let x=0;x<width;){
      const start=x,code=pixels[y*width+x++];
      while(x<width && pixels[y*width+x]===code)x++;
      if(code)paths[code].push('M'+start+' '+(y+.5)+'h'+(x-start));
    }
  }
  const paint=paths.map((runs,code)=>{
    if(!runs.length)return '';
    const rgb=palette.subarray(code*3,code*3+3).join(',');
    return '<path d="'+runs.join('')+'" stroke="rgb('+rgb+')" stroke-opacity="'+(opacity[code]/255).toFixed(3)+'"/>';
  });
  layer.markup='<g transform="translate('+layer.left+' '+layer.top+') scale('+1/pixelsPerUnit+' '+(-1/pixelsPerUnit)+')" fill="none" stroke-width="1" shape-rendering="crispEdges">'+paint.join('')+'</g>';
  return layer.markup;
}
