import { expect, json } from './http.js';
import {directoryInk} from './admin.js';

export function creditActivity(db,day,id,active=1,posts=0,ink=0) {
  return db.prepare(`INSERT INTO member_daily(day,member_id,active,posts,ink) VALUES(?,?,?,?,?)
    ON CONFLICT(day,member_id) DO UPDATE SET active=max(active,excluded.active),
    posts=posts+excluded.posts,ink=ink+excluded.ink`).bind(day,id,active,posts,ink);
}

export async function activityReport(db, url, today, adminId) {
  const span = Number(url.searchParams.get('days') || 7);
  expect([1,7,30].includes(span),400,'Choose 1, 7 or 30 days.');
  const term = (url.searchParams.get('q') || '').trim();
  expect(term.length<=254,400,'Use a shorter search.');
  const after = url.searchParams.get('after') || '';
  const sort = url.searchParams.get('sort') || 'id';
  const orders = {id:'m.id',ink:'ink DESC, m.id',posts:'posts DESC, m.id',recent:'lastActive DESC, m.id',joined:'m.joined_day DESC, m.id',name:'m.name COLLATE NOCASE, m.id'};
  const page = Number(url.searchParams.get('page') || 1);
  expect(Object.hasOwn(orders,sort) && Number.isSafeInteger(page) && page >= 1 && page <= 1000000 &&
    after.length <= 64 && (!after || (sort === 'id' && page === 1)),400,'Invalid member page.');
  const first = today-span+1;
  const match = `(instr(lower(m.name),lower(?))>0 OR instr(m.id,lower(?))=1 OR coalesce(i.email,m.email)=lower(?))`;
  const [overview,coverage,history,signups,period,matched,rows] = await Promise.all([
    db.prepare(`SELECT (SELECT count(*) FROM members) AS total,
      (SELECT count(*) FROM members WHERE joined_day=?) AS newToday,
      (SELECT count(*) FROM member_daily WHERE day=? AND active=1) AS activeToday,
      (SELECT coalesce(sum(ink),0) FROM member_daily WHERE day=?) AS inkToday`).bind(today,today,today).first(),
    db.prepare('SELECT started_at FROM reporting_start WHERE id=1').first('started_at'),
    db.prepare(`SELECT day,sum(active) AS active,sum(ink) AS ink,sum(posts) AS posts FROM member_daily
      WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`).bind(first,today).all(),
    db.prepare('SELECT joined_day AS day,count(*) AS signups FROM members WHERE joined_day BETWEEN ? AND ? GROUP BY joined_day').bind(first,today).all(),
    db.prepare(`SELECT count(DISTINCT CASE WHEN active=1 THEN member_id END) AS active,
      coalesce(sum(ink),0) AS ink,coalesce(sum(posts),0) AS posts FROM member_daily WHERE day BETWEEN ? AND ?`).bind(first,today).first(),
    db.prepare(`SELECT count(*) FROM members m LEFT JOIN email_identities i ON i.member_id=m.id WHERE ${match}`).bind(term,term,term).first('count(*)'),
    db.prepare(`SELECT m.id,m.name,m.joined_day AS joined,coalesce(sum(d.ink),0) AS ink,
      coalesce(sum(d.posts),0) AS posts,coalesce(sum(d.active),0) AS activeDays,
      (SELECT max(day) FROM member_daily WHERE member_id=m.id AND active=1) AS lastActive
      FROM members m LEFT JOIN member_daily d ON d.member_id=m.id AND d.day BETWEEN ? AND ?
      LEFT JOIN email_identities i ON i.member_id=m.id
      WHERE m.id>? AND ${match}
      GROUP BY m.id ORDER BY ${orders[sort]} LIMIT 31 OFFSET ?`).bind(first,today,after,term,term,term,(page-1)*30).all()
  ]);
  // Only materialize and roll the wallets on this page, in one indexed read.
  const members=await directoryInk(db,adminId,today,rows.results.slice(0,30));
  const hasMore = rows.results.length>30;
  return json({today,span,overview,coverage,history:history.results,signups:signups.results,members,
    period:{...period,newMembers:signups.results.reduce((n,day)=>n+day.signups,0)},
    matched,page,hasMore,next:sort==='id' && hasMore ? members.at(-1).id : null});
}

export async function moderationPosts(db,url) {
  const before=Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
  const id=url.searchParams.get('member') || '';
  expect(Number.isSafeInteger(before) && before>0 && id.length<=64,400,'Invalid page.');
  const rows=await db.prepare(`SELECT p.id,p.sequence,p.board,m.id AS memberId,m.name,
      json_extract(p.body,'$.kind') AS kind,json_extract(p.body,'$.createdAt') AS posted,
      json_extract(p.body,'$.content.mediaType') AS mediaType,
      substr(coalesce(json_extract(p.body,'$.content.text'),json_extract(p.body,'$.content.name'),''),1,120) AS excerpt
      FROM posts p JOIN members m ON m.id=p.member_id
      WHERE p.body<>'' AND p.sequence<? AND (?='' OR p.member_id=?) ORDER BY p.sequence DESC LIMIT 16`)
    .bind(before,id,id).all();
  const posts=rows.results.slice(0,15);
  return json({posts,next:rows.results.length>15 ? posts.at(-1).sequence : null});
}
