import {attributedPosts,attributedMark} from './post-read.js';
import {expect, json} from './http.js';

const isDrawing = "json_extract(nullif(body, ''), '$.kind') = 'draw'";
const pageSize = 8;
const pageBytes = 512 * 1024;

export async function memberDrawings(db, memberId, params) {
  const before = Number(params.get('before') ?? Number.MAX_SAFE_INTEGER);
  expect(Number.isSafeInteger(before) && before > 0, 400, 'Invalid drawing history cursor.');
  const sizes = await db.prepare(`SELECT sequence, length(CAST(body AS BLOB)) AS bytes FROM posts
    WHERE member_id = ? AND ${isDrawing} AND sequence < ? ORDER BY sequence DESC LIMIT ?`)
    .bind(memberId,before,pageSize+1).all();

  // Fetch full strokes only for the bounded page. Even the largest individual
  // submission gets its own page so it can always be opened again.
  let bytes = 0, count = 0, oldest = before;
  for (const item of sizes.results) {
    if (count === pageSize || (count > 0 && bytes + item.bytes > pageBytes)) break;
    bytes += item.bytes;
    oldest = item.sequence;
    count++;
  }
  if (!count) return json({memberId, drawings:[], next:null});
  const rows = await db.prepare(attributedPosts+` WHERE p.member_id = ? AND ${isDrawing} AND sequence >= ? AND sequence < ? ORDER BY sequence DESC`)
    .bind(memberId,oldest,before).all();
  return json({memberId, drawings:rows.results.map(attributedMark), next:count < sizes.results.length ? oldest : null});
}

export async function memberDrawing(db, memberId, postId) {
  const row = await db.prepare(attributedPosts+` WHERE p.id = ? AND p.member_id = ? AND ${isDrawing}`)
    .bind(postId,memberId).first();
  expect(row,404,'This drawing is no longer in your library.');
  return json({memberId,drawing:attributedMark(row)});
}
