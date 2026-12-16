import {expect, json} from './http.js';
import {campusDay} from './ink.js';
import {boardId} from './marks.js';

// Include these statements in the same transaction as the activity itself.
// Excerpts and attribution always come from the live records, never a copy.
export function registrationEvent(db, time, memberId) {
  return db.prepare("INSERT INTO wall_events(sort_at,type,member_id) VALUES(?,'registration',?)")
    .bind(time,memberId);
}

export function postEvent(db, time, memberId, post) {
  return db.prepare("INSERT INTO wall_events(sort_at,type,member_id,board,post_id) VALUES(?,'post',?,?,?)")
    .bind(time,memberId,post.board,post.id);
}

export function commentEvent(db, time, commentId) {
  // When a submission key is replayed the proposed comment UUID was never
  // inserted, so this statement also writes no event.
  return db.prepare(`INSERT INTO wall_events(sort_at,type,member_id,board,post_id,comment_id)
    SELECT ?,'comment',c.member_id,p.board,p.id,c.id FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.id=? AND p.body<>''`).bind(time,commentId);
}

export function teamEvent(db, time, memberId, action, teamName) {
  return db.prepare("INSERT INTO wall_events(sort_at,type,member_id,action,team_name) VALUES(?,'team',?,?,?)")
    .bind(time,memberId,action,teamName);
}

export async function timeline(db, params) {
  const type=params.get('type') || 'all';
  const board=params.get('board') || 'all';
  const limit=Number(params.get('limit') ?? 50);
  expect(['all','registration','post','comment','team'].includes(type),400,'Choose an event type.');
  expect(Number.isInteger(limit) && limit>=1 && limit<=100,400,'Choose 1–100 events per page.');
  const filters=[], args=[];
  if(type!=='all'){filters.push('e.type=?');args.push(type);}
  if(board!=='all'){filters.push('e.board=?');args.push(boardId(board));}
  if(params.has('before')) {
    const cursor=params.get('before');
    const [time,id]=cursor.split(':').map(Number);
    expect(/^\d{1,16}:\d{1,16}$/.test(cursor) && Number.isSafeInteger(time) && Number.isSafeInteger(id) && id>0,
      400,'Invalid timeline cursor.');
    filters.push('(e.sort_at,e.id)<(?,?)');
    args.push(time,id);
  }
  const where=filters.length ? 'WHERE '+filters.join(' AND ') : '';
  const [page,teamStart]=await Promise.all([
    db.prepare(`SELECT e.id,e.sort_at,e.legacy_day,e.type,e.member_id AS memberId,m.name,
      e.board,e.post_id AS postId,p.sequence AS postSequence,e.action,e.team_name AS teamName,
      CASE WHEN p.ink_tool='image' OR json_extract(p.body,'$.content.mediaType') LIKE 'image/%'
        THEN 'image' ELSE json_extract(p.body,'$.kind') END AS kind,
      substr(CASE WHEN e.type='comment' THEN c.text ELSE
        coalesce(json_extract(p.body,'$.content.text'),json_extract(p.body,'$.content.name')) END,1,160) AS excerpt
      FROM wall_events e JOIN members m ON m.id=e.member_id
      LEFT JOIN posts p ON p.id=e.post_id AND p.body<>''
      LEFT JOIN comments c ON c.id=e.comment_id
      ${where} ORDER BY e.sort_at DESC,e.id DESC LIMIT ?`).bind(...args,limit+1).all(),
    db.prepare('SELECT started_at FROM reporting_start WHERE id=2').first('started_at')
  ]);
  const rows=page.results.slice(0,limit);
  const last=rows.at(-1);
  const next=page.results.length>limit ? last.sort_at+':'+last.id : null;
  const events=rows.map(({sort_at,legacy_day,...item})=>{
    const date=new Date(sort_at);
    return {...item,day:legacy_day ?? campusDay(date),at:legacy_day==null ? date.toISOString() : null};
  });
  return json({events,next,teamSince:new Date(teamStart).toISOString()});
}
