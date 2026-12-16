import {expect, json} from './http.js';
import {commentEvent} from './timeline.js';

// D1 stores at most 2,000,000 bytes in one row. The five UUIDs, timestamp,
// SQLite record header and integer sequence fit in the reserved 256 bytes.
export const commentRowBytes = 2_000_000;
export const commentSizeError = 'This comment exceeds the database’s 2 MB storage or request limit.';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const selectComments = `SELECT c.id, c.sequence, c.post_id AS postId, c.member_id AS authorId, m.name AS authorName,
  c.text, c.created_at AS createdAt FROM comments c JOIN members m ON m.id = c.member_id`;

async function publishedPost(db, id) {
  expect(uuid.test(id), 404, 'Post not found.');
  const row=await db.prepare(`SELECT p.id,p.member_id AS authorId,m.name AS authorName
    FROM posts p JOIN members m ON m.id=p.member_id WHERE p.id=? AND p.body<>''`).bind(id.toLowerCase()).first();
  expect(row,404,'Post not found.');
  return row;
}

export async function listComments(db, id, params) {
  const {id:post,authorId,authorName}=await publishedPost(db,id);
  const attribution=params.get('includePostAuthor')==='1' ? {postAuthor:{id:authorId,name:authorName}} : {};
  const keys=['after','from','before'].filter(key=>params.has(key));
  const direction=keys[0] || 'after', cursor=Number(params.get(direction) ?? 0), limit=Number(params.get('limit') ?? 40);
  expect(keys.length<=1 && Number.isSafeInteger(cursor) && cursor>=(direction==='after' ? 0 : 1),400,'Invalid comment cursor.');
  expect(Number.isInteger(limit) && limit>=1 && limit<=100,400,'Request 1–100 comments per page.');
  const reverse=direction==='before';
  const comparison=reverse ? '<' : direction==='from' ? '>=' : '>';
  const sizes=await db.prepare(`SELECT sequence,length(CAST(text AS BLOB)) AS bytes FROM comments
    WHERE post_id=? AND sequence ${comparison} ? ORDER BY sequence ${reverse ? 'DESC' : 'ASC'} LIMIT ?`).bind(post,cursor,limit+1).all();
  const window=sizes.results;
  let count=0,bytes=0;
  // Bound the response even when individual comments approach the D1 row limit.
  while (count<Math.min(limit,window.length) && bytes+window[count].bytes<=commentRowBytes) {
    bytes+=window[count].bytes;count++;
  }
  const anchored=direction!=='after';
  if (!count) return json({...attribution,comments:[],nextCursor:null,...(anchored ? {previousCursor:null} : {})});
  const first=window[reverse ? count-1 : 0].sequence,last=window[reverse ? 0 : count-1].sequence;
  const {results}=await db.prepare(selectComments+' WHERE c.post_id=? AND c.sequence BETWEEN ? AND ? ORDER BY c.sequence')
    .bind(post,first,last).all();
  const hasEarlier=reverse ? count<window.length : anchored &&
    await db.prepare('SELECT 1 FROM comments WHERE post_id=? AND sequence<? LIMIT 1').bind(post,first).first();
  return json({...attribution,comments:results,nextCursor:!reverse && count<window.length ? last : null,
    ...(anchored ? {previousCursor:hasEarlier ? first : null} : {})});
}

export async function addComment(db, id, memberId, input, time) {
  expect(input.expectedMemberId === undefined || input.expectedMemberId === memberId, 409,
    'Your wall account changed. Reopen the comments to post from your current account.');
  const {id:post}=await publishedPost(db,id);
  expect(typeof input.requestId === 'string' && uuid.test(input.requestId), 400, 'This comment needs a request ID.');
  const key = input.requestId.toLowerCase(), text = input.text;
  expect(typeof text === 'string' && text.trim().length > 0, 400, 'Write a comment first.');
  expect(new TextEncoder().encode(text).byteLength <= commentRowBytes - 256, 413, commentSizeError);
  expect(!text.includes('\0') && text.isWellFormed(), 400, 'This comment contains an invalid text character.');

  // The unique submission key makes simultaneous retries safe without touching
  // either the writer's wallet or any shared tank.
  const commentId=crypto.randomUUID();
  const insert=db.prepare(`INSERT INTO comments(id, post_id, member_id, request_id, text, created_at, notify_to)
    SELECT ?, id, ?, ?, ?, ?, NULLIF(member_id, ?) FROM posts WHERE id = ? AND body <> ''
    ON CONFLICT(post_id, member_id, request_id) DO NOTHING`)
    .bind(commentId, memberId, key, text, new Date(time).toISOString(), memberId, post);
  await db.batch([insert,commentEvent(db,time,commentId)]);
  const comment = await db.prepare(selectComments + ' WHERE c.post_id = ? AND c.member_id = ? AND c.request_id = ?')
    .bind(post, memberId, key).first();
  expect(comment, 404, 'Post not found.');
  expect(comment.text === text, 409, 'This request ID already belongs to a different comment.');
  return json({comment});
}
