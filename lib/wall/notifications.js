import {attributedPosts,attributedMark} from './post-read.js';
import {expect,json} from './http.js';

export async function unreadCommentCount(db,id) {
  const row=await db.prepare('SELECT count(*) AS total FROM comments WHERE notify_to=? AND notification_read=0').bind(id).first();
  return row.total;
}

export async function listNotifications(db,id,params) {
  const before=Number(params.get('before') ?? Number.MAX_SAFE_INTEGER),limit=Number(params.get('limit') ?? 20);
  expect(Number.isSafeInteger(before) && before>0,400,'Invalid notification cursor.');
  expect(Number.isInteger(limit) && limit>0 && limit<=50,400,'Request 1–50 notifications per page.');
  const {results}=await db.prepare(`SELECT c.sequence,c.post_id AS postId,p.board,c.member_id AS authorId,m.name AS authorName,
    substr(c.text,1,160) AS excerpt,c.created_at AS createdAt,c.notification_read AS seen
    FROM comments c JOIN posts p ON p.id=c.post_id JOIN members m ON m.id=c.member_id
    WHERE c.notify_to=? AND c.sequence<? AND p.body<>'' ORDER BY c.sequence DESC LIMIT ?`).bind(id,before,limit+1).all();
  const rows=results.slice(0,limit).map(({seen,...row})=>({...row,unread:!seen}));
  return json({memberId:id,items:rows,nextCursor:results.length>limit ? rows.at(-1).sequence : null});
}

export async function notificationPost(db,id,sequence) {
  expect(Number.isSafeInteger(sequence) && sequence>0,404,'This notification is no longer available.');
  const row=await db.prepare(attributedPosts+` JOIN comments c ON c.post_id=p.id
    WHERE c.notify_to=? AND c.sequence=? AND p.body<>''`).bind(id,sequence).first();
  expect(row,404,'This notification is no longer available.');
  return json({memberId:id,post:attributedMark(row)});
}

export async function readNotifications(db,id,input) {
  expect(input.expectedMemberId===id,409,'Your account changed. Reopen your notifications.');
  const {postId,from,through}=input;
  expect(typeof postId==='string' && postId.length<=64 && Number.isSafeInteger(from) && from>0 &&
    Number.isSafeInteger(through) && through>=from,400,'Choose a valid comment range.');
  await db.prepare(`UPDATE comments SET notification_read=1 WHERE notify_to=? AND post_id=?
    AND sequence BETWEEN ? AND ? AND notification_read=0`).bind(id,postId,from,through).run();
  return json({memberId:id,unreadComments:await unreadCommentCount(db,id)});
}
