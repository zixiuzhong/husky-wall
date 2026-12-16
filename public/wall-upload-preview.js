// Decode the file once for both the editable draft and the saved wall thumbnail.
export async function readImagePreview(file, mediaType) {
  const url=URL.createObjectURL(file.slice(0,file.size,mediaType));
  try {
    const image=new Image();
    image.decoding='async';
    image.src=url;
    await image.decode();
    const w=image.naturalWidth,h=image.naturalHeight;
    if (!w || !h) throw new Error('Image has no dimensions.');
    const scale=Math.min(1,2048/Math.max(w,h));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*scale));
    canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return {canvas,ratio:w/h};
  } finally { URL.revokeObjectURL(url); }
}

// The original multipage document or animated image is kept for the reader.
// The wall only needs a lightweight, transparent first frame.
const previews=new WeakMap();
export const uploadThumbnailFor=file=>previews.get(file);

function encoded(canvas,type,quality) {
  return new Promise(resolve=>{
    try { canvas.toBlob(resolve,type,quality); }
    catch { resolve(null); }
  });
}
function smallerCanvas(canvas,edge) {
  const factor=Math.min(1,edge/Math.max(canvas.width,canvas.height));
  if (factor===1) return canvas;
  const small=document.createElement('canvas');
  small.width=Math.max(1,Math.round(canvas.width*factor));
  small.height=Math.max(1,Math.round(canvas.height*factor));
  const ctx=small.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(canvas,0,0,small.width,small.height);
  return small;
}
export async function staticImage(file,type) {
  if (type==='image/jpeg') return true;
  const header=new Uint8Array(await file.slice(0,65536).arrayBuffer());
  if (type==='image/webp') return String.fromCharCode(...header.slice(12,16))!=='VP8X' || !(header[20]&2);
  if (type!=='image/png') return false;
  const data=new DataView(header.buffer);
  for (let at=8;at+8<=header.length;) {
    const tag=String.fromCharCode(...header.slice(at+4,at+8));
    if (tag==='acTL') return false;
    if (tag==='IDAT') return true;
    at+=12+data.getUint32(at);
  }
  return false;
}
export async function prepareWallUpload(source,type,canvas) {
  let file=source,mediaType=type;
  if (!canvas?.toBlob) return {file,mediaType};
  if (source.size>1024*1024 && type.startsWith('image/') && await staticImage(source,type)) {
    const photo=type==='image/jpeg';
    const compact=await encoded(canvas,photo?'image/jpeg':'image/webp',.88);
    if (compact && compact.size>0 && compact.size<source.size*.88) {
      mediaType=compact.type;
      const ext={'image/webp':'webp','image/png':'png','image/jpeg':'jpg'}[mediaType];
      if (ext) file=new File([compact],source.name.replace(/\.[^.]*$/,'')+'.'+ext,{type:mediaType,lastModified:source.lastModified});
      else mediaType=type;
    }
  }
  if (mediaType==='application/pdf' || file.size>128*1024) {
    for (const edge of [800,512,256]) {
      const thumb=await encoded(smallerCanvas(canvas,edge),'image/webp',.78);
      if (thumb?.size && thumb.size<=256*1024 && ['image/png','image/webp','image/jpeg'].includes(thumb.type)) {
        previews.set(file,thumb);
        break;
      }
    }
  }
  return {file,mediaType};
}
