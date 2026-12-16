export const UPLOAD_EXTENSIONS = Object.freeze({
  'application/pdf':'pdf', 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp'
});
export const UPLOAD_ACCEPT = 'application/pdf,image/webp,image/png,image/jpeg,.pdf,.webp,.png,.jpg,.jpeg';

export function sniffUploadType(bytes) {
  const has=(offset,signature)=>signature.every((value,index)=>bytes[offset+index]===value);
  if (has(0,[0x25,0x50,0x44,0x46,0x2d])) return 'application/pdf';
  if (has(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])) return 'image/png';
  if (has(0,[0xff,0xd8,0xff])) return 'image/jpeg';
  if (has(0,[0x52,0x49,0x46,0x46]) && has(8,[0x57,0x45,0x42,0x50,0x56,0x50,0x38])
    && [0x20,0x4c,0x58].includes(bytes[15])) return 'image/webp';
  return null;
}

export const isWallImage = type => Object.hasOwn(UPLOAD_EXTENSIONS,type) && type!=='application/pdf';

export function uploadSizeLabel(kib) {
  return kib % 1024 === 0 ? (kib/1024)+' MB' : kib.toLocaleString('en-US')+' KiB';
}
