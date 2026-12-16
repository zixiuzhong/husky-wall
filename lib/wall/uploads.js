import { sniffUploadType, UPLOAD_EXTENSIONS, isWallImage, uploadSizeLabel } from '../../public/wall-upload-format.js';
import { normalizeLimits } from '../../public/ink-limits.js';
import { readPublishedSetting } from './lab-settings.js';
import { digest } from './auth.js';
import { expect, json, readBytes } from './http.js';

const imageTypes = new Map(Object.entries(UPLOAD_EXTENSIONS).filter(([type])=>type.startsWith('image/'))
  .map(([type,extension])=>[extension,type]));

// Original PDFs keep their member-scoped content hash. An image suffix records
// the MIME verified at upload, so old posts, keys and file rows need no migration.
export function storedUploadType(id) {
  const match = /^([a-f0-9]{64})(?:\.([a-z]+))?$/.exec(id);
  if (!match) return null;
  return match[2] ? imageTypes.get(match[2]) || null : 'application/pdf';
}

export async function upload(db, bucket, request, id) {
  const expected = request.headers.get('x-wall-expected-member');
  expect(expected === null || expected === id, 409, 'Your wall account changed. Select your file again.');
  expect(bucket, 503, 'File storage is unavailable.');
  const declared = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  expect(Object.hasOwn(UPLOAD_EXTENSIONS,declared),415,'Choose a PDF, WebP, PNG or JPEG file.');
  const limits = normalizeLimits(await readPublishedSetting(db,'limits'));
  const bytes = await readBytes(request, limits.pdfMaxKiB*1024, 'Files must be '+uploadSizeLabel(limits.pdfMaxKiB)+' or smaller.');
  const mediaType = sniffUploadType(bytes);
  expect(mediaType,400,'This file could not be recognized as a PDF, WebP, PNG or JPEG.');
  expect(mediaType===declared,415,'The file contents do not match the selected file type.');
  const hash = await digest(id + '/' + await digest(bytes));
  const fileId = mediaType==='application/pdf' ? hash : hash+'.'+UPLOAD_EXTENSIONS[mediaType];
  const stored = await db.prepare('SELECT id FROM files WHERE id = ?').bind(fileId).first();
  if (!stored) {
    await bucket.put(fileId,bytes,{httpMetadata:{contentType:mediaType}});
    await db.prepare('INSERT OR IGNORE INTO files(id, member_id, bytes) VALUES(?, ?, ?)').bind(fileId,id,bytes.byteLength).run();
  }
  return json({id:fileId,url:'/api/files/'+fileId,bytes:bytes.byteLength,mediaType});
}

export async function uploadPreview(db,bucket,request,memberId,fileId) {
  const expected=request.headers.get('x-wall-expected-member');
  expect(!expected || expected===memberId,409,'Your wall account changed. Select your file again.');
  expect(bucket,503,'File storage is unavailable.');
  expect(storedUploadType(fileId),404,'File not found.');
  const owner=await db.prepare('SELECT member_id FROM files WHERE id=?').bind(fileId).first();
  expect(owner?.member_id===memberId,404,'File not found.');
  const bytes=await readBytes(request,256*1024,'The wall preview is too large.');
  const type=sniffUploadType(bytes);
  expect(isWallImage(type) && type===request.headers.get('content-type'),415,'Choose an image for the wall preview.');
  // Store immutable thumbnail bytes first. A single row chooses a stable first
  // preview even when two tabs upload this same document at the same time.
  const key=fileId+'/preview';
  const exists=await db.prepare('SELECT 1 FROM files WHERE id GLOB ? LIMIT 1').bind(key+'/*').first();
  if (exists) return json({ready:true});
  const hash=await digest(bytes);
  await bucket.put(key+'/'+hash,bytes,{httpMetadata:{contentType:type}});
  await db.prepare('INSERT OR IGNORE INTO files(id,member_id,bytes) VALUES(?,?,?)')
    .bind(key+'/'+hash,memberId,bytes.byteLength).run();
  return json({ready:true});
}

export async function download(db, bucket, fileId, session) {
  const preview=fileId.endsWith('/preview');
  if (preview) fileId=fileId.slice(0,-8);
  let mediaType = storedUploadType(fileId);
  expect(mediaType,404,'File not found.');
  expect(bucket,503,'File storage is unavailable.');
  const file = await db.prepare('SELECT member_id, bytes, EXISTS(SELECT 1 FROM posts WHERE file_id = files.id) AS published FROM files WHERE id = ?')
    .bind(fileId).first();
  expect(file && (file.published || file.member_id===session?.id),404,'File not found.');
  let key=fileId, size=file.bytes;
  if (preview) {
    const row=await db.prepare("SELECT id,bytes FROM files WHERE id GLOB ? ORDER BY rowid LIMIT 1").bind(fileId+'/preview/*').first();
    expect(row,404,'Preview not found.');
    key=row.id;size=row.bytes;
  }
  const object = await bucket.get(key);
  if (preview) mediaType=object?.httpMetadata?.contentType || 'image/webp';
  expect(object,404,'File not found.');
  return new Response(object.body,{headers:{
    'content-type':mediaType,'content-disposition':'inline; filename="wall-post.'+UPLOAD_EXTENSIONS[mediaType]+'"',
    'cache-control':'private, no-store','content-length':String(size),
    'content-security-policy':'sandbox','x-content-type-options':'nosniff',
  }});
}
