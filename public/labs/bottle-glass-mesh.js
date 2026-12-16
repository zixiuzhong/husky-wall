// Decode one selected sculpture on demand. The cavity and open lip are part of
// this same surface; the only additional renderable geometry is the liquid.
import {glassMeshData} from './glass-mesh-data.js';

const decoded = new Map();

export function getGlassMesh(shape) {
  if (!Object.hasOwn(glassMeshData,shape)) return null;
  if (decoded.has(shape)) return decoded.get(shape);
  const [vertices,length,encoded]=glassMeshData[shape];
  const bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0));
  const view=new DataView(bytes.buffer);
  const positions=new Float32Array(vertices*3), normals=new Float32Array(vertices*3);
  for (let i=0;i<vertices;i++) {
    for(let axis=0;axis<3;axis++)positions[i*3+axis]=view.getInt16((axis*vertices+i)*2,true)/32760;
    const ox=view.getInt8(6*vertices+i)/127, oy=view.getInt8(7*vertices+i)/127;
    const z=1-Math.abs(ox)-Math.abs(oy);
    const x=z<0?(1-Math.abs(oy))*(ox<0?-1:1):ox;
    const y=z<0?(1-Math.abs(ox))*(oy<0?-1:1):oy;
    const m=Math.hypot(x,y,z);
    normals[i*3]=x/m;normals[i*3+1]=y/m;normals[i*3+2]=z/m;
  }
  const indices=new Uint16Array(length);
  let offset=vertices*8, previous=0;
  for(let i=0;i<length;i++) {
    let word=0,shift=0,byte;
    do {
      byte=bytes[offset++];word|=(byte&127)<<shift;shift+=7;
    } while(byte&128);
    previous+=(word>>>1)^-(word&1);
    indices[i]=previous;
  }
  const mesh={positions,normals,indices};
  decoded.set(shape,mesh);
  return mesh;
}
