import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi } from '../lib/wall/service.js';
import { credential, newSession } from '../lib/wall/auth.js';
import { campusDay, freshWallet, checkInPreview } from '../lib/wall/ink.js';

const adminEmail = 'owner@example.test';
const onePixelWebp = Buffer.from('UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoBAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=','base64');

// Exercise the actual SQL with SQLite transactions and an in-memory R2 bucket.
function testSite(ownerEmail, teamTransport) {
  const sql = new DatabaseSync(':memory:');
  const migrations = new URL('../drizzle/', import.meta.url);
  for (const file of readdirSync(migrations).filter(file => file.endsWith('.sql')).sort())
    sql.exec(readFileSync(new URL(file, migrations), 'utf8'));
  function statement(query, params = []) {
    const raw = sql.prepare(query);
    return {
      bind: (...p) => statement(query, p),
      async first(column) { const row = raw.get(...params); return column ? row?.[column] ?? null : row ?? null; },
      async all() { return {results: raw.all(...params)}; },
      execute() { const result = raw.run(...params); return {meta: {changes: result.changes, last_row_id: Number(result.lastInsertRowid)}}; },
      async run() { return this.execute(); },
    };
  }
  const objects = new Map();
  const env = {
    WALL_OWNER_EMAIL: ownerEmail,
    WALL_OTP_SECRET: crypto.randomUUID(),
    DB: {prepare: statement, async batch(queries) {
      sql.exec('BEGIN');
      try { const result = queries.map(q => q.execute()); sql.exec('COMMIT'); return result; }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    }},
    BUCKET: {async get(key) { return {body: objects.get(key)}; }, async put(key, bytes) { objects.set(key, bytes); }},
  };
  const inbox = new Map();
  const teamEmails = [];
  const transport = async (env, message) => {
    if (message.type === 'team-invite') {
      teamEmails.push(message);
      if (teamTransport) await teamTransport(env,message);
    } else inbox.set(message.email,message.code);
  };
  async function call(path, data, session, day = 1, _legacyVisitor, extraHeaders = {}) {
    const isFile = data instanceof Uint8Array;
    const response = await handleApi(new Request('https://campus.example/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {'content-type': isFile ? 'application/pdf' : 'application/json', cookie: session || '', ...extraHeaders},
      body: data === undefined ? undefined : isFile ? data : JSON.stringify(data),
    }), env, new Date(Date.UTC(2026, 10, day, 16)), transport);
    const mediaType = response.headers.get('content-type') || '';
    const body = mediaType.includes('json') ? await response.json() :
      mediaType.startsWith('image/') ? new Uint8Array(await response.arrayBuffer()) : await response.text();
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
    return {body, status: response.status, cookie, headers:response.headers};
  }
  async function proof(email, day = 1) {
    const sent = await call('auth/request-code',{email},null,day);
    assert.equal(sent.status,200,JSON.stringify(sent.body));
    return call('auth/verify-code',{email,code:inbox.get(email.toLowerCase())},sent.cookie,day);
  }
  async function register(email, name, inviteCode) {
    const verified = await proof(email);
    assert.equal(verified.body.needsProfile,true,JSON.stringify(verified.body));
    const response = await call('auth/finish',{email,name,inviteCode},verified.cookie);
    assert.equal(response.status,200,JSON.stringify(response.body));
    return {session:response.cookie,user:response.body.user};
  }
  async function legacy(email, name, visitor) {
    const id=crypto.randomUUID(), secret=await credential('original-password'), invite=crypto.randomUUID();
    const wallet=freshWallet(campusDay(new Date(Date.UTC(2026,10,1,16))));
    wallet.spent=7;
    if(visitor) wallet.ownerInk={mode:'limited', cap:37, spent:4, revision:1};
    sql.prepare('INSERT INTO members(id,email,name,credential,invite_code,wallet) VALUES(?,?,?,?,?,?)')
      .run(id,email,name,secret,invite,JSON.stringify(wallet));
    if(visitor) sql.prepare('INSERT INTO owner_link(slot,provider_id,member_id) VALUES(1,?,?)').run(visitor.userId,id);
    const old=await newSession();
    sql.prepare('INSERT INTO sessions(digest,member_id,expires) VALUES(?,?,?)').run(old.digest,id,old.expires);
    return {id,session:'neu_wall_session='+old.token};
  }
  return {call, register, proof, legacy, sql, inbox, teamEmails};

}
// A single DM Sans X covers .147 em². Size the fixture to spend the
// specified building-wall budget at 120 reference pixels per Ink.
function textMark(buildingInk, board='main') {
  const size=Math.sqrt((120*buildingInk-6)/.147)/1000;
  return {kind:'text',board,requestId:crypto.randomUUID(),x:.5,y:.5,w:.55,h:.60,boardAspect:1.6,rotation:5,
    content:{text:'X',color:'#111111',size,font:'sans'}};
}

test('bottles use consecutive Boston visits without check-in and stay equipped after a gap or another sign-in',async()=>{
  const {call,register,proof}=testSite();
  const {user,session}=await register('bottles@example.org','Visitor');
  const equip=(bottleId,day=1,expectedMemberId=user.id)=>call('bottles/equip',{bottleId,expectedMemberId},session,day);
  assert.deepEqual(user.bottles,{equipped:'flask',usage:{draw:0,text:0,pdf:0},loginDays:1,bestLoginStreak:1,unlocked:['flask']});
  assert.equal((await call('bottles/equip',{bottleId:'well',expectedMemberId:user.id})).status,401);
  assert.equal((await equip('well')).status,403);
  assert.equal((await equip('flask',1,'stale-account')).status,409);
  assert.equal((await equip('__proto__')).status,400);
  for (let day=2;day<=7;day++) {
    const visits=await Promise.all([1,2].map(()=>call('me',undefined,session,day)));
    assert.ok(visits.every(({body})=>body.user.bottles.loginDays===day && !body.user.checkedIn));
    if (day===3) assert.equal((await equip('well',day)).body.user.bottles.equipped,'well');
  }
  assert.equal((await equip('bulb',7)).body.user.bottles.equipped,'bulb');
  await call('logout',{},session,7);
  const returning=(await proof('bottles@example.org',10)).body.user;
  assert.equal(returning.bottles.equipped,'bulb');
  assert.deepEqual([returning.bottles.loginDays,returning.bottles.bestLoginStreak],[1,7]);
  assert.deepEqual(returning.bottles.unlocked,['flask','well','bulb']);
});

test('team posts credit only the author for all actual charges, including on simultaneous retries and deletion',async()=>{
  const {call,register}=testSite();
  const lead=await register('bottle-leader@example.org','Lead');
  const peer=await register('bottle-peer@example.org','Peer');
  const admin=await register(adminEmail,'Admin');
  const team=(await call('team/create',{name:'Dab'},lead.session)).body.user.team;
  const {token}=(await call('team/link',{teamId:team.id},lead.session)).body;
  await call('team/join',{token},peer.session);
  const mark=textMark(40); // Doubled on the main wall. The peer covers 30 Ink.
  const both=await Promise.all([1,2].map(()=>call('posts',mark,lead.session,2)));
  assert.ok(both.every(({body})=>body.user.bottles.usage.text===80 && body.post.cost===80));
  assert.equal(both[0].body.post.id,both[1].body.post.id);
  assert.equal((await call('posts',textMark(40),lead.session,2)).status,409);
  await call('owner/remove-post',{postId:both[0].body.post.id},admin.session,2);
  assert.equal((await call('posts',mark,lead.session,2)).status,410);
  assert.equal((await call('me',undefined,lead.session,2)).body.user.bottles.usage.text,80);
  const other=(await call('me',undefined,peer.session,3)).body.user.bottles;
  assert.deepEqual(other.usage,{draw:0,text:0,pdf:0});
  assert.equal(other.bestLoginStreak,1); // A shared charge on day 2 was not a visit.
  const gratis=(await call('posts',textMark(25),admin.session,2)).body;
  assert.deepEqual([gratis.post.cost,gratis.user.bottles.usage.text],[50,0]);
  await call('owner/ink',{mode:'limited',cap:120,requestId:crypto.randomUUID(),revision:0},admin.session,2);
  const paid=(await call('posts',textMark(30),admin.session,2)).body;
  assert.deepEqual([paid.post.cost,paid.user.bottles.usage.text],[60,60]);
});

test('legacy posts are credited once before removal and each tool independently unlocks its bottle at 1,000 Ink',async()=>{
  const {call,register,sql}=testSite();
  const {session,user}=await register('early-writer@example.org','Early Writer');
  const admin=await register(adminEmail,'Admin');
  sql.prepare("UPDATE members SET wallet=json_remove(wallet,'$.bottles') WHERE id=?").run(user.id);
  const insert=sql.prepare('INSERT INTO posts(id,member_id,request_id,board,body) VALUES(?,?,?,?,?)');
  let oldId;
  for (const [kind,ink] of [['draw',999],['text',999],['pdf',991]]) {
    for (let left=ink;left>0;left-=50) {
      oldId=crypto.randomUUID();
      insert.run(oldId,user.id,crypto.randomUUID(),'snell',JSON.stringify({kind,cost:Math.min(50,left)}));
    }
  }
  const remove=()=>call('owner/remove-post',{postId:oldId},admin.session);
  const [concurrentRead,...removals]=await Promise.all([call('me',undefined,session),remove(),remove()]);
  assert.ok(removals.every(result=>result.status===200));
  assert.deepEqual(concurrentRead.body.user.bottles.usage,{draw:999,text:999,pdf:991});
  const before=(await call('me',undefined,session)).body.user.bottles;
  assert.deepEqual(before.usage,{draw:999,text:999,pdf:991});
  assert.deepEqual(before.unlocked,['flask']);
  const mark=textMark(1,'snell');
  const paint={...mark,kind:'draw',requestId:crypto.randomUUID(),w:.2,h:.2,
    content:{strokes:[{brush:'pen',color:'#ff0000',width:12,points:[[0,0],[0,300]]}]}};
  const file=(await call('files',new TextEncoder().encode('%PDF-1.4\n%%EOF\n'),session)).body;
  const pdf={...mark,kind:'pdf',requestId:crypto.randomUUID(),w:.04,h:.04,content:{fileId:file.id,name:'Class.pdf'}};
  let unlocked=['flask'];
  for (const [post,id] of [[paint,'octopus'],[mark,'writing'],[pdf,'archive']]) {
    unlocked=[...unlocked,id];
    const after=(await call('posts',post,session)).body.user.bottles;
    assert.equal(after.usage[post.kind],1000);
    assert.deepEqual(after.unlocked,unlocked);
    assert.equal((await call('bottles/equip',{expectedMemberId:user.id,bottleId:id},session)).body.user.bottles.equipped,id);
  }
});

test('text stroke choices round-trip separately from the fill at the same glyph price', async () => {
  const {call,register} = testSite();
  const {session} = await register('lettering@example.org','Lettering');
  const mark = textMark(1,'snell');
  for (const change of [{strokeColor:'white'},{strokeColor:null},{strokeEnabled:'false'}]) {
    const response = await call('posts',{...mark,content:{...mark.content,...change}},session);
    assert.equal(response.status,400);
  }
  const contents = [
    mark.content,
    {...mark.content,strokeColor:'#AE1267'},
    {...mark.content,strokeColor:'#AE1267',strokeEnabled:false}
  ];
  for (const content of contents) {
    const response = await call('posts',{...mark,requestId:crypto.randomUUID(),expectedInkCost:1,content},session);
    assert.equal(response.status,200);
    assert.deepEqual(response.body.post.content,content);
    assert.equal(response.body.post.cost,1);
  }
  const {body} = await call('posts?board=snell');
  assert.deepEqual(body.posts.map(post=>post.content),contents);
});

test('a stale posting or upload form cannot attribute a file or charge Ink to the newly signed-in member', async () => {
  const {call,register,sql} = testSite();
  const alice = await register('alice@example.org','Alice'), bob = await register('bob@example.org','Bob');
  const mark = {...textMark(1),expectedMemberId:alice.user.id};
  const bytes = new TextEncoder().encode('%PDF-1.4\n%%EOF');
  const header = {'x-wall-expected-member':alice.user.id};
  assert.equal((await call('files',bytes,bob.session,1,bob.visitor,header)).status,409);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM files').get().n,0);
  const file = await call('files',bytes,alice.session,1,alice.visitor,header);
  const pdf = {...mark,kind:'pdf',w:.04,h:.04,content:{fileId:file.body.id,name:'Print.pdf'}};
  assert.equal(file.status,200);
  assert.equal((await call('posts',mark,bob.session)).status,409);
  assert.equal((await call('posts',pdf,bob.session)).status,409);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM posts').get().n,0);
  assert.equal((await call('me',undefined,bob.session)).body.user.ink.remaining,50);
  assert.equal((await call('me',undefined,alice.session)).body.user.ink.remaining,50);
  const published = await call('posts',pdf,alice.session);
  assert.equal(published.status,200);
  assert.equal(published.body.post.authorName,'Alice');
  assert.equal(published.body.user.ink.remaining,32);
  assert.equal((await call('me',undefined,bob.session)).body.user.ink.remaining,50);
});

test('uploaded images and PDFs accrue actual Ink toward Book Spine only when published',async()=>{
  const {call,register,sql}=testSite();
  const author=await register('upload@example.org','Uploader');
  const other=await register('other-upload@example.org','Other uploader');
  const admin=await register(adminEmail,'Owner');
  const send=(bytes,type,account=author)=>call('files',bytes,account.session,1,undefined,{'content-type':type});
  // Real one-pixel images exercise the binary transfer and all three canonical file extensions.
  const fixtures=[
    ['image/webp','webp',onePixelWebp],
    ['image/png','png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4z8AAAAMBAQD3A0FDAAAAAElFTkSuQmCC','base64')],
    ['image/jpeg','jpg',Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCLAGVxf//Z','base64')]
  ];
  const png=fixtures[1][2];
  assert.equal((await send(png,'application/pdf')).status,415);
  assert.equal((await send(png,'image/gif')).status,415);
  assert.equal((await send(new TextEncoder().encode('not a picture'),'image/png')).status,400);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM files').get().n,0);

  const mark={...textMark(1,'snell'),kind:'pdf',w:.04,h:.04};
  let spent=0, firstUpload;
  for(const [mediaType,extension,bytes] of fixtures){
    const [first,retried]=await Promise.all([send(bytes,mediaType),send(bytes,mediaType)]);
    assert.equal(first.status,200,JSON.stringify(first.body));
    assert.deepEqual(first.body,retried.body);
    const {id,bytes:size}=first.body;
    assert.match(id,new RegExp('^[a-f0-9]{64}\\.'+extension+'$'));
    assert.equal(size,bytes.length);
    assert.equal(first.body.mediaType,mediaType);
    assert.notEqual((await send(bytes,mediaType,other)).body.id,id);
    const endpoint='files/'+id;
    assert.equal((await call(endpoint)).status,404);
    assert.equal((await call(endpoint,undefined,other.session)).status,404);
    assert.equal((await call('me',undefined,author.session)).body.user.bottles.usage.pdf,spent);
    const personal=await call(endpoint,undefined,author.session);
    assert.equal(personal.status,200);
    assert.deepEqual(Buffer.from(personal.body),bytes);
    const content={fileId:id,name:'Print.'+extension,bytes:1};
    const input={...mark,requestId:crypto.randomUUID(),content};
    assert.equal((await call('posts',input,other.session)).status,400);
    assert.equal((await call('posts',{...input,content:{...content,mediaType:'application/pdf'}},author.session)).status,400);
    const [post,again]=await Promise.all([0,1].map(()=>call('posts',input,author.session)));
    assert.equal(post.status,200,JSON.stringify(post.body));
    assert.equal(post.body.post.id,again.body.post.id);
    assert.deepEqual(post.body.post.content,{fileId:id,name:'Print.'+extension,bytes:size,mediaType,url:'/api/files/'+id});
    assert.equal(post.body.post.cost,2); // 1,000 occupied pixels at 600 px per image Ink.
    spent+=post.body.post.cost;
    assert.equal(post.body.user.ink.remaining,50-spent);
    assert.equal(post.body.user.bottles.usage.pdf,spent);
    const published=await call(endpoint);
    assert.equal(published.headers.get('content-type'),mediaType);
    assert.equal(published.headers.get('content-disposition'),'inline; filename="wall-post.'+extension+'"');
    assert.equal(published.headers.get('x-content-type-options'),'nosniff');
    assert.deepEqual(Buffer.from(published.body),bytes);
    if(extension==='webp')firstUpload={postId:post.body.post.id,endpoint};
  }
  const pdf=await send(new TextEncoder().encode('%PDF-1.4\n%%EOF\n'),'application/pdf');
  assert.match(pdf.body.id,/^[a-f0-9]{64}$/);
  const disguised={fileId:pdf.body.id,name:'Book.webp'};
  const fake=await call('posts',{...mark,content:{...disguised,mediaType:'image/webp'}},author.session);
  assert.equal(fake.status,400);
  const stale=await call('posts',{...mark,expectedInkCost:2,content:disguised},author.session);
  assert.equal(stale.status,409);
  const publishedPdf=await call('posts',{...mark,expectedInkCost:9,content:disguised},author.session);
  assert.equal(publishedPdf.status,200);
  assert.equal(publishedPdf.body.post.cost,9);
  assert.equal(publishedPdf.body.user.ink.remaining,35);
  const totalUploads=spent+publishedPdf.body.post.cost;
  assert.equal(publishedPdf.body.user.bottles.usage.pdf,totalUploads);
  sql.prepare("UPDATE members SET wallet=json_remove(wallet,'$.bottles') WHERE id=?").run(author.user.id);
  const rebuilt=(await call('me',undefined,author.session)).body.user.bottles;
  assert.equal(rebuilt.usage.pdf,totalUploads);
  assert.equal((await call('owner/remove-post',{postId:firstUpload.postId},admin.session)).status,200);
  assert.equal((await call(firstUpload.endpoint)).status,404);
  assert.equal((await call('me',undefined,author.session)).body.user.bottles.usage.pdf,totalUploads);
  sql.prepare("UPDATE members SET wallet=json_remove(wallet,'$.bottles') WHERE id=?").run(author.user.id);
  assert.equal((await call('me',undefined,author.session)).body.user.bottles.usage.pdf,totalUploads);
  sql.prepare("INSERT INTO lab_settings(kind,published,revision) VALUES('limits',?,1)").run('{"pdfMaxKiB":1}');
  const oversized=new Uint8Array(1025);oversized.set(png);
  assert.equal((await send(oversized,'image/png')).status,413);
});

test('sign-in upgrades an existing shelf once at the historical image price, then a new upload unlocks Book Spine',async()=>{
  const {call,register,proof,sql}=testSite();
  const email='old-shelf@example.org',artist=await register(email,'Artist');
  const admin=await register(adminEmail,'Moderator');
  const initial=await call('posts',textMark(12,'snell'),artist.session,2);
  const previousInk=initial.body.user.ink;
  const file=(await call('files',onePixelWebp,artist.session,2,undefined,{'content-type':'image/webp'})).body;
  const upload={...textMark(1,'snell'),kind:'pdf',w:.04,h:.04,content:{fileId:file.id,name:'Sketch',mediaType:'image/webp'}};
  const oldImageId=crypto.randomUUID();
  const historical=sql.prepare('INSERT INTO posts(id,member_id,request_id,board,body,file_id) VALUES(?,?,?,?,?,?)');
  historical.run(oldImageId,artist.user.id,crypto.randomUUID(),'snell',JSON.stringify({...upload,cost:17}),file.id);
  historical.run(crypto.randomUUID(),artist.user.id,crypto.randomUUID(),'snell',JSON.stringify({kind:'pdf',cost:25,content:{name:'Already counted.pdf'}}),null);
  // The old counter already includes its PDFs. The marker did not exist then.
  sql.prepare("UPDATE members SET wallet=json_remove(json_set(wallet,'$.bottles.usage',json(?)),'$.bottles.uploadUsageVersion') WHERE id=?")
    .run(JSON.stringify({draw:6,text:12,pdf:981}),artist.user.id);
  const readWallet=()=>JSON.parse(sql.prepare('SELECT wallet FROM members WHERE id=?').get(artist.user.id).wallet);
  const {bottles:oldShelf,...walletBefore}=readWallet();
  const login=await proof(email,2);
  assert.equal(login.status,200);
  assert.deepEqual(login.body.user.bottles.usage,{draw:6,text:12,pdf:998});
  assert.ok(!login.body.user.bottles.unlocked.includes('archive'));
  assert.deepEqual(login.body.user.ink,previousInk);
  const {bottles:upgradedShelf,...walletAfter}=readWallet();
  assert.equal(oldShelf.uploadUsageVersion,undefined);
  assert.equal(upgradedShelf.uploadUsageVersion,2);
  assert.deepEqual(walletAfter,walletBefore);
  const me=()=>call('me',undefined,login.cookie,2);
  const [poll,removed]=await Promise.all([me(),call('owner/remove-post',{postId:oldImageId},admin.session,2)]);
  assert.equal(poll.body.user.bottles.usage.pdf,998);
  assert.equal(removed.status,200);
  assert.deepEqual((await me()).body.user.ink,previousInk);

  const submit=()=>call('posts',upload,login.cookie,2);
  const [post,retry]=await Promise.all([submit(),submit()]);
  assert.equal(post.status,200,JSON.stringify(post.body));
  assert.equal(post.body.post.id,retry.body.post.id);
  assert.equal(post.body.post.cost,2);
  assert.equal(post.body.user.bottles.usage.pdf,1000);
  assert.equal(post.body.user.ink.remaining,previousInk.remaining-2);
  const equipped=await call('bottles/equip',{expectedMemberId:artist.user.id,bottleId:'archive'},login.cookie,2);
  assert.equal(equipped.body.user.bottles.equipped,'archive');
  assert.equal((await proof(email,3)).body.user.bottles.usage.pdf,1000);
});

test('upload receipts preserve zero for free owner posts and the real charge for paid owner posts when backfilled',async()=>{
  const {call,register,sql}=testSite();
  const owner=await register(adminEmail,'Owner');
  const mark={...textMark(1,'snell'),kind:'pdf',w:.04,h:.04};
  const upload=async (data,mediaType)=>(await call('files',data,owner.session,1,undefined,{'content-type':mediaType})).body.id;
  const image=await upload(onePixelWebp,'image/webp');
  const pdf=await upload(new TextEncoder().encode('%PDF-1.4\n%%EOF'),'application/pdf');
  const publish=async (fileId,name)=>(await call('posts',{...mark,requestId:crypto.randomUUID(),
    content:{fileId,name}},owner.session)).body;
  const free=await publish(image,'Free.webp');
  assert.equal(free.post.cost,2);
  assert.equal(free.user.bottles.usage.pdf,0);
  await call('owner/ink',{mode:'limited',cap:40,requestId:crypto.randomUUID(),revision:0},owner.session);
  const paid=await publish(image,'Paid.webp');
  const paidPdf=await publish(pdf,'Paid.pdf');
  assert.deepEqual([paid.user.bottles.usage.pdf,paidPdf.user.bottles.usage.pdf],[2,11]);
  assert.equal(paidPdf.user.ink.remaining,29);
  const receipt=sql.prepare('SELECT ink_tool,charged_ink FROM posts WHERE id=?');
  for(const [post,tool,amount] of [[free.post,'image',0],[paid.post,'image',2],[paidPdf.post,'pdf',9]]){
    assert.deepEqual({...receipt.get(post.id)},{ink_tool:tool,charged_ink:amount});
    assert.ok(!Object.hasOwn(post,'charged_ink'));
  }
  // A pre-receipt owner quote alone cannot distinguish paid from unlimited.
  sql.prepare('INSERT INTO posts(id,member_id,request_id,board,body,file_id) VALUES(?,?,?,?,?,?)').run(
    crypto.randomUUID(),owner.user.id,crypto.randomUUID(),'snell',JSON.stringify({...mark,cost:35,content:{fileId:image,mediaType:'image/webp'}}),image);
  sql.prepare("UPDATE members SET wallet=json_remove(json_set(wallet,'$.bottles.usage.pdf',9),'$.bottles.uploadUsageVersion') WHERE id=?").run(owner.user.id);
  for (const removeShelf of [false,true]){
    if(removeShelf)sql.prepare("UPDATE members SET wallet=json_remove(wallet,'$.bottles') WHERE id=?").run(owner.user.id);
    const me=(await call('me',undefined,owner.session)).body.user;
    assert.equal(me.bottles.usage.pdf,11);
    assert.equal(me.ink.remaining,29);
  }
});

test('discounted graffiti and images debit a shared tank once and record actual daily spending',async()=>{
  const {call,register,sql}=testSite();
  const artist=await register('graffiti@example.org','Artist');
  const peer=await register('peer-tank@example.org','Peer');
  const teamId=(await call('team/create',{name:'Studio'},artist.session)).body.user.team.id;
  const token=(await call('team/link',{teamId},artist.session)).body.token;
  assert.equal((await call('team/join',{token},peer.session)).status,200);
  const post=(input)=>call('posts',input,artist.session);
  const drawing={...textMark(1),kind:'draw',w:.24,h:.096,expectedInkCost:60,content:{strokes:[
    {brush:'fill',width:1,rowHeight:1000,color:'#222222',points:[[0,0],[1000,0]]}
  ]}};
  const [first,replay]=await Promise.all([post(drawing),post(drawing)]);
  assert.equal(first.status,200,JSON.stringify(first.body));
  assert.equal(first.body.post.id,replay.body.post.id);
  assert.equal(first.body.post.cost,60); // 14,400 px / 480, doubled on Main.
  assert.equal(first.body.user.team.remaining,40);
  assert.equal(first.body.user.bottles.usage.draw,60);
  const file=(await call('files',onePixelWebp,artist.session,1,undefined,{'content-type':'image/webp'})).body;
  const image={...textMark(1,'ryder'),kind:'pdf',w:.12,h:.16,content:{fileId:file.id,name:'Print.pdf'}};
  const next=await post({...image,expectedInkCost:20});
  assert.equal(next.status,200,JSON.stringify(next.body));
  assert.equal(next.body.post.cost,20); // 12,000 px / 600, despite the supplied filename.
  assert.equal(next.body.user.team.remaining,20);
  assert.equal(next.body.user.bottles.usage.pdf,20);
  assert.deepEqual({...sql.prepare('SELECT member_id,ink_tool,charged_ink FROM posts WHERE id=?').get(next.body.post.id)},
    {member_id:artist.user.id,ink_tool:'image',charged_ink:20});
  assert.equal((await call('me',undefined,peer.session)).body.user.bottles.usage.pdf,0);
  const usage=()=>sql.prepare('SELECT m.name,d.ink FROM members m JOIN member_daily d ON d.member_id=m.id ORDER BY m.name')
    .all().map(row=>[row.name,row.ink]);
  assert.deepEqual(usage(),[['Artist',50],['Peer',30]]);
  sql.prepare("INSERT INTO lab_settings(kind,published,revision) VALUES('limits',?,1)").run('{"pixelsPerInk":240}');
  assert.equal((await post(image)).body.post.cost,20); // Immutable receipt after a rate change.
  const fresh={...image,requestId:crypto.randomUUID()};
  assert.equal((await post({...fresh,expectedInkCost:20})).status,409);
  assert.deepEqual(usage(),[['Artist',50],['Peer',30]]);
  const cheaper=await post({...fresh,expectedInkCost:10});
  assert.equal(cheaper.body.user.team.remaining,10);
  assert.deepEqual(usage(),[['Artist',50],['Peer',40]]);
  const nextDay=(await call('me',undefined,artist.session,2)).body.user;
  assert.equal(nextDay.team.remaining,100);
  assert.deepEqual(nextDay.bottles.usage,{draw:60,text:0,pdf:30});
  assert.equal((await call('me',undefined,peer.session,2)).body.user.bottles.usage.pdf,0);
});

test('Boston calendar, milestones, rollover and one loss per lapse', async () => {
  assert.equal(campusDay(new Date('2026-11-01T04:05:00Z')), campusDay(new Date('2026-11-02T04:55:00Z')));
  const {call, register} = testSite();
  const {session} = await register('one@example.org', 'One');
  for (let day = 1; day <= 14; day++) {
    const before = (await call('me', undefined, session, day)).body.user;
    assert.equal(before.ink.remaining, day > 7 ? 60 : 50);
    const today = (await call('check-in', {}, session, day)).body.user;
    assert.equal(today.ink.remaining, (day > 7 ? 60 : 50) + ([7,14].includes(day) ? 30 : [3,10].includes(day) ? 20 : 10));
    assert.deepEqual((await call('check-in', {}, session, day)).body.user, today);
  }
  assert.equal((await call('me', undefined, session, 17)).body.user.ink.capacity, 70);
  assert.equal((await call('me', undefined, session, 18)).body.user.ink.capacity, 60);
  assert.equal((await call('check-in', {}, session, 24)).body.user.ink.capacity, 70);
  assert.equal((await call('me', undefined, session, 25)).body.user.ink.capacity, 60);
  assert.equal((await call('me', undefined, session, 29)).body.user.ink.capacity, 50);
});

test('one referral and school coupon, mutual tank, atomic concurrent spending and one collaboration', async () => {
  const {call, register} = testSite();
  const a = await register('a@northeastern.edu', 'Ren');
  const b = await register('b@example.net', 'Lee', a.user.inviteCode);
  let profile = (await call('me', undefined, a.session)).body.user;
  assert.deepEqual(profile.coupons.map(c => c.reason), ['Northeastern email','Friend invitation']);
  const redeemed = await Promise.all([1,2].map(() => call('coupons/redeem', {id: profile.coupons[0].id}, a.session)));
  assert.deepEqual(redeemed.map(r => r.status).sort(), [200,409]);
  assert.equal((await call('pool', {friendId:b.user.id}, a.session)).body.user.friends[0].status, 'outgoing');
  assert.equal((await call('me', undefined, b.session)).body.user.friends[0].status, 'incoming');
  assert.equal((await call('pool', {friendId:a.user.id}, b.session)).body.user.ink.remaining, 150);
  const proposals = [a,b].map(person => call('posts', textMark(60), person.session));
  const result = await Promise.all(proposals);
  assert.deepEqual(result.map(r => r.status).sort(), [200,409]);
  assert.equal((await call('me', undefined, b.session)).body.user.ink.remaining, 30);
  assert.equal((await call('posts?board=main')).body.posts.length, 1);
  await call('pool/leave', {}, b.session);
  const actors = await Promise.all([a,b].map(person => call('me', undefined, person.session)));
  assert.equal(actors.reduce((sum,r) => sum + r.body.user.ink.remaining, 0), 30);
  assert.equal(actors[0].body.user.friends[0].status, 'used');
  assert.equal((await call('pool', {friendId:a.user.id}, b.session)).status, 409);
});

test('permanent ordered posts, retry safety, PDF privacy and side-wall prices', async () => {
  const {call, register, proof} = testSite();
  const {session} = await register('c@example.com', 'Sam');
  assert.equal((await call('posts', textMark(1))).status, 401);
  assert.equal((await call('login', {email:'c@example.com', password:'bad-password'})).status, 410);
  const mark = textMark(25);
  const twins = await Promise.all([1,2].map(() => call('posts', mark, session)));
  assert.deepEqual(twins.map(r => r.status), [200,200]);
  assert.equal(twins[0].body.post.id, twins[1].body.post.id);
  assert.equal((await call('posts?board=main')).body.posts.length, 1);
  assert.equal((await call('me', undefined, session)).body.user.ink.remaining, 0);
  const file = await call('files', new TextEncoder().encode('%PDF-1.4\n%%EOF\n'), session, 2);
  assert.equal(file.status, 200);
  assert.equal((await call('files/' + file.body.id)).status, 404);
  const doc = {...textMark(1, 'snell'), kind:'pdf',w:.04,h:.04, content:{fileId:file.body.id,name:'Class.pdf',bytes:1}};
  const posted = await call('posts', doc, session, 2);
  assert.equal(posted.body.post.cost, 9);
  assert.equal(posted.body.post.content.bytes, file.body.bytes);
  assert.match((await call('files/' + file.body.id)).body, /^%PDF-/);
  const sketch = {...textMark(1, 'snell'), kind:'draw',w:.2,h:.2, content:{strokes:[{brush:'pen',color:'#ff0000',width:12,points:[[0,0],[0,300]]}]}};
  assert.equal((await call('posts', sketch, session, 2)).body.post.cost, 1);
  const side = (await call('posts?board=snell')).body.posts;
  assert.deepEqual(side.map(p => p.kind), ['pdf','draw']);
  assert.equal((await call('posts?board=snell&after=' + side[0].sequence)).body.posts[0].id, side[1].id);
  await call('logout', {}, session);
  assert.equal((await call('me', undefined, session)).body.user, null);
  const login = await proof('c@example.com',2);
  assert.equal(login.status, 200);
  assert.equal(login.body.user.ink.remaining, 40);
});

test('a verified email grants a long-lived wall session and resumes an existing passwordless profile', async () => {
  const {call, register, sql, proof} = testSite();
  const email = 'studio@example.org', old = crypto.randomUUID();
  sql.prepare("INSERT INTO members(id,email,name,credential,invite_code,wallet) VALUES(?,?,?,'',?,?)")
    .run(old, email, 'Studio', 'studio-code', JSON.stringify(freshWallet(campusDay(new Date('2026-11-01T16:00:00Z')))));
  const login = await proof(email);
  assert.equal(login.body.user.id, old);
  assert.equal(login.body.isNew, false);
  assert.match(login.headers.getSetCookie()[0], /HttpOnly; SameSite=Lax; Max-Age=15552000; Secure/);
  assert.equal((await call('me', undefined, login.cookie, 179)).body.user.id, old);
  assert.match((await call('me', undefined, login.cookie, 355)).headers.getSetCookie()[0], /Max-Age=15552000/);
  assert.equal((await call('me', undefined, login.cookie, 540)).body.user, null);
  const other = await register('other@example.net','Second');
  await call('logout',{},other.session);
  assert.equal((await call('me',undefined,other.session)).body.user,null);
});

test('one verified mailbox creates one account and one referral; new profiles require the original browser and email', async () => {
  const {call,register,proof,sql}=testSite();
  const inviter=await register('north@example.com','First');
  const email='me@northeastern.edu', profile=await proof(email);
  assert.equal(profile.body.needsProfile,true);
  const input={email,name:'One',inviteCode:inviter.user.inviteCode};
  assert.equal((await call('auth/finish',input)).status,401);
  assert.equal((await call('auth/finish',{...input,email:adminEmail},profile.cookie)).status,401);
  assert.equal((await call('auth/finish',{...input,inviteCode:'typo'},profile.cookie)).status,400);
  const race=await Promise.all([1,2].map(()=>call('auth/finish',input,profile.cookie)));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,401]);
  const created=race.find(r=>r.status===200).body.user;
  assert.equal(created.email,email);
  assert.equal(created.coupons.filter(c=>c.reason==='Northeastern email').length,1);
  assert.equal((await call('me',undefined,inviter.session)).body.user.coupons.length,1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM members').get().n,2);
  assert.equal((await call('auth/finish',input,profile.cookie)).status,401);
  assert.equal((await proof(email,2)).body.user.id,created.id);
});

test('email challenges require delivery, expire, limit resend and attempts, and cannot be replayed', async () => {
  const {call, inbox, sql}=testSite();
  const email='existing@example.org', request=()=>call('auth/request-code',{email});
  const sends=await Promise.all([request(),request()]);
  assert.deepEqual(sends.map(r=>r.status).sort(),[200,429]);
  const sent=sends.find(r=>r.status===200), preferred=sends.find(r=>r.status===429);
  assert.deepEqual(sent.body,{sent:true,retryAfter:60,expiresIn:600});
  assert.equal(preferred.headers.get('retry-after'),'60');
  const code=inbox.get(email);
  assert.match(code,/^\d{6}$/);
  const saved=sql.prepare('SELECT * FROM email_challenges').get();
  assert.notEqual(saved.id,sent.cookie.split('=')[1]);
  assert.notEqual(saved.code_hash,code);
  assert.equal((await call('auth/verify-code',{email,code})).status,401);
  const bad=code==='000000'?'999999':'000000';
  await Promise.all(Array.from({length:6},()=>call('auth/verify-code',{email,code:bad},sent.cookie)));
  assert.equal(sql.prepare('SELECT attempts FROM email_challenges').get().attempts,5);
  assert.equal((await call('auth/verify-code',{email,code},sent.cookie)).status,401);
  assert.equal((await call('auth/finish',{email,name:'Claim'},sent.cookie)).status,401);
  const exp=await call('auth/request-code',{email},null,2);
  assert.equal((await call('auth/verify-code',{email,code:inbox.get(email)},exp.cookie,3)).status,401);
  const retry=await call('auth/request-code',{email},null,3);
  const value=inbox.get(email);
  const once=()=>call('auth/verify-code',{email,code:value},retry.cookie,3);
  assert.deepEqual((await Promise.all([once(),once()])).map(r=>r.status).sort(),[200,401]);
  assert.equal((await call('auth/finish',{email,name:'Claim'},retry.cookie,4)).status,401);
  assert.equal((await call('auth/request-code',{email:'broken\n@x.io'})).status,400);
  assert.equal((await call('auth/request-code',{email},null,4,null,{origin:'https://other.example'})).status,403);
});

test('password-era accounts verify both mailbox and original credentials once and retain posts and Ink', async () => {
  const {call,legacy,proof,sql}=testSite();
  const email='original@wall.example', first=await legacy(email,'Artist');
  const mark={...textMark(1),id:crypto.randomUUID(),authorName:'Artist',createdAt:'2026-11-01T16:00:00Z',cost:2};
  sql.prepare('INSERT INTO posts(id,member_id,request_id,board,body) VALUES(?,?,?,?,?)').run(mark.id,first.id,crypto.randomUUID(),'main',JSON.stringify(mark));
  assert.equal((await call('me',undefined,first.session)).body.user,null);
  assert.equal((await call('check-in',{},first.session)).status,401);
  assert.equal((await call('resume',{email},first.session)).status,410);
  const checked=await proof(email);
  assert.equal(checked.body.needsLegacyPassword,true);
  assert.equal((await call('auth/finish',{email},checked.cookie)).status,400);
  assert.equal((await call('auth/finish',{email,legacyPassword:'wrong'},checked.cookie)).status,403);
  const recovered=await call('auth/finish',{email,legacyPassword:'original-password'},checked.cookie);
  assert.equal(recovered.body.user.id,first.id); assert.equal(recovered.body.user.ink.remaining,43);
  assert.equal((await call('posts?board=main')).body.posts[0].id,mark.id);
  assert.equal((await call('me',undefined,first.session)).body.user,null);
  assert.equal((await proof(email,2)).body.user.id,first.id);
});

test('a verified mailbox can start fresh when an unverified password-era address collides', async () => {
  const {call, legacy, proof, sql} = testSite();
  const email = 'artist@school.example', historic = await legacy(email, 'Historic artist');
  const original = sql.prepare('SELECT * FROM members WHERE id = ?').get(historic.id);
  const verified = await proof(email);
  assert.equal(verified.body.canStartFresh, true);
  const fresh = await call('auth/finish', {email, name:'New artist'}, verified.cookie);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.user.name, 'New artist');
  assert.equal(fresh.body.user.email, email);
  assert.notEqual(fresh.body.user.id, historic.id);
  assert.equal(fresh.body.user.ink.remaining, 50);
  assert.equal(fresh.body.user.isAdmin, undefined);
  assert.deepEqual(sql.prepare('SELECT * FROM members WHERE id = ?').get(historic.id), original);
  assert.equal((await proof(email, 2)).body.user.id, fresh.body.user.id);
});

test('owner cap is hard, refillable and private; standard sharing stays finite and conserved', async () => {
  const v={userId:'owner',email:adminEmail}, {register,call}=testSite();
  const a=await register(adminEmail,'Maker'), b=await register('peer@wall.example','Peer',a.user.inviteCode);
  await call('posts',textMark(5),a.session); // Personal unlimited Ink does not spend the finite shared reserve.
  await call('owner/link',{memberId:a.user.id},a.session,1,v);
  await call('pool',{friendId:b.user.id},a.session,1,v);
  await call('pool',{friendId:a.user.id},b.session);
  assert.equal((await call('me',undefined,b.session)).body.user.ink.remaining,100);
  assert.equal((await call('posts',textMark(100),a.session,1,v)).body.post.cost,200);
  assert.equal((await call('posts',textMark(100),b.session)).status,409);
  // 60 standard ink comes from the peer's 50 plus the owner's 10.
  assert.equal((await call('posts',textMark(30),b.session)).body.user.ink.remaining,40);
  const change = (body, day=1) => call('owner/ink',body,a.session,day,v);
  const make = (revision,mode,cap) => ({mode,cap,revision,requestId:crypto.randomUUID()});
  for(const cap of [-1, .5, '2', Number.MAX_SAFE_INTEGER+1]) assert.equal((await change(make(0,'limited',cap))).status,400);
  const zero=await change(make(0,'limited',0));
  assert.equal(zero.body.user.ink.remaining,0); assert.equal(zero.body.user.ink.capacity,0);
  assert.equal((await call('posts',textMark(1),a.session,1,v)).status,409);
  assert.equal((await call('me',undefined,b.session)).body.user.ink.remaining,40);
  const ten=make(1,'limited',10);
  assert.equal((await change(ten)).body.user.ink.remaining,10);
  const race=await Promise.all([0,1].map(()=>call('posts',textMark(5),a.session,1,v)));
  assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
  assert.equal((await change(ten)).body.user.ink.remaining,0); // Replayed refill must not mint extra ink.
  assert.equal((await change(make(1,'limited',100))).status,409);
  assert.equal((await change(make(2,'limited',10))).body.user.ink.remaining,10);
  assert.equal((await call('posts',textMark(2),a.session,1,v)).body.user.ink.remaining,6);
  const asFriend = await call('me',undefined,b.session);
  assert.equal(asFriend.body.user.ink.remaining,40);
  assert.equal(asFriend.body.user.ownerInk,undefined);
  const sameDayStandard=await change(make(3,'standard'));
  assert.equal(sameDayStandard.body.user.ink.personalRemaining,40);
  assert.equal(sameDayStandard.body.user.ink.remaining,40);
  const more=await change(make(4,'limited',Number.MAX_SAFE_INTEGER));
  assert.equal(more.body.user.ink.capacity,Number.MAX_SAFE_INTEGER);
  await change(make(5,'limited',21));
  await call('posts',textMark(2),a.session,1,v);
  assert.equal((await call('me',undefined,a.session,2,v)).body.user.ink.remaining,21);
  assert.equal((await call('me',undefined,b.session,2)).body.user.ink.remaining,100);
  assert.equal((await change(make(6,'unlimited'),2)).body.user.ink.remaining,null);
});

test('profile previews today plus three check-ins without advancing streak, ink, or stored revision', async () => {
  const {call, register, sql} = testSite();
  const {session, user} = await register('forecast@example.org', 'Cam');
  const saved = () => sql.prepare('SELECT wallet, revision FROM members WHERE id = ?').get(user.id);
  const initial = saved();
  const read = async day => (await call('me', undefined, session, day)).body.user;
  const days = preview => [preview.today, ...preview.upcoming];

  assert.equal(user.streak, 0);
  assert.deepEqual(days(user.checkInPreview).map(d => [d.date, d.streakDay, d.rewardInk, d.checkedIn]), [
    ['2026-11-01',1,10,false], ['2026-11-02',2,10,false],
    ['2026-11-03',3,20,false], ['2026-11-04',4,10,false],
  ]);
  const beginning = user.checkInPreview.cycle;
  assert.equal(beginning.number,1);
  assert.equal(beginning.day,1);
  assert.deepEqual(beginning.days.map(day=>day.cycleDay),[1,2,3,4,5,6,7]);
  assert.deepEqual(beginning.days.map(day=>day.rewardInk),[10,10,20,10,10,10,30]);
  assert.ok(beginning.days.every(day=>!day.checkedIn));
  assert.deepEqual((await read(1)).checkInPreview, user.checkInPreview);
  assert.deepEqual(saved(), initial);
  let active;
  for (let day = 1; day <= 6; day++) {
    active = (await call('check-in', {}, session, day)).body.user;
    assert.equal(active.streak, day);
    assert.equal(active.checkInPreview.today.checkedIn, true);
    if (day === 3) assert.equal(active.checkInPreview.today.rewardInk, 20);
  }

  const sixth = saved();
  const before = await read(7);
  assert.equal(before.streak, 6);
  assert.equal(before.ink.personalRemaining, 50);
  assert.deepEqual(days(before.checkInPreview).map(d => [d.streakDay,d.rewardInk,d.baseInk,d.baseIncrease,d.baseEffectiveDate]), [
    [7,30,50,10,'2026-11-08'], [8,10,60,0,null], [9,10,60,0,null], [10,20,60,0,null],
  ]);
  assert.equal(before.checkInPreview.today.checkedIn, false);
  assert.deepEqual(before.checkInPreview.cycle.days.map(day=>day.checkedIn),[true,true,true,true,true,true,false]);
  assert.deepEqual(before.checkInPreview.upcoming.map(day=>[day.cycleNumber,day.cycleDay]),[[2,1],[2,2],[2,3]]);
  assert.deepEqual(saved(), sixth);
  const seventh = (await call('check-in', {}, session, 7)).body.user;
  assert.equal(seventh.streak, 7);
  assert.equal(seventh.ink.personalRemaining, 80);
  assert.deepEqual(seventh.checkInPreview.today, {...before.checkInPreview.today, checkedIn:true});
  assert.deepEqual(seventh.checkInPreview.upcoming,before.checkInPreview.upcoming);
  assert.ok(seventh.checkInPreview.cycle.days.every(day=>day.checkedIn));
  assert.equal(seventh.checkInPreview.cycle.days[6].baseEffectiveDate,'2026-11-08');
  const afterReward = saved();
  const eighth = await read(8);
  assert.equal(eighth.streak, 7);
  assert.equal(eighth.ink.personalCapacity,60);
  assert.equal(eighth.checkInPreview.cycle.number,2);
  assert.equal(eighth.checkInPreview.cycle.day,1);
  assert.equal(eighth.checkInPreview.cycle.days[6].streakDay,14);
  assert.ok(eighth.checkInPreview.cycle.days.every(day=>!day.checkedIn));
  assert.deepEqual(eighth.checkInPreview.today, before.checkInPreview.upcoming[0]);
  const lapsed = await read(11); // Missed the 8th, 9th, and 10th.
  assert.equal(lapsed.streak,0);
  assert.equal(lapsed.checkInPreview.today.streakDay,1);
  assert.equal(lapsed.checkInPreview.today.baseInk,50);
  assert.equal(lapsed.checkInPreview.today.rewardInk,10);
  assert.equal(lapsed.checkInPreview.cycle.number,1);
  assert.ok(lapsed.checkInPreview.cycle.days.every(day=>!day.checkedIn));
  assert.deepEqual(saved(),afterReward);
});

test('forecasting uses Boston civil dates across both clock changes and preserves nested wallet state', () => {
  for (const [instant,dates] of [
    ['2026-03-08T04:30:00Z',['2026-03-07','2026-03-08','2026-03-09','2026-03-10']],
    ['2026-11-01T03:30:00Z',['2026-10-31','2026-11-01','2026-11-02','2026-11-03']],
    ['2027-01-01T04:30:00Z',['2026-12-31','2027-01-01','2027-01-02','2027-01-03']],
  ]) {
    const day = campusDay(new Date(instant));
    const wallet = {...freshWallet(day),lastCheck:day-1,streak:13,permanent:10,spent:17,
      ownerInk:{mode:'limited',cap:21,spent:6,revision:3}};
    const snapshot = structuredClone(wallet);
    const {today,upcoming} = checkInPreview(wallet);
    assert.deepEqual([today,...upcoming].map(d=>d.date),dates);
    assert.equal(today.streakDay,14);
    assert.equal(today.rewardInk,30);
    assert.equal(today.baseIncrease,10);
    assert.equal(today.baseEffectiveDate,dates[1]);
    assert.equal(upcoming[0].baseInk,70);
    assert.deepEqual(wallet,snapshot);
  }
});

test('comments on all three published media are public to read, identity-bound to write, and free for a zero-Ink shared account', async () => {
  const ownerVisitor = {userId:'creator', email:adminEmail};
  const {call,register,sql} = testSite(ownerVisitor.email);
  const owner = await register(ownerVisitor.email,'Creator',undefined,ownerVisitor);
  const peer = await register('peer@test.example','Peer',owner.user.inviteCode);
  await call('owner/link',{memberId:owner.user.id},owner.session);
  const note = (await call('posts',textMark(1),owner.session)).body.post;
  const drawing = (await call('posts',{...textMark(1),kind:'draw',content:{strokes:[
    {brush:'pen',color:'#115599',width:2,points:[[1,1],[4,4]]}
  ]}},owner.session)).body.post;
  const file = (await call('files',new TextEncoder().encode('%PDF-1.4\n%%EOF'),owner.session)).body;
  const pdf = (await call('posts',{...textMark(1),kind:'pdf',w:.04,h:.04,content:{fileId:file.id,name:'Student.pdf'}},owner.session)).body.post;
  const path = id => 'posts/'+id+'/comments';
  const missing = path(crypto.randomUUID());
  const key = crypto.randomUUID(), payload = {requestId:key, text:'<b>Plain text</b>\nStudent’s reply 🐾'};
  assert.equal((await call(missing)).status,404);
  assert.equal((await call(missing,payload,peer.session)).status,404);
  assert.equal((await call(path('draft-only'))).status,404);
  assert.equal((await call(path(note.id),payload)).status,401);
  assert.equal((await call(path(note.id),payload,'neu_wall_session=invalid',1,ownerVisitor)).status,401);
  // Another tab changed to a valid peer session while the old account's form was still open.
  assert.equal((await call(path(note.id),{...payload,expectedMemberId:owner.user.id},peer.session)).status,409);
  assert.deepEqual((await call(path(note.id))).body.comments,[]);
  assert.equal((await call(path(note.id),{requestId:key,text:' \n\t '},peer.session)).status,400);
  assert.equal((await call(path(note.id),{requestId:'invalid',text:'one'},peer.session)).status,400);

  await call('pool',{friendId:peer.user.id},owner.session);
  await call('pool',{friendId:owner.user.id},peer.session);
  const charged = await call('posts',textMark(50),peer.session);
  assert.equal(charged.body.user.ink.remaining,0);
  assert.equal(charged.body.user.ownerInk,undefined);
  const wallets = () => sql.prepare('SELECT id, wallet, revision FROM members ORDER BY id').all();
  const before = wallets();
  for (const post of [note,drawing,pdf]) {
    const response = await call(path(post.id),{...payload,expectedMemberId:peer.user.id,authorName:'Creator',memberId:owner.user.id,ownerInk:{mode:'unlimited'}},peer.session);
    assert.equal(response.status,200,JSON.stringify(response.body));
    assert.equal(response.body.comment.authorName,'Peer');
    assert.equal(response.body.comment.text,payload.text);
    assert.equal(response.body.comment.postId,post.id);
    assert.equal(response.body.comment.memberId,undefined);
    assert.match(response.body.comment.createdAt,/Z$/);
    assert.deepEqual((await call(path(post.id))).body,{comments:[response.body.comment],nextCursor:null});
  }
  const ownerReply = await call(path(note.id),{requestId:key,text:'Creator reply'},owner.session);
  assert.equal(ownerReply.status,200); // The submission key is also scoped to its author.
  const ownerPost = (await call('me',undefined,owner.session)).body.user;
  assert.equal(ownerPost.ownerInk.mode,'unlimited');
  assert.equal((await call('owner/link',{memberId:peer.user.id},peer.session)).status,403);
  assert.equal((await call('owner/ink',{mode:'unlimited',revision:0,requestId:key},peer.session)).status,403);
  assert.deepEqual(wallets(),before);
  assert.equal((await call('me',undefined,peer.session)).body.user.ink.remaining,0);
});

test('all comment pages can be traversed, later comments discovered, and concurrent retries returned once', async () => {
  const {call,register} = testSite(), person = await register('pages@example.org','Lee');
  const post = (await call('posts',textMark(25),person.session)).body.post;
  const prefix = 'posts/'+post.id+'/comments';
  const key = crypto.randomUUID(), original = {requestId:key,text:'The first.'};
  const responses = await Promise.all(Array.from({length:8},()=>call(prefix,original,person.session)));
  assert.ok(responses.every(response=>response.status===200));
  assert.equal(new Set(responses.map(response=>response.body.comment.id)).size,1);
  assert.equal((await call(prefix,{...original,text:'Another message'},person.session)).status,409);
  const expected = [responses[0].body.comment.id];
  for (let index=0;index<120;index++) {
    const result = await call(prefix,{requestId:crypto.randomUUID(),text:'Reply '+index},person.session);
    assert.equal(result.status,200);
    expected.push(result.body.comment.id);
  }
  for (const query of ['?limit=0','?limit=101','?after=-1','?after=abc'])
    assert.equal((await call(prefix+query)).status,400);
  const actual = []; let after = 0, last = 0;
  do {
    const page = await call(prefix+'?limit=13&after='+after);
    assert.equal(page.status,200);
    actual.push(...page.body.comments.map(c=>c.id));
    assert.ok(page.body.comments.length <= 13);
    last = page.body.comments.at(-1).sequence;
    after = page.body.nextCursor;
  } while (after !== null);
  assert.deepEqual(actual,expected);
  const next = await call(prefix,{requestId:crypto.randomUUID(),text:'After reading'},person.session);
  assert.deepEqual((await call(prefix+'?after='+last)).body.comments,[next.body.comment]);
});

test('long comments exceed 2,000 characters and still paginate below D1 capacity', async () => {
  const {call,register} = testSite(), person = await register('long@example.org','Long');
  const post = (await call('posts',textMark(25),person.session)).body.post;
  const path = 'posts/'+post.id+'/comments';
  const text = '墨'.repeat(350_000);
  const first = await call(path,{requestId:crypto.randomUUID(),text},person.session);
  const second = await call(path,{requestId:crypto.randomUUID(),text:text+'!'},person.session);
  assert.equal(first.status,200); assert.equal(second.status,200);
  assert.equal(first.body.comment.text,text);
  const page = (await call(path+'?limit=100')).body;
  assert.deepEqual(page.comments.map(c=>c.id),[first.body.comment.id]);
  assert.deepEqual((await call(path+'?after='+page.nextCursor)).body.comments.map(c=>c.id),[second.body.comment.id]);
  const huge = await call(path,{requestId:crypto.randomUUID(),text:'a'.repeat(2_000_000)},person.session);
  assert.equal(huge.status,413);assert.match(huge.body.error,/2 MB/);
});

test('the verified administrator retains the original member and sole moderation privileges across email collisions', async () => {
  const {register, call, legacy, proof, sql} = testSite('other@example.org');
  const owner = await legacy('old-address@example.org','Original owner');
  sql.prepare('INSERT INTO owner_link(slot,provider_id,member_id) VALUES(2,?,?)').run('confirmed-owner',owner.id);
  const impostor = await legacy(adminEmail,'Unverified namesake');
  const headers = {'oai-authenticated-user-email':adminEmail, 'oai-authenticated-user-id':'confirmed-owner'};
  for (const stale of [owner.session, impostor.session]) {
    assert.equal((await call('me',undefined,stale,1,null,headers)).body.user,null);
    assert.equal((await call('owner/members',undefined,stale,1,null,headers)).status,401);
  }
  const peer = await register('old-address@example.org','Independent member');
  assert.notEqual(peer.user.id,owner.id);
  assert.equal(peer.user.isAdmin,undefined);
  assert.equal((await call('owner/deduct-ink',{isAdmin:true,email:adminEmail},peer.session,1,null,headers)).status,403);
  assert.equal((await call('owner/remove-post',{isAdmin:true,email:adminEmail},peer.session)).status,403);
  const login = await proof(adminEmail.toUpperCase());
  assert.equal(login.body.user.email,adminEmail);
  assert.equal(login.body.user.id,owner.id);
  assert.equal(login.body.user.isAdmin,true);
  assert.equal(login.body.user.ink.unlimited,true);
  assert.equal((await call('owner/members?q=Independent',undefined,login.cookie)).body.members[0].id,peer.user.id);
  const fresh=testSite();
  const conflict=await fresh.legacy(adminEmail,'Unverified historic account');
  const verified=await fresh.proof(adminEmail);
  assert.equal(verified.body.canStartFresh,true);
  const admin=await fresh.call('auth/finish',{email:adminEmail,name:'Admin'},verified.cookie);
  assert.equal(admin.body.user.isAdmin,true);
  assert.notEqual(admin.body.user.id,conflict.id);
});

test('admin Ink deductions only reduce the selected member’s personal daily Ink and cannot be replayed or overdrawn', async () => {
  const {register,call} = testSite();
  const admin = await register(adminEmail,'Admin'), alice=await register('alice@example.org','Alice');
  const bob=await register('bob@example.org','Bob',alice.user.inviteCode);
  await call('pool',{friendId:bob.user.id},alice.session);
  await call('pool',{friendId:alice.user.id},bob.session);
  const get=async () => (await call('owner/members?q='+alice.user.id,undefined,admin.session)).body.members[0];
  const balance=await get();
  const input={memberId:balance.id,day:balance.day,revision:balance.revision,amount:27,requestId:crypto.randomUUID(),expectedMemberId:admin.user.id};
  const act=(change={}) => call('owner/deduct-ink',{...input,...change},admin.session);
  assert.equal((await act({amount:0})).status,400);
  assert.equal((await act({amount:51})).status,409);
  assert.equal((await act({expectedMemberId:bob.user.id})).status,409);
  const [a,b]=await Promise.all([act(),act()]);
  assert.deepEqual([a.status,b.status],[200,200]);
  assert.deepEqual(a.body.member,b.body.member);
  assert.equal(a.body.member.remaining,23);
  assert.equal((await act({amount:10})).status,409);
  assert.equal((await act({requestId:crypto.randomUUID()})).status,409);
  const mine=(await call('me',undefined,alice.session)).body.user;
  const other=(await call('me',undefined,bob.session)).body.user;
  assert.equal(mine.ink.personalRemaining,23);
  assert.equal(other.ink.personalRemaining,50);
  assert.equal(other.pool.remaining,73);
  assert.equal(mine.coupons.length,1);
  assert.equal((await call('me',undefined,alice.session,2)).body.user.ink.personalRemaining,50);
  assert.equal((await call('owner/deduct-ink',input,admin.session,2)).status,409);
});

test('removing a mark clears its comments, advances the wall cursor, and keeps publication retries from restoring it', async () => {
  const {register,call,sql}=testSite();
  const admin=await register(adminEmail,'Admin'), artist=await register('artist@example.org','Artist');
  const mark={...textMark(1,'exp'),kind:'draw',content:{strokes:[{brush:'pen',color:'#111111',width:2,points:[[10,10],[40,50]]}]}};
  const post=(await call('posts',mark,artist.session)).body.post;
  const visible=(await call('posts?board=exp')).body;
  const comments='posts/'+post.id+'/comments';
  assert.equal((await call(comments,{requestId:crypto.randomUUID(),text:'public reply'},artist.session)).status,200);
  const remove=(input={postId:post.id})=>call('owner/remove-post',input,admin.session);
  assert.equal((await remove({postId:post.id,expectedMemberId:artist.user.id})).status,409);
  assert.equal((await call('owner/remove-post',{postId:post.id},artist.session)).status,403);
  const [removed,waiter] = await Promise.all([remove(),call(comments,{requestId:crypto.randomUUID(),text:'simultaneous'},artist.session)]);
  assert.deepEqual(removed.body,{removedId:post.id,board:'exp'});
  assert.ok([200,404].includes(waiter.status));
  const changes=(await call('posts?board=exp&after='+visible.through)).body;
  assert.deepEqual(changes.posts,[]);
  assert.deepEqual(changes.removedIds,[post.id]);
  assert.ok(changes.through>visible.through);
  assert.equal((await call('posts',mark,artist.session)).status,410);
  assert.equal((await call(comments)).status,404);
  assert.equal((await call(comments,{requestId:crypto.randomUUID(),text:'late'},artist.session)).status,404);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').get(post.id).n,0);
  assert.equal((await remove()).status,200);
  assert.equal((await call('posts?board=exp')).body.through,changes.through);
  const newMark=(await call('posts',textMark(1,'exp'),artist.session)).body.post;
  assert.ok(newMark.sequence>changes.through);
  assert.equal((await call('posts?board=snell')).body.removedIds.length,0);
});

test('a shared PDF stays public exactly while there is a published use', async () => {
  const {register,call}=testSite();
  const admin=await register(adminEmail,'Admin'), artist=await register('pdf@wall.example','Artist');
  const file=(await call('files',new TextEncoder().encode('%PDF-1.4\n%%EOF'),artist.session)).body;
  const draft={...textMark(1,'snell'),kind:'pdf',w:.04,h:.04,content:{fileId:file.id,name:'Portfolio.pdf'}};
  const one=(await call('posts',draft,artist.session)).body.post;
  const two=(await call('posts',{...draft,requestId:crypto.randomUUID(),board:'exp'},artist.session)).body.post;
  const url='files/'+file.id;
  assert.equal((await call('owner/remove-post',{postId:one.id},admin.session)).status,200);
  assert.equal((await call(url)).status,200);
  assert.equal((await call('owner/remove-post',{postId:two.id},admin.session)).status,200);
  assert.equal((await call(url)).status,404);
  assert.equal((await call(url,undefined,artist.session)).status,200);
});

test('published limits charge new posts, reject stale quotes, and preserve prior receipts',async()=>{
  const {call,register,sql}=testSite();
  const user=await register('limit-trial@example.org','Limit trial');
  const sample={...textMark(2),expectedInkCost:4};
  const before=await call('posts',sample,user.session);
  assert.equal(before.status,200);
  sql.prepare("INSERT INTO lab_settings(kind,draft,published,revision) VALUES('limits',?,NULL,1)").run('{"pixelsPerInk":12}');
  const draftOnly=await call('posts',{...sample,requestId:crypto.randomUUID()},user.session);
  assert.equal(draftOnly.body.post.cost,4);
  sql.prepare("UPDATE lab_settings SET published=draft,revision=revision+1 WHERE kind='limits'").run();
  const latest={...sample,requestId:crypto.randomUUID()};
  assert.equal((await call('posts',latest,user.session)).status,409);
  assert.equal((await call('me',undefined,user.session)).body.user.ink.remaining,42);
  assert.equal((await call('posts',{...latest,expectedInkCost:40},user.session)).body.post.cost,40);
  const retry=await call('posts',sample,user.session);
  assert.equal(retry.body.post.id,before.body.post.id);
  assert.equal(retry.body.post.cost,4);
  assert.equal(retry.body.user.ink.remaining,2);
  sql.prepare("UPDATE lab_settings SET published=? WHERE kind='limits'").run('{"pdfMaxKiB":1}');
  const bytes=new Uint8Array(1025); bytes.set(new TextEncoder().encode('%PDF-'));
  assert.equal((await call('files',bytes,user.session)).status,413);
});

test('studio drafts are private, publishing is owner-only and a stale tab cannot replace live settings', async () => {
  const {call,register}=testSite();
  const admin=await register(adminEmail,'Owner'), guest=await register('reader@example.org','Reader');
  const values={flow:66,spread:120,smoothing:30,defaultBrush:'mop',defaultWidth:12};
  const draft={revision:0,action:'draft',value:values};
  assert.equal((await call('owner/labs/brushes',draft)).status,401);
  assert.equal((await call('owner/labs/brushes',draft,guest.session)).status,403);
  const saved=await call('owner/labs/brushes',draft,admin.session);
  assert.equal(saved.status,200);
  assert.deepEqual(saved.body.draft,values);
  assert.equal((await call('labs/published')).body.settings.brushes,undefined);
  assert.equal((await call('owner/labs/brushes',{...draft,action:'apply'},admin.session)).status,409);
  assert.equal((await call('owner/labs/brushes',{...draft,action:'apply',revision:1},admin.session)).status,200);
  assert.deepEqual((await call('labs/published')).body.settings.brushes,values);
  await call('owner/labs/brushes',{...draft,revision:2,value:{...values,flow:20}},admin.session);
  assert.deepEqual((await call('labs/published')).body.settings.brushes,values);
  await call('owner/labs/brushes',{revision:3,action:'apply',value:null},admin.session);
  assert.equal((await call('labs/published')).body.settings.brushes,undefined);
});

test('activity is private, counts each visitor once, attributes shared charges and survives post removal', async () => {
  const {call,register}=testSite();
  const admin=await register(adminEmail,'Owner');
  const alex=await register('alex@example.org','Alex');
  const lee=await register('lee@example.org','Lee',alex.user.inviteCode);
  assert.equal((await call('owner/activity')).status,401);
  assert.equal((await call('owner/activity',undefined,lee.session)).status,403);
  assert.equal((await call('owner/posts',undefined,lee.session)).status,403);
  await call('pool',{friendId:lee.user.id},alex.session);
  await call('pool',{friendId:alex.user.id},lee.session);
  const mark=textMark(40);
  const post=await call('posts',mark,alex.session,2);
  assert.equal(post.status,200);assert.equal(post.body.post.cost,80);
  await call('posts',mark,alex.session,2);
  await call('posts',textMark(5),admin.session,2);
  await call('me',undefined,alex.session,2);
  const report=(await call('owner/activity?days=7',undefined,admin.session,2)).body;
  assert.deepEqual(report.overview,{total:3,newToday:0,activeToday:2,inkToday:80});
  assert.equal(report.signups[0].signups,3);
  assert.deepEqual(report.members.map(m=>[m.name,m.ink,m.posts]).sort(),[['Alex',50,1],['Lee',30,0],['Owner',0,1]]);
  const listed=await call('owner/posts?member='+alex.user.id,undefined,admin.session,2);
  assert.equal(listed.body.posts[0].id,post.body.post.id);
  await call('owner/remove-post',{postId:post.body.post.id,expectedMemberId:admin.user.id},admin.session,2);
  assert.equal((await call('owner/posts?member='+alex.user.id,undefined,admin.session,2)).body.posts.length,0);
  const after=await call('owner/activity?q=Alex',undefined,admin.session,2);
  assert.equal(after.body.members[0].ink,50);
});

test('verified members own their brush profile across sessions, conflicts, resets and account changes', async () => {
  const {call,register,proof}=testSite();
  const a=await register('brush-a@example.org','Ada');
  const b=await register('brush-b@example.org','Blaine');
  const settings={brush:'chisel',color:'#6C22AF',width:12,flow:80,spread:96,smoothing:20};
  const path='me/brushes', input={revision:0,expectedMemberId:a.user.id,settings};
  assert.equal((await call(path)).status,401);
  assert.equal((await call(path,input)).status,401);
  assert.equal((await call(path,input,b.session)).status,409);
  assert.deepEqual((await call(path,undefined,a.session)).body,{revision:0,memberId:a.user.id,settings:null});
  const [one,two]=await Promise.all([call(path,input,a.session),call(path,input,a.session)]);
  assert.deepEqual([one.status,two.status].sort(),[200,409]);
  const otherDevice=await proof('brush-a@example.org',2);
  const saved=(await call(path,undefined,otherDevice.cookie)).body;
  assert.equal(saved.revision,1);assert.deepEqual(saved.settings,{...settings,color:'#6c22af'});
  assert.equal((await call(path,undefined,b.session)).body.settings,null);
  assert.equal((await call(path,{...input,revision:1,settings:{}},a.session)).status,400);
  assert.equal((await call(path,{...input,revision:1,settings:null},a.session)).body.revision,2);
  assert.equal((await call(path,undefined,otherDevice.cookie)).body.settings,null);
});

test('the admin directory sorts all matching members and period activity deduplicates returns', async () => {
  const {call,register,sql}=testSite();
  const owner=await register(adminEmail,'Wall owner'), painter=await register('directory@example.org','Painter');
  const firstDay=campusDay(new Date('2026-11-01T16:00:00Z'));
  sql.prepare('INSERT INTO member_daily(day,member_id,active,posts,ink) VALUES(?,?,1,2,17)').run(firstDay+1,painter.user.id);
  const read=(await call('owner/activity?days=7&sort=ink&page=1',undefined,owner.session,2)).body;
  assert.equal(read.overview.activeToday,2);assert.equal(read.period.active,2);
  assert.deepEqual(read.period,{active:2,ink:17,posts:2,newMembers:2});
  assert.equal(read.members[0].id,painter.user.id);assert.equal(read.members[0].lastActive,firstDay+1);
  assert.equal(read.matched,2);assert.equal(read.hasMore,false);
  assert.equal((await call('owner/activity?q=directory%40example.org&sort=name',undefined,owner.session,2)).body.matched,1);
  for(const invalid of ['page=-1','sort=constructor','days=2','sort=ink&after=id'])assert.equal((await call('owner/activity?'+invalid,undefined,owner.session)).status,400);
});

test('timeline is admin-only, paginates ties, and reflects a post, signup and comment once across retries',async()=>{
  const {register,call,proof}=testSite();
  const admin=await register(adminEmail,'Admin');
  const artist=await register('timeline-artist@example.test','Avery');
  const post=textMark(2,'snell');
  const published=await Promise.all([1,2].map(()=>call('posts',post,artist.session)));
  const mark=published[0].body.post;
  const reply={requestId:crypto.randomUUID(),text:'Meet at the café?'};
  const comments='posts/'+mark.id+'/comments';
  await Promise.all([1,2].map(()=>call(comments,reply,admin.session)));
  const get=async (query='')=>(await call('owner/timeline'+query,undefined,admin.session)).body;
  for(const endpoint of ['owner/timeline','owner/timeline/wall']){
    assert.equal((await call(endpoint)).status,401);
    assert.equal((await call(endpoint,undefined,artist.session)).status,403);
  }
  const first=await get('?limit=2');
  const [comment,publication]=first.events;
  assert.deepEqual([comment.type,comment.memberId,comment.excerpt,comment.postId],['comment',admin.user.id,reply.text,mark.id]);
  assert.deepEqual([publication.type,publication.name,publication.board,publication.postSequence,publication.excerpt],
    ['post','Avery','snell',mark.sequence,'X']);
  assert.equal(publication.at,mark.createdAt);
  assert.equal(comment.at,'2026-11-01T16:00:00.000Z');
  await call('posts',textMark(1),artist.session);
  const second=await get('?limit=2&before='+encodeURIComponent(first.next));
  assert.equal(second.next,null);
  assert.deepEqual(second.events.map(e=>[e.type,e.name,e.at]),[
    ['registration','Avery',mark.createdAt],['registration','Admin',mark.createdAt]
  ]);
  assert.deepEqual((await get('?board=snell')).events,first.events);
  assert.deepEqual((await get('?board=snell&type=post')).events,[publication]);
  assert.deepEqual((await get('?type=comment')).events,[comment]);
  assert.doesNotMatch(JSON.stringify(await get()),/@example|@gmail|inviteCode|credential|wallet/);
  for(const query of ['?type=invalid','?board=404','?limit=101','?before=1:0','?before=wrong','/wall?through=-1']){
    assert.equal((await call('owner/timeline'+query,undefined,admin.session)).status,400);
  }
  await call('owner/remove-post',{postId:mark.id},admin.session);
  assert.deepEqual((await get('?board=snell')).events,[]);
  const replay=await get('/wall?board=snell');
  assert.deepEqual([replay.snapshotThrough,replay.posts,replay.removedIds],[0,[],[]]);
  await proof('timeline-artist@example.test',2);
  const signups=await call('owner/timeline?type=registration',undefined,admin.session,2);
  assert.deepEqual(signups.body.events,second.events);
});

test('both invitation paths, disbanding a solo team, leaving and removal log committed membership changes',async()=>{
  const {register,call}=testSite();
  const admin=await register(adminEmail,'Admin');
  const member=await register('timeline-peer@example.test','Kai');
  const use=(actor,action,data)=>call('team/'+action,data,actor.session);
  const {id:teamId}=(await use(admin,'create',{name:'Comics'})).body.user.team;
  await use(member,'create',{name:'Sketches'});
  const {token}=(await use(admin,'link',{teamId})).body;
  const join=()=>use(member,'join',{token});
  const results=await Promise.all([join(),join()]);
  assert.equal(results.filter(result=>result.status===200).length,1);
  await use(member,'leave',{teamId});
  const invited=await use(admin,'invite',{teamId,target:member.user.id});
  const inviteId=invited.body.user.team.outgoing[0].id;
  await use(member,'accept',{teamId,inviteId});
  await use(admin,'remove',{teamId,memberId:member.user.id});
  await use(admin,'disband',{teamId});
  const {events}= (await call('owner/timeline?type=team',undefined,admin.session)).body;
  assert.deepEqual(events.reverse().map(e=>[e.name,e.action,e.teamName]),[
    ['Admin','created','Comics'],['Kai','created','Sketches'],['Kai','disbanded','Sketches'],
    ['Kai','joined','Comics'],['Kai','left','Comics'],['Kai','joined','Comics'],
    ['Kai','removed','Comics'],['Admin','disbanded','Comics']
  ]);
});

test('timeline replay pages preserve the requested end frame even while more marks are published',async()=>{
  const {call,register,sql}=testSite();
  const admin=await register(adminEmail,'Admin');
  const write=sql.prepare("INSERT INTO posts(id,member_id,request_id,board,body) VALUES(?,?,?,'main',?)");
  for(let n=1;n<=61;n++){
    const id=crypto.randomUUID();
    write.run(id,admin.user.id,id,JSON.stringify({id,kind:'text',content:{text:String(n)}}));
  }
  const get=async q=>(await call('owner/timeline/wall?board=main&'+q,undefined,admin.session)).body;
  const page=await get('');
  assert.equal(page.posts.length,60);
  assert.equal(page.snapshotThrough,61);
  await call('posts',textMark(1),admin.session);
  const last=await get('after='+page.nextCursor+'&through='+page.snapshotThrough);
  assert.deepEqual(last.posts.map(mark=>mark.sequence),[61]);
  assert.equal(last.nextCursor,null);
  assert.deepEqual((await get('through=2')).posts.map(mark=>mark.sequence),[1,2]);
  assert.equal((await get('')).snapshotThrough,62);
});

test('timeline migration retains original timestamps, preserves date-only precision and skips missing dates and erased marks',()=>{
  const sql=new DatabaseSync(':memory:'),dir=new URL('../drizzle/',import.meta.url);
  try {
    for(const file of readdirSync(dir).filter(file=>/^00(0\d|1[01])_.*\.sql$/.test(file)).sort()){
      sql.exec(readFileSync(new URL(file,dir),'utf8'));
    }
    const member=sql.prepare('INSERT INTO members(id,email,name,credential,invite_code,wallet,joined_day) VALUES(?,?,?,?,?,?,?)');
    const winterDay=campusDay(new Date('2026-12-04T12:00:00Z'));
    const summerDay=campusDay(new Date('2026-07-04T12:00:00Z'));
    member.run('a','a@example.test','A','','a','{}',winterDay);
    member.run('b','b@example.test','B','','b','{}',null);
    member.run('c','c@example.test','C','','c','{}',summerDay);
    const write=sql.prepare("INSERT INTO posts(id,member_id,request_id,board,body) VALUES(?,'a',?,'main',?)");
    const postTime='2026-12-04T04:52:32.743Z'; // 11:52 pm on Dec 3 in Boston.
    const replyTime='2026-12-04T05:13:19.941Z';
    write.run('live','one',JSON.stringify({createdAt:postTime}));
    write.run('gone','two','');
    sql.prepare("INSERT INTO comments(id,post_id,member_id,request_id,text,created_at) VALUES('reply','live','b','req','hi',?)").run(replyTime);
    sql.exec(readFileSync(new URL('0012_wall_events.sql',dir),'utf8'));
    const ordered=sql.prepare('SELECT * FROM wall_events ORDER BY sort_at DESC,id DESC').all();
    assert.deepEqual(ordered.map(r=>[r.type,r.member_id,r.legacy_day]),[
      ['comment','b',null],['registration','a',winterDay],['post','a',null],['registration','c',summerDay]
    ]);
    assert.deepEqual(ordered.map(r=>campusDay(new Date(r.sort_at))),[winterDay,winterDay,winterDay-1,summerDay]);
    assert.deepEqual([ordered[0].sort_at,ordered[2].sort_at],[Date.parse(replyTime),Date.parse(postTime)]);
  } finally{sql.close();}
});

test('personal drawing history reuses published art across walls with separate receipts and private pagination', async()=>{
  const {call,register}=testSite();
  const author=await register('brush-library@example.org','Painter');
  const other=await register('other-painter@example.org','Other painter');
  await call('check-in',{},author.session);
  const admin=await register(adminEmail,'Administrator');
  const history='me/drawings';
  assert.equal((await call(history)).status,401);
  const payload={kind:'draw',board:'ryder',boardAspect:1.6,x:.26,y:.32,w:.22,h:.3,rotation:17,
    content:{space:{w:.22,h:.3},strokes:[{brush:'skinny-cap',width:4,color:'#286CA4',seed:184,
      flow:80,spread:90,points:[[100,360],[430,180],[730,400]]}]}};
  const submit=(session,p=payload)=>call('posts',{...p,requestId:crypto.randomUUID()},session);
  const first=await submit(author.session);
  assert.equal(first.status,200,JSON.stringify(first.body));
  const original=first.body.post;
  assert.equal((await submit(other.session)).status,200);
  assert.equal((await call(history+'/'+original.id)).status,401);
  assert.equal((await call(history+'/'+original.id,undefined,other.session)).status,404);
  const mine=await call(history+'/'+original.id,undefined,author.session);
  assert.deepEqual(mine.body,{memberId:author.user.id,drawing:original});
  const {drawing}=mine.body;
  const reused=await submit(author.session,{...drawing,board:'main',x:.7,y:.63,rotation:-7});
  assert.equal(reused.status,200,JSON.stringify(reused.body));
  assert.notEqual(reused.body.post.id,drawing.id);
  assert.deepEqual(reused.body.post.content,drawing.content);
  assert.equal(reused.body.post.cost,2*drawing.cost);
  assert.deepEqual((await call(history+'/'+original.id,undefined,author.session)).body.drawing,original);

  for(let n=0;n<7;n++)assert.equal((await submit(author.session)).status,200);
  const text=await submit(author.session,textMark(1,'ryder'));
  assert.equal(text.status,200);assert.equal((await call(history+'/'+text.body.post.id,undefined,author.session)).status,404);
  const page1=await call(history,undefined,author.session);
  assert.equal(page1.body.drawings.length,8);assert.equal(page1.body.memberId,author.user.id);
  const page2=await call(history+'?before='+page1.body.next,undefined,author.session);
  assert.deepEqual(page2.body.drawings,[original]);assert.equal(page2.body.next,null);
  assert.equal((await call(history+'?before=abc',undefined,author.session)).status,400);
  assert.equal((await call('owner/remove-post',{postId:original.id},admin.session)).status,200);
  assert.equal((await call(history+'/'+original.id,undefined,author.session)).status,404);
  assert.equal((await call(history,undefined,author.session)).body.next,null);
  assert.equal((await call(history+'/'+reused.body.post.id,undefined,author.session)).status,200);
});

test('Ink Teams reserve five seats including the leader and limit search and management to that leader', async () => {
  const {call,register,sql,teamEmails} = testSite();
  const leader = await register('leader@example.net','Leader');
  const users = [];
  for (let i=0; i<5; i++) users.push(await register('peer'+i+'@example.org',i<2?'Alex Chen':'Member '+i));
  const act = (action, data, actor=leader) => call('team/'+action,data,actor.session);
  assert.equal((await act('create',{name:'   '})).status,400);
  assert.equal((await act('create',{name:'Night Shift',expectedMemberId:users[0].user.id})).status,409);
  const {team} = (await act('create',{name:' Night Shift '})).body.user;
  assert.equal(team.name,'Night Shift');
  assert.equal(team.members.length,1);
  const tid = {teamId:team.id};
  const search = (mode,q,session) => call('team/search?teamId='+team.id+'&mode='+mode+'&q='+encodeURIComponent(q),undefined,session);
  assert.equal((await search('name','alex',undefined)).status,401);
  assert.equal((await search('name','alex',users[0].session)).status,403);
  const names = (await search('name','Ex Ch',leader.session)).body.members;
  assert.deepEqual(names.map(row=>row.id).sort(),users.slice(0,2).map(person=>person.user.id).sort());
  for (const row of names) assert.deepEqual(Object.keys(row).sort(),['id','name']);
  // Suggestions also exclude unavailable accounts outside the searching leader’s team.
  const others = await register('others@example.org','Alex Chen A');
  const partner = await register('partner@example.org','Alex Chen AA',others.user.inviteCode);
  const otherLeader = await register('another@example.org','Alex Chen AAA');
  await call('pool',{friendId:partner.user.id},others.session);
  await call('pool',{friendId:others.user.id},partner.session);
  const otherTeam = (await call('team/create',{name:'Another Team'},otherLeader.session)).body.user.team;
  for (const [mode,q] of [['name','Alex Chen AAA'],['id',otherLeader.user.id]]) {
    assert.deepEqual((await search(mode,q,leader.session)).body.members,[{id:otherLeader.user.id,name:'Alex Chen AAA'}]);
  }
  const anotherMember = await register('their-member@example.org','Their member');
  const otherLink = (await call('team/link',{teamId:otherTeam.id},otherLeader.session)).body.token;
  assert.equal((await call('team/join',{token:otherLink},anotherMember.session)).status,200);
  assert.deepEqual((await search('name','Alex Chen',leader.session)).body.members,names);
  const waiting = await register('waiting@example.org','Waiting');
  const fullInbox = Array.from({length:32},(_,i)=>({
    id:'invite-'+i,teamId:'team-'+i,teamName:'Team '+i,leaderId:'lead-'+i,leaderName:'Lead '+i
  }));
  sql.prepare("UPDATE members SET wallet=json_set(wallet,'$.teamInvites',json(?)) WHERE id=?")
    .run(JSON.stringify(fullInbox),waiting.user.id);
  for (const [email,reason] of [
    ['another@example.org','This person is already on a team.'],
    ['partner@example.org','This person is already sharing an Ink tank.'],
    ['waiting@example.org','This person has too many pending team invitations. Try again later.']
  ]) {
    const rejected = await act('invite',{...tid,target:email});
    assert.equal(rejected.status,409);
    assert.equal(rejected.body.error,reason);
  }
  assert.deepEqual(teamEmails,[]);
  assert.deepEqual((await call('me',undefined,leader.session)).body.user.team.outgoing,[]);
  assert.deepEqual((await call('me',undefined,waiting.session)).body.user.teamInvites,fullInbox);
  const byId = await search('id',users[0].user.id.slice(2,14).toUpperCase(),leader.session);
  assert.deepEqual(byId.body.members,[{id:users[0].user.id,name:'Alex Chen'}]);
  assert.equal((await act('invite',{...tid,target:leader.user.id})).status,400);
  const inviteIds = [];
  for (const person of users.slice(0,4)) {
    const result = await act('invite',{...tid,target:person.user.id});
    assert.equal(result.status,200,JSON.stringify(result.body));
    const pending = result.body.user.team.outgoing.at(-1);
    assert.deepEqual([pending.kind,pending.memberId,pending.name],['member',person.user.id,person.user.name]);
    inviteIds.push(pending.id);
  }
  assert.equal((await act('invite',{...tid,target:users[4].user.id})).status,409);
  const received = (await call('me',undefined,users[0].session)).body.user;
  assert.deepEqual(received.teamInvites,[{...tid,id:inviteIds[0],teamName:'Night Shift',leaderId:leader.user.id,leaderName:'Leader'}]);
  assert.equal(received.team,null);
  assert.equal((await act('accept',{...tid,inviteId:inviteIds[0]},users[4])).status,404);
  assert.equal((await act('decline',{...tid,inviteId:inviteIds[0]},users[0])).status,200);
  assert.equal((await act('cancel',{...tid,inviteId:inviteIds[1]})).status,200);
  assert.deepEqual((await call('me',undefined,users[1].session)).body.user.teamInvites,[]);
  for (const index of [0,1]) {
    const result = await act('invite',{...tid,target:users[index].user.inviteCode});
    inviteIds[index] = result.body.user.team.outgoing.at(-1).id;
  }
  for (const [index,person] of users.slice(0,4).entries()) {
    const joined = await act('accept',{...tid,inviteId:inviteIds[index]},person);
    assert.equal(joined.status,200,JSON.stringify(joined.body));
    assert.deepEqual(joined.body.user.team.outgoing,[]);
    assert.deepEqual(joined.body.user.teamInvites,[]);
  }
  const full = (await call('me',undefined,leader.session)).body.user;
  assert.equal(full.team.members.length,5);
  assert.equal(full.ink.capacity,250);
  assert.equal((await act('link',tid)).status,409);
  assert.equal((await act('remove',{...tid,memberId:users[1].user.id},users[0])).status,403);
  assert.equal((await act('invite',{...tid,target:users[4].user.id},users[0])).status,403);
  assert.equal((await act('remove',{...tid,memberId:leader.user.id})).status,400);
  assert.equal((await act('leave',tid)).status,409);
  assert.equal((await act('remove',{...tid,memberId:users[0].user.id})).body.user.team.members.length,4);
  assert.equal((await call('me',undefined,users[0].session)).body.user.team,null);
  assert.equal((await act('leave',tid,users[1])).body.user.team,null);
  const pending = (await act('invite',{...tid,target:users[4].user.id})).body.user.team.outgoing[0];
  assert.equal((await act('disband',tid,users[2])).status,403);
  assert.equal((await act('disband',tid)).body.user.team,null);
  assert.equal((await act('accept',{...tid,inviteId:pending.id},users[4])).status,404);
  for (const person of users) {
    const me = (await call('me',undefined,person.session)).body.user;
    assert.equal(me.team,null);
    assert.deepEqual(me.teamInvites,[]);
  }
});

test('email invitations reach verified and future accounts, bind the mailbox, and release the seat on delivery failure', async () => {
  let fail = false;
  const {call,register,teamEmails} = testSite(undefined,async () => { if(fail) throw Error('unavailable'); });
  const leader = await register('lead@example.org','Lead');
  const peer = await register('art@example.org','Art');
  const outsider = await register('stranger@example.org','Stranger');
  const teamId = (await call('team/create',{name:'Art Club'},leader.session)).body.user.team.id;
  const send = address => call('team/invite',{teamId,target:address},leader.session);
  const tokenFromEmail = () => new URL(teamEmails.at(-1).url).searchParams.get('teamInvite');
  assert.equal((await send('future@example.org')).status,200);
  const token = tokenFromEmail();
  assert.equal(teamEmails.at(-1).email,'future@example.org');
  const preview = await call('team/preview?token='+token);
  assert.deepEqual(preview.body.invite,{teamId,teamName:'Art Club',leaderName:'Lead',requiresEmail:true});
  assert.equal((await call('team/join',{token},outsider.session)).status,403);
  const future = await register('FUTURE@example.org','Future');
  assert.equal((await call('team/join',{token},future.session)).body.user.team.id,teamId);
  assert.equal((await call('team/preview?token='+token)).status,404);
  const sent = await send('ART@EXAMPLE.ORG');
  assert.equal(sent.status,200);
  const personal = (await call('me',undefined,peer.session)).body.user.teamInvites[0];
  const emailToken = tokenFromEmail();
  const canceled = await call('team/cancel',{teamId,inviteId:personal.id},leader.session);
  assert.deepEqual(canceled.body.user.team.outgoing,[]);
  assert.equal((await call('team/join',{token:emailToken},peer.session)).status,404);
  assert.deepEqual((await call('me',undefined,peer.session)).body.user.teamInvites,[]);
  fail = true;
  assert.equal((await send('art@example.org')).status,503);
  assert.deepEqual((await call('me',undefined,leader.session)).body.user.team.outgoing,[]);
  assert.deepEqual((await call('me',undefined,peer.session)).body.user.teamInvites,[]);
  assert.equal((await call('team/preview?token='+tokenFromEmail())).status,404);
});

for (const channel of ['email','member ID','share link']) {
  test('a solo leader can switch teams by '+channel+' without resetting Ink or leaving old invitations active',async()=>{
    const {call,register,teamEmails}=testSite();
    const lead=await register('team-lead@example.org','Lead');
    const recipient=await register('solo@example.org','Solo artist');
    const friend=await register('friend@example.org','Friend');
    const me=async user=>(await call('me',undefined,user.session)).body.user;
    const start=async (user,name)=>(await call('team/create',{name},user.session)).body.user.team;
    assert.equal((await call('posts',textMark(8,'snell'),recipient.session)).status,200);
    const old=await start(recipient,'Original studio');
    assert.equal((await call('posts',textMark(30,'snell'),recipient.session)).body.user.team.remaining,20);
    const newTeam=await start(lead,'New studio');
    const oldLink=(await call('team/link',{teamId:old.id},recipient.session)).body.token;
    for(const target of [friend.user.id,lead.user.id]){
      assert.equal((await call('team/invite',{teamId:old.id,target},recipient.session)).status,200);
    }
    let action,acceptance;
    if(channel==='share link'){
      const link=await call('team/link',{teamId:newTeam.id},lead.session);
      assert.equal(link.status,200);
      action='join';acceptance={token:link.body.token};
    }else{
      const target=channel==='email'?'solo@example.org':recipient.user.id;
      const invitation=await call('team/invite',{teamId:newTeam.id,target},lead.session);
      assert.equal(invitation.status,200,JSON.stringify(invitation.body));
      const [incoming]=(await me(recipient)).teamInvites;
      assert.equal(incoming.teamId,newTeam.id);
      if(channel==='email'){
        assert.equal(teamEmails.length,1);
        action='join';acceptance={token:new URL(teamEmails[0].url).searchParams.get('teamInvite')};
      }else{
        action='accept';acceptance={teamId:incoming.teamId,inviteId:incoming.id};
      }
    }
    const stale=await call('team/'+action,{...acceptance,expectedCurrentTeamId:null},recipient.session);
    assert.equal(stale.status,409);
    assert.equal(stale.body.error,'Your current team changed. Reopen the invitation.');
    const before=(await me(recipient)).team;
    assert.equal(before.id,old.id);
    assert.equal(before.outgoing.length,3);
    assert.equal((await me(friend)).teamInvites.length,1);
    assert.equal((await call('team/preview?token='+oldLink)).status,200);

    const joined=await call('team/'+action,{...acceptance,expectedCurrentTeamId:old.id},recipient.session);
    assert.equal(joined.status,200,JSON.stringify(joined.body));
    const team=joined.body.user.team;
    assert.equal(team.id,newTeam.id);
    assert.deepEqual(team.members.map(m=>[m.id,m.contributed]),[[lead.user.id,50],[recipient.user.id,20]]);
    assert.equal(team.remaining,70);
    assert.deepEqual(joined.body.user.teamInvites,[]);
    for(const person of [lead,friend])assert.deepEqual((await me(person)).teamInvites,[]);
    assert.equal((await call('team/preview?token='+oldLink)).status,404);
    assert.equal((await call('team/join',{token:oldLink},friend.session)).status,404);
    assert.equal((await call('posts',textMark(8,'snell'),recipient.session)).body.user.team.remaining,62);
    const left=await call('team/leave',{teamId:newTeam.id},recipient.session);
    assert.equal(left.body.user.ink.remaining,42);
    assert.equal((await start(recipient,'Third studio')).remaining,12);
  });
}

test('an invitation cannot move a former solo leader who has gained a teammate',async()=>{
  const {call,register}=testSite();
  const artist=await register('artist@example.org','Artist');
  const joiner=await register('joiner@example.org','Joiner');
  const host=await register('host@example.org','Host');
  const source=(await call('team/create',{name:'Source'},artist.session)).body.user.team;
  const destination=(await call('team/create',{name:'Destination'},host.session)).body.user.team;
  const invitation=await call('team/invite',{teamId:destination.id,target:artist.user.id},host.session);
  assert.equal(invitation.status,200);
  const inviteId=invitation.body.user.team.outgoing[0].id;
  const sourceLink=(await call('team/link',{teamId:source.id},artist.session)).body.token;
  const destinationLink=(await call('team/link',{teamId:destination.id},host.session)).body.token;
  assert.equal((await call('team/join',{token:sourceLink},joiner.session)).status,200);
  for(const [action,input] of [['accept',{teamId:destination.id,inviteId}],['join',{token:destinationLink}]]){
    const rejected=await call('team/'+action,{...input,expectedCurrentTeamId:source.id},artist.session);
    assert.equal(rejected.status,409);
    assert.equal(rejected.body.error,'Your team has other members. Leave it before joining another team.');
  }
  const stillHere=(await call('me',undefined,artist.session)).body.user;
  assert.deepEqual(stillHere.team.members.map(m=>m.id),[artist.user.id,joiner.user.id]);
  assert.equal(stillHere.teamInvites[0].id,inviteId);
  const elsewhere=(await call('me',undefined,host.session)).body.user.team;
  assert.deepEqual(elsewhere.members.map(m=>m.id),[host.user.id]);
  assert.equal(elsewhere.outgoing.length,2);
});

test('share links require consent and sign-in, can be revoked and only admit one member under concurrent redemption', async () => {
  const {call,register} = testSite();
  const lead = await register('lead@example.net','Lead');
  const peers = [await register('peer1@example.net','Peer 1'),await register('peer2@example.net','Peer 2')];
  const teamId = (await call('team/create',{name:'Sketchbook'},lead.session)).body.user.team.id;
  const link = () => call('team/link',{teamId},lead.session);
  const first = await link();
  const {token} = first.body;
  assert.deepEqual(first.body.user.team.outgoing[0],{kind:'link',id:token.split('.')[1],name:'Share link',token});
  assert.deepEqual((await call('team/preview?token='+token)).body.invite,{teamId,teamName:'Sketchbook',leaderName:'Lead',requiresEmail:false});
  assert.equal((await call('team/join',{token})).status,401);
  assert.equal((await call('team/join',{token,expectedMemberId:peers[1].user.id},peers[0].session)).status,409);
  assert.equal((await call('me',undefined,lead.session)).body.user.ink.remaining,50);
  const joined = await Promise.all(peers.map(person => call('team/join',{token},person.session)));
  assert.deepEqual(joined.map(result=>result.status).sort(),[200,404]);
  assert.equal((await call('me',undefined,lead.session)).body.user.team.members.length,2);
  const spare = await link();
  const inviteId = spare.body.user.team.outgoing[0].id;
  await call('team/cancel',{teamId,inviteId},lead.session);
  assert.equal((await call('team/preview?token='+spare.body.token)).status,404);
  const last = await link();
  const disband = await call('team/disband',{teamId},lead.session);
  assert.equal(disband.body.user.ink.remaining,50);
  assert.equal((await call('team/preview?token='+last.body.token)).status,404);
});

test('team posts debit the author then the leader and joining order, attribute charges once, and preserve private owner Ink', async () => {
  const {call,register,sql} = testSite();
  const owner = await register(adminEmail,'Owner');
  const peer = await register('peer@example.net','Peer');
  const painter = await register('painter@example.net','Painter');
  const teamId = (await call('team/create',{name:'Night Paint'},owner.session)).body.user.team.id;
  for (const person of [peer,painter]) {
    const {token} = (await call('team/link',{teamId},owner.session)).body;
    assert.equal((await call('team/join',{token},person.session)).status,200);
  }
  const privatePost = await call('posts',textMark(60),owner.session);
  assert.equal(privatePost.body.user.ink.unlimited,true);
  assert.equal(privatePost.body.user.team.remaining,150);
  const initialRoster = privatePost.body.user.team.members;
  assert.deepEqual(initialRoster.map(m => [m.name,m.contributed]),[['Owner',50],['Peer',50],['Painter',50]]);
  assert.deepEqual((await call('me',undefined,peer.session)).body.user.team.members,initialRoster);
  const mark = textMark(60);
  const retries = await Promise.all([1,2].map(()=>call('posts',mark,painter.session)));
  assert.deepEqual(retries.map(r=>r.status),[200,200]);
  assert.equal(retries[0].body.post.id,retries[1].body.post.id);
  const user = retries[0].body.user;
  assert.equal(user.ink.remaining,30);
  assert.deepEqual(user.team.members.map(m => [m.name,m.contributed]),[['Owner',50],['Peer',50],['Painter',50]]);
  const daily = sql.prepare('SELECT m.name,d.ink,d.posts FROM member_daily d JOIN members m ON m.id=d.member_id ORDER BY m.name').all();
  assert.deepEqual(daily.map(row=>[row.name,row.ink,row.posts]),[['Owner',50,1],['Painter',50,1],['Peer',20,0]]);
  const setting = await call('owner/ink',{mode:'limited',cap:12,revision:0,requestId:crypto.randomUUID()},owner.session);
  assert.equal(setting.body.user.ink.remaining,12);
  const privateLimited = await call('posts',textMark(6),owner.session);
  assert.equal(privateLimited.body.user.ink.remaining,0);
  assert.equal(privateLimited.body.user.team.remaining,30);
  assert.deepEqual(privateLimited.body.user.team.members,user.team.members);
  const simultaneous = await Promise.all([peer,painter].map(person=>call('posts',textMark(15),person.session)));
  assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
  assert.equal((await call('me',undefined,painter.session)).body.user.team.remaining,0);
  const fresh = (await call('me',undefined,peer.session,2)).body.user;
  assert.equal(fresh.team.remaining,150);
  const separate = (await call('team/leave',{teamId},peer.session,2)).body.user;
  assert.equal(separate.team,null);
  assert.equal(separate.ink.remaining,50);
});

test('legacy pools and Ink Teams cannot claim the same wallet in a race', async () => {
  const {call,register} = testSite();
  const lead = await register('lead@example.net','Lead');
  const inviter = await register('friend@example.net','Friend');
  const peer = await register('peer@example.net','Peer',inviter.user.inviteCode);
  const teamId = (await call('team/create',{name:'Pals'},lead.session)).body.user.team.id;
  await call('team/invite',{teamId,target:peer.user.id},lead.session);
  await call('pool',{friendId:peer.user.id},inviter.session);
  const incoming = (await call('me',undefined,peer.session)).body.user.teamInvites[0];
  const race = await Promise.all([
    call('pool',{friendId:inviter.user.id},peer.session),
    call('team/accept',{teamId,inviteId:incoming.id},peer.session)
  ]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const joined = (await call('me',undefined,peer.session)).body.user;
  assert.equal(Number(!!joined.pool)+Number(!!joined.team),1);
  assert.equal(joined.ink.capacity,100);
  if (joined.pool) {
    assert.equal((await call('team/create',{name:'Second'},peer.session)).status,409);
    await call('pool/leave',{},peer.session);
    assert.equal((await call('team/accept',{teamId,inviteId:incoming.id},peer.session)).status,200);
  } else {
    assert.equal((await call('pool',{friendId:inviter.user.id},peer.session)).status,409);
  }
});

test('concurrent posting and removal charge the team at most once and leave the removed personal wallet intact', async () => {
  const {call,register,sql} = testSite();
  const lead = await register('lead@example.net','Lead');
  const peer = await register('peer@example.net','Peer');
  const teamId = (await call('team/create',{name:'Mural'},lead.session)).body.user.team.id;
  const {token} = (await call('team/link',{teamId},lead.session)).body;
  await call('team/join',{token},peer.session);
  const [post,removal] = await Promise.all([
    call('posts',textMark(45),peer.session),call('team/remove',{teamId,memberId:peer.user.id},lead.session)
  ]);
  assert.equal(removal.status,200);
  assert.ok([200,409].includes(post.status));
  const people = await Promise.all([lead,peer].map(person=>call('me',undefined,person.session)));
  assert.equal(people[0].body.user.team.remaining,post.status===200 ? 10 : 50);
  assert.equal(people[1].body.user.ink.remaining,50);
  assert.equal(sql.prepare('SELECT SUM(ink) AS total FROM member_daily').get().total,post.status===200 ? 90 : 0);
  assert.equal((await call('posts',textMark(45),peer.session)).status,409);
});

test('a daily team contribution travels only once across leave, rejoin and switching teams even when personal Ink is almost empty', async () => {
  const {call, register} = testSite();
  const peer = await register('travelling@example.net','Traveller');
  const a = await register('first-room@example.net','First');
  const b = await register('second-room@example.net','Second');

  async function teamFor(leader, name) {
    const response = await call('team/create',{name},leader.session);
    assert.equal(response.status,200);
    return response.body.user.team.id;
  }
  async function join(leader, teamId) {
    const invite = await call('team/link',{teamId},leader.session);
    const response = await call('team/join',{token:invite.body.token},peer.session);
    assert.equal(response.status,200);
    return response.body.user.team;
  }
  const leave = (teamId, day=1) => call('team/leave',{teamId},peer.session,day);
  const ownContribution = team => team.members.find(m=>m.id === peer.user.id).contributed;
  const aId = await teamFor(a,'First wall'), bId = await teamFor(b,'Second wall');

  const solo = await call('posts',textMark(49,'snell'),peer.session);
  assert.equal(solo.body.user.ink.remaining,1);
  const first = await join(a,aId);
  assert.deepEqual([ownContribution(first),first.remaining,first.capacity],[50,100,100]);

  const mark = textMark(12,'snell');
  const posts = await Promise.all([0,1].map(()=>call('posts',mark,peer.session)));
  assert.ok(posts.every(r=>r.status===200 && r.body.post.id===posts[0].body.post.id));
  const used = posts[0].body.user.team;
  assert.deepEqual([ownContribution(used),used.remaining,used.capacity],[50,88,100]);
  assert.equal((await leave(aId)).body.user.ink.remaining,1);
  assert.equal((await call('me',undefined,a.session)).body.user.team.remaining,50);

  const again = await join(a,aId);
  assert.deepEqual([ownContribution(again),again.remaining,again.capacity],[50,88,100]);
  assert.equal((await leave(aId)).body.user.ink.remaining,1);
  const second = await join(b,bId);
  assert.deepEqual([ownContribution(second),second.remaining,second.capacity],[38,88,88]);

  const simultaneous = await Promise.all([0,1].map(()=>call('posts',textMark(35),peer.session)));
  assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
  assert.equal((await call('me',undefined,b.session)).body.user.team.remaining,18);
  assert.equal((await leave(bId)).body.user.ink.remaining,1);
  const backWithA = await join(a,aId);
  // 12 spent in A, 38 spent in B. Neither team's expense is spendable again.
  assert.deepEqual([ownContribution(backWithA),backWithA.remaining,backWithA.capacity],[12,50,62]);
  await leave(aId);
  const backWithB = await join(b,bId);
  assert.deepEqual([ownContribution(backWithB),backWithB.remaining,backWithB.capacity],[38,18,88]);
  const nextDay = (await call('me',undefined,peer.session,2)).body.user.team;
  assert.deepEqual([ownContribution(nextDay),nextDay.remaining,nextDay.capacity],[50,100,100]);
  assert.equal((await leave(bId,2)).body.user.ink.remaining,50);
});

test('a former leader cannot mint a second daily contribution by disbanding and creating a new team', async () => {
  const {call,register} = testSite();
  const leader = await register('rebuild@example.net','Builder');
  const create = () => call('team/create',{name:'Studio'},leader.session);
  const original = (await create()).body.user.team;
  await call('posts',textMark(49,'snell'),leader.session);
  const disbanded = await call('team/disband',{teamId:original.id},leader.session);
  assert.equal(disbanded.body.user.ink.remaining,50);
  const rebuilt = (await create()).body.user.team;
  assert.notEqual(original.id,rebuilt.id);
  assert.deepEqual([rebuilt.members[0].contributed,rebuilt.remaining],[1,1]);
  assert.equal((await call('posts',textMark(2,'snell'),leader.session)).status,409);
});

test('an existing team starts the changeover with the same usable Ink and gets distinct ledgers on the next Boston day', async () => {
  const {call,register,sql} = testSite();
  const lead = await register('old-leader@example.net','Leader');
  const peer = await register('old-peer@example.net','Peer');
  const teamId = crypto.randomUUID();
  const ids = [lead.user.id,peer.user.id];
  for (const [index,id] of ids.entries()) {
    const wallet = JSON.parse(sql.prepare('SELECT wallet FROM members WHERE id=?').get(id).wallet);
    delete wallet.teamCharges; // Wallets saved before independent team allowances had no team expense ledger.
    wallet.spent = index ? 49 : 12;
    wallet.team = index ? {id:teamId,leaderId:ids[0]} : {id:teamId,leaderId:ids[0],name:'Legacy team',members:ids,outgoing:[]};
    sql.prepare('UPDATE members SET wallet=? WHERE id=?').run(JSON.stringify(wallet),id);
  }
  const first = (await call('me',undefined,peer.session)).body.user.team;
  assert.equal(first.remaining,39);
  const post = await call('posts',textMark(1,'snell'),peer.session);
  assert.equal(post.status,200);
  assert.equal(post.body.user.team.remaining,38);
  assert.equal((await call('team/leave',{teamId},peer.session)).body.user.ink.remaining,1);
  const link = (await call('team/link',{teamId},lead.session)).body.token;
  assert.equal((await call('team/join',{token:link},peer.session)).body.user.team.remaining,38);
  const tomorrow = (await call('me',undefined,lead.session,2)).body.user.team;
  assert.equal(tomorrow.remaining,100);
  assert.deepEqual(tomorrow.members.map(m=>m.contributed),[50,50]);
});

test('check-in and ticket redemption increase the daily team allowance only once across parallel claims and a later rejoin', async () => {
  const {call,register} = testSite();
  const lead = await register('check-leader@example.net','Leader');
  const peer = await register('daily-painter@northeastern.edu','Painter');
  const coupon = peer.user.coupons[0];
  assert.equal(coupon.amount,50);
  const {id:teamId} = (await call('team/create',{name:'Daily'},lead.session)).body.user.team;
  const join = async () => {
    const {token} = (await call('team/link',{teamId},lead.session)).body;
    const response = await call('team/join',{token},peer.session);
    assert.equal(response.status,200);
    return response.body.user.team;
  };
  await join();
  await Promise.all([0,1].map(()=>call('check-in',{},peer.session)));
  const claims = await Promise.all([0,1].map(()=>call('coupons/redeem',{id:coupon.id},peer.session)));
  assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
  const full = (await call('me',undefined,lead.session)).body.user.team;
  assert.deepEqual([full.capacity,full.remaining,full.members[1].contributed],[160,160,110]);
  const post = await call('posts',textMark(15,'snell'),peer.session);
  assert.equal(post.body.user.team.remaining,145);
  const left = (await call('team/leave',{teamId},peer.session)).body.user;
  assert.equal(left.ink.remaining,110);
  const rejoined = await join();
  assert.deepEqual([rejoined.capacity,rejoined.remaining,rejoined.members[1].contributed],[160,145,110]);
});

test('two simultaneous invitations cannot put one daily contribution into both teams', async () => {
  const {call,register} = testSite();
  const person = await register('two-tabs@example.net','Two tabs');
  const leaders = await Promise.all(['first','second'].map(name=>register(name+'-invite@example.net',name)));
  const tokens = await Promise.all(leaders.map(async leader => {
    const {team} = (await call('team/create',{name:leader.user.name},leader.session)).body.user;
    return (await call('team/link',{teamId:team.id},leader.session)).body.token;
  }));
  const joins = await Promise.all(tokens.map(token=>call('team/join',{token},person.session)));
  assert.deepEqual(joins.map(response=>response.status).sort(),[200,409]);
  const teams = await Promise.all(leaders.map(async leader=>(await call('me',undefined,leader.session)).body.user.team));
  assert.equal(teams.reduce((sum,team)=>sum+team.remaining,0),150);
  assert.equal(teams.filter(team=>team.members.some(m=>m.id===person.user.id)).length,1);
});

test('comment inbox identifies the post owner, paginates across walls and keeps read receipts private and durable',async()=>{
  const {call,register}=testSite();
  const owner=await register('author@example.org','Alex'),peer=await register('visitor@example.org','Sam');
  const other=await register('third@example.org','Sam'),admin=await register(adminEmail,'Admin');
  const main=(await call('posts',textMark(1,'main'),owner.session)).body.post;
  const ryder=(await call('posts',textMark(1,'ryder'),owner.session)).body.post;
  const notify=async(post,user,text,key=crypto.randomUUID())=>
    (await call('posts/'+post.id+'/comments',{requestId:key,text,expectedMemberId:user.user.id},user.session)).body.comment;
  const get=(path,user)=>call(path,undefined,user?.session);
  const count=async user=>(await get('me',user)).body.user.unreadComments;
  const list=(user,q='')=>get('me/notifications'+q,user);
  const lookup=(seq,user)=>get('me/notifications/'+seq+'/post',user);
  const read=(user,post,from,through,expectedMemberId=user.user.id)=>
    call('me/notifications/read',{postId:post.id,from,through,expectedMemberId},user.session);
  await notify(main,owner,'Author replying to their own post.');
  const request=crypto.randomUUID();
  const [first,retried]=await Promise.all([notify(main,peer,'A comment',request),notify(main,peer,'A comment',request)]);
  assert.equal(first.id,retried.id);
  const second=await notify(ryder,other,'Good colors! '.repeat(30));
  const third=await notify(ryder,peer,'In a second window.');
  assert.equal(await count(owner),3);assert.equal(await count(peer),0);
  assert.equal((await list(null)).status,401);
  const page=(await list(owner,'?limit=2')).body;
  assert.equal(page.memberId,owner.user.id);
  assert.deepEqual(page.items.map(i=>[i.sequence,i.board,i.postId,i.unread]),[
    [third.sequence,'ryder',ryder.id,true],[second.sequence,'ryder',ryder.id,true]]);
  assert.equal(page.items[1].excerpt.length,160);
  const older=(await list(owner,'?limit=2&before='+page.nextCursor)).body;
  assert.deepEqual(older.items.map(i=>i.sequence),[first.sequence]);assert.equal(older.nextCursor,null);
  assert.deepEqual((await list(other)).body.items,[]);
  for(const user of [peer,other,admin]) assert.equal((await lookup(second.sequence,user)).status,404);
  assert.equal((await lookup(second.sequence,null)).status,401);
  const found=await lookup(second.sequence,owner);
  assert.equal(found.body.post.id,ryder.id);assert.equal(found.body.post.board,'ryder');
  const publicComments=await get('posts/'+ryder.id+'/comments');
  assert.ok(publicComments.body.comments.every(c=>!('notifyTo' in c || 'notification_read' in c || 'unread' in c || 'email' in c)));
  assert.equal((await read(other,ryder,second.sequence,third.sequence,owner.user.id)).status,409);
  await read(other,ryder,second.sequence,third.sequence);assert.equal(await count(owner),3);
  const before=await count(owner);
  assert.equal((await read(owner,ryder,second.sequence,second.sequence)).body.unreadComments,before-1);
  assert.equal((await read(owner,ryder,second.sequence,second.sequence)).body.unreadComments,before-1);
  assert.deepEqual((await list(owner)).body.items.map(item=>item.unread),[true,false,true]);
  const next=await notify(ryder,peer,'Just arrived.');
  assert.equal(await count(owner),3);
  await read(owner,ryder,first.sequence,third.sequence);
  assert.deepEqual((await list(owner)).body.items.filter(i=>i.unread).map(i=>i.sequence),[next.sequence,first.sequence]);
  assert.equal((await call('owner/remove-post',{postId:ryder.id},admin.session)).status,200);
  assert.equal((await lookup(next.sequence,owner)).status,404);
  assert.equal(await count(owner),1);assert.deepEqual((await list(owner)).body.items.map(i=>i.postId),[main.id]);
  for(const q of ['?limit=0','?before=-2','?before=oops']) assert.equal((await list(owner,q)).status,400);
});

test('a notification can open the exact comment and page backwards and forwards without losing any replies',async()=>{
  const {call,register}=testSite(),author=await register('at@example.org','Pat');
  const post=(await call('posts',textMark(1),author.session)).body.post,path='posts/'+post.id+'/comments';
  const seq=[];
  for(let i=0;i<9;i++) {
    const {body}=await call(path,{text:'Message '+i,requestId:crypto.randomUUID()},author.session);
    seq.push(body.comment.sequence);
  }
  const get=async q=>(await call(path+q)).body;
  const focused=await get('?from='+seq[5]+'&limit=2');
  assert.deepEqual(focused.comments.map(c=>c.sequence),seq.slice(5,7));assert.equal(focused.previousCursor,seq[5]);
  let older=focused.previousCursor,prior=[];
  while(older!==null){
    const page=await get('?before='+older+'&limit=2');prior=[...page.comments.map(c=>c.sequence),...prior];older=page.previousCursor;
  }
  const tail=await get('?after='+focused.nextCursor);
  assert.deepEqual([...prior,...focused.comments.map(c=>c.sequence),...tail.comments.map(c=>c.sequence)],seq);
  assert.equal((await call(path+'?from='+seq[0]+'&before='+seq[8])).status,400);
});

test('the migration lists historical peer comments as read and never notifies authors about their own comments',()=>{
  const sql=new DatabaseSync(':memory:'),dir=new URL('../drizzle/',import.meta.url);
  try {
    for(const file of readdirSync(dir).filter(file=>/^000[0-8]_.*\.sql$/.test(file)).sort()) sql.exec(readFileSync(new URL(file,dir),'utf8'));
    for(const id of ['p','q'])
      sql.prepare('INSERT INTO members(id,email,name,credential,invite_code,wallet) VALUES(?,?,?,?,?,?)').run(id,id+'@example.org',id,'',id,'{}');
    sql.prepare("INSERT INTO posts(id,member_id,request_id,board,body) VALUES('post','p','req','main','{}')").run();
    for(const writer of ['p','q'])
      sql.prepare("INSERT INTO comments(id,post_id,member_id,request_id,text,created_at) VALUES(?,'post',?,?,'reply','2026-01-02')").run(writer,writer,writer);
    sql.exec(readFileSync(new URL('0009_comment_notifications.sql',dir),'utf8'));
    assert.deepEqual(sql.prepare('SELECT id,notify_to,notification_read FROM comments ORDER BY id').all().map(r=>Object.values(r)),
      [['p',null,0],['q','p',1]]);
  } finally{sql.close();}
});
test('admin refills today’s personal allowance once while preserving Team Ink, rewards and activity',async()=>{
  const {register,call,sql}=testSite();
  const owner=await register(adminEmail,'Owner');
  const author=await register('artist@northeastern.edu','Artist');
  const peer=await register('team-artist@example.org','Peer');
  const personal=()=>call('owner/member-ink?member='+author.user.id,undefined,owner.session);
  const reset=(body,session=owner.session,day=1)=>call('owner/reset-ink',body,session,day);
  await call('check-in',{},author.session);
  await call('coupons/redeem',{id:author.user.coupons[0].id},author.session);
  await call('posts',textMark(7,'snell'),author.session);
  const team=(await call('team/create',{name:'Ceramics'},author.session)).body.user.team;
  const link=await call('team/link',{teamId:team.id},author.session);
  await call('team/join',{token:link.body.token},peer.session);
  const post=await call('posts',textMark(12,'snell'),author.session);
  const balance=(await personal()).body.member;
  assert.deepEqual([balance.remaining,balance.capacity,balance.sharing],[103,110,'team']);
  const input={expectedMemberId:owner.user.id,memberId:author.user.id,revision:balance.revision,day:balance.day,requestId:crypto.randomUUID()};
  assert.equal((await reset(input,peer.session)).status,403);
  assert.equal((await reset({...input,expectedMemberId:author.user.id})).status,409);
  assert.equal((await reset({...input,day:input.day-1})).status,409);
  const daily=()=>sql.prepare('SELECT day,member_id,posts,ink FROM member_daily ORDER BY member_id,day').all();
  const activity=daily();
  const restored=await Promise.all([reset(input),reset(input)]);
  assert.deepEqual(restored.map(r=>[r.status,r.body.member.remaining,r.body.member.revision]),[[200,110,balance.revision+1],[200,110,balance.revision+1]]);
  assert.equal((await reset({...input,requestId:crypto.randomUUID()})).status,409);
  const me=(await call('me',undefined,author.session)).body.user;
  assert.deepEqual(me.team,post.body.user.team);
  assert.deepEqual([me.ink.personalRemaining,me.checkedIn,me.streak,me.coupons.length],[110,true,1,0]);
  assert.deepEqual(daily(),activity);
  await call('team/disband',{teamId:team.id},author.session);
  await call('posts',textMark(3,'snell'),author.session);
  assert.equal((await reset(input)).body.member.remaining,107);
});

test('admin can review whole posts and reset the actual private or paired personal balance',async()=>{
  const {register,call}=testSite();
  const admin=await register(adminEmail,'Admin');
  const a=await register('pair-a@example.org','Alex'),b=await register('pair-b@example.org','Bo',a.user.inviteCode);
  const balance=id=>call('owner/member-ink?member='+id,undefined,admin.session);
  const reset=async id=>{
    const m=(await balance(id)).body.member;
    return call('owner/reset-ink',{expectedMemberId:admin.user.id,memberId:id,revision:m.revision,day:m.day,requestId:crypto.randomUUID()},admin.session);
  };
  assert.equal((await reset(admin.user.id)).status,409);
  await call('owner/ink',{mode:'limited',cap:70,revision:0,requestId:crypto.randomUUID()},admin.session);
  const sample=(await call('posts',textMark(5,'snell'),admin.session)).body.post;
  assert.equal((await balance(admin.user.id)).body.member.remaining,65);
  assert.equal((await reset(admin.user.id)).body.member.remaining,70);
  await call('pool',{friendId:b.user.id},a.session);
  await call('pool',{friendId:a.user.id},b.session);
  await call('posts',textMark(9,'snell'),b.session);
  assert.equal((await balance(b.user.id)).body.member.sharing,'pair');
  assert.equal((await reset(b.user.id)).body.member.remaining,50);
  assert.equal((await call('me',undefined,a.session)).body.user.pool.remaining,100);
  const detail='owner/post?id='+sample.id;
  for(const path of [detail,'owner/member-ink?member='+b.user.id]){
    assert.equal((await call(path)).status,401);
    assert.equal((await call(path,undefined,a.session)).status,403);
  }
  assert.equal((await call('owner/reset-ink',{})).status,401);
  const full=(await call(detail,undefined,admin.session)).body.post;
  assert.deepEqual(full.content,sample.content);
  const posts=await call('owner/posts?member='+admin.user.id,undefined,admin.session);
  assert.equal(posts.body.posts[0].memberId,admin.user.id);
  await call('owner/remove-post',{postId:sample.id,expectedMemberId:admin.user.id},admin.session);
  assert.equal((await call(detail,undefined,admin.session)).status,404);
});

test('large documents publish with small member-owned previews and a separately readable full file',async()=>{
  const {call,register}=testSite();
  const author=await register('pdf-large@example.org','Reader'),other=await register('pdf-other@example.org','Other');
  const bytes=new Uint8Array(9*1024*1024);
  bytes.set(new TextEncoder().encode('%PDF-1.4'));
  const original=await call('files',bytes,author.session);
  assert.equal(original.status,200);
  const id=original.body.id, previewPath='files/'+id+'/preview';
  const headers={'content-type':'image/webp'};
  assert.equal((await call(previewPath,onePixelWebp,other.session,1,null,headers)).status,404);
  assert.equal((await call(previewPath,onePixelWebp,author.session,1,null,headers)).status,200);
  assert.equal((await call(previewPath)).status,404);
  assert.equal((await call(previewPath,new Uint8Array(256*1024+1),author.session,1,null,headers)).status,413);
  const published=await call('posts',{requestId:crypto.randomUUID(),board:'snell',kind:'pdf',x:.4,y:.4,w:.05,h:.05,rotation:0,
    content:{name:'Library.pdf',fileId:id}},author.session);
  assert.equal(published.status,200);
  assert.equal(published.body.post.content.hasPreview,true);
  assert.equal(published.body.post.content.bytes,bytes.byteLength);
  const thumb=await call(previewPath);
  assert.equal(thumb.status,200);
  assert.deepEqual(Buffer.from(thumb.body),onePixelWebp);
  assert.equal((await call('files/'+id)).headers.get('content-length'),String(bytes.byteLength));
  assert.equal((await call('files',new Uint8Array(24*1024*1024+1),author.session)).status,413);
});
test('verified campus aliases race for one welcome ticket without merging accounts or reissuing after redemption',async()=>{
  const {register,call,proof,sql}=testSite();
  const emails=['stud.ent@husky.neu.edu','stud.ent+poster@northeastern.edu','stud.ent@northeastern.edu'];
  const profiles=await Promise.all(emails.map(email=>register(email,'Artist')));
  assert.equal(new Set(profiles.map(p=>p.user.id)).size,3);
  const awarded=profiles.filter(p=>p.user.coupons.some(c=>c.reason==='Northeastern email'));
  assert.equal(awarded.length,1);
  const winner=awarded[0];
  const coupon=winner.user.coupons[0];
  assert.equal(coupon.amount,50);
  assert.equal((await call('coupons/redeem',{id:coupon.id},winner.session)).status,200);
  assert.equal((await call('coupons/redeem',{id:coupon.id},winner.session)).status,409);
  assert.deepEqual((await proof(winner.user.email,2)).body.user.coupons,[]);
  const outsider=await register('stud.ent@outside.edu','Outside');
  assert.deepEqual(outsider.user.coupons,[]);
  const mills=await register('stud.ent@mills.edu','Mills');
  assert.equal(mills.user.coupons.length,1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM campus_welcome_receipts').get().n,2);
});

test('a previously verified newly eligible campus mailbox receives its missing ticket on its existing session',async()=>{
  const {register,call,sql}=testSite();
  const person=await register('old@students.nulondon.ac.uk','London');
  // Restore the database shape left by the old Worker on this signed-in member.
  sql.prepare('DELETE FROM campus_welcome_receipts WHERE member_id=?').run(person.user.id);
  sql.prepare("UPDATE members SET wallet=json_remove(json_set(wallet,'$.coupons',json('[]')),'$.campusWelcomeChecked') WHERE id=?").run(person.user.id);
  const reads=await Promise.all([1,2,3].map(()=>call('me',undefined,person.session)));
  assert.ok(reads.every(r=>r.status===200 && r.body.user.coupons.length===1));
  assert.equal(new Set(reads.map(r=>r.body.user.coupons[0].id)).size,1);
  const coupon=reads[0].body.user.coupons[0];
  const redeemed=await call('coupons/redeem',{id:coupon.id},person.session);
  assert.equal(redeemed.body.user.ink.remaining,100);
  assert.deepEqual((await call('me',undefined,person.session,2)).body.user.coupons,[]);
});

test('members can rename themselves repeatedly without changing their identity, wallet, or immutable art; historical attribution follows the author ID',async()=>{
  const {call,register,sql}=testSite();
  const artist=await register('artist-name@example.org','Lee');
  const peer=await register('peer-name@example.org','Lee',artist.user.inviteCode);
  const admin=await register(adminEmail,'Moderator');
  const get=(path,member)=>call(path,undefined,member?.session);
  const rename=(person,name)=>call('me/name',{name,expectedMemberId:person.user.id},person.session);
  const art={...textMark(1,'ryder'),kind:'draw',w:.2,h:.18,content:{space:{w:.2,h:.18},strokes:[
    {brush:'chisel',width:5,color:'#181818',points:[[5,20],[160,300]]}]}};
  const original=(await call('posts',art,artist.session)).body.post;
  assert.equal(original.authorId,artist.user.id);assert.equal(original.authorName,'Lee');
  const other=(await call('posts',textMark(1,'ryder'),peer.session)).body.post;
  const comment=(post,writer,text)=>call('posts/'+post.id+'/comments',{text,requestId:crypto.randomUUID()},writer.session);
  const incoming=(await comment(original,peer,'From the other Lee')).body.comment;
  await comment(other,artist,'From the artist');
  const stored=()=>sql.prepare('SELECT body,sequence,file_id,ink_tool,charged_ink FROM posts WHERE id=?').get(original.id);
  const bodyBefore=stored(),profileBefore=(await get('me',artist)).body.user;
  const renamed=await rename(artist,'  Ink 狼  ');
  assert.equal(renamed.status,200);assert.deepEqual({...renamed.body.user,name:profileBefore.name},profileBefore);
  assert.equal(renamed.body.user.name,'Ink 狼');
  for(const next of ['L','R'.repeat(48),'Final Name'])
    assert.equal((await rename(artist,next)).body.user.name,next);
  const identity={id:artist.user.id,name:'Final Name'};
  const wall=(await get('posts?board=ryder')).body.posts;
  assert.equal(wall.find(p=>p.id===other.id).authorName,'Lee');
  const retry=await call('posts',art,artist.session);
  const byline=(post)=>[post.authorId,post.authorName];
  for(const post of [retry.body.post,wall.find(p=>p.id===original.id),
    (await get('me/notifications/'+incoming.sequence+'/post',artist)).body.post,
    (await get('me/drawings/'+original.id,artist)).body.drawing,
    (await get('me/drawings',artist)).body.drawings[0],(await get('owner/post?id='+original.id,admin)).body.post]) {
    assert.deepEqual(byline(post),[identity.id,identity.name]);
    assert.deepEqual(post.content,original.content);
  }
  const comments=await get('posts/'+other.id+'/comments?includePostAuthor=1');
  assert.deepEqual(byline(comments.body.comments[0]),[identity.id,identity.name]);
  assert.deepEqual(comments.body.postAuthor,{id:peer.user.id,name:'Lee'});
  const emptyPage=await get('posts/'+original.id+'/comments?after='+incoming.sequence+'&includePostAuthor=1');
  assert.deepEqual(emptyPage.body.comments,[]);assert.deepEqual(emptyPage.body.postAuthor,identity);
  assert.deepEqual(byline((await get('me/notifications',peer)).body.items[0]),[identity.id,identity.name]);
  assert.equal((await get('owner/posts?member='+identity.id,admin)).body.posts[0].name,identity.name);
  assert.equal((await get('me',peer)).body.user.friends.find(row=>row.id===identity.id).name,identity.name);
  assert.deepEqual(stored(),bodyBefore);
  assert.deepEqual(retry.body.user.ink,profileBefore.ink);
});

test('name edits use registration validation, require a verified matching account and only modify the signed-in member',async()=>{
  const {call,register}=testSite(),a=await register('name-a@example.org','Alpha'),b=await register('name-b@example.org','Beta');
  const good={name:'New',expectedMemberId:a.user.id};
  assert.equal((await call('me/name',good)).status,401);
  assert.equal((await call('me/name',good,'neu_wall_session=invalid')).status,401);
  assert.equal((await call('me/name',good,b.session)).status,409);
  assert.equal((await call('me/name',{name:'Missing identity'},a.session)).status,409);
  assert.equal((await call('me/name',{...good,memberId:b.user.id},a.session)).status,403);
  for(const name of ['', '    ', 'x'.repeat(49), null, {}, 20]) {
    assert.equal((await call('me/name',{...good,name},a.session)).status,400);
  }
  assert.equal((await call('me',undefined,a.session)).body.user.name,'Alpha');
  assert.equal((await call('me',undefined,b.session)).body.user.name,'Beta');
});

test('team invitations and rosters show updated display names without changing invitations or team ink',async()=>{
  const {call,register}=testSite();
  const lead=await register('rename-lead@example.org','Old Lead'),peer=await register('rename-peer@example.org','Old Peer');
  const team=(await call('team/create',{name:'Canvas'},lead.session)).body.user.team;
  const invitation=(await call('team/invite',{teamId:team.id,target:peer.user.id},lead.session)).body.user.team.outgoing[0];
  const name=(who,value)=>call('me/name',{name:value,expectedMemberId:who.user.id},who.session);
  await name(lead,'New Lead');await name(peer,'New Peer');
  const profile=async user=>(await call('me',undefined,user.session)).body.user;
  const outgoing=(await profile(lead)).team.outgoing[0],incoming=(await profile(peer)).teamInvites[0];
  assert.equal(outgoing.id,invitation.id);assert.equal(outgoing.name,'New Peer');
  assert.equal(incoming.id,invitation.id);assert.equal(incoming.leaderName,'New Lead');
  const joined=await call('team/accept',{teamId:team.id,inviteId:invitation.id},peer.session);
  assert.deepEqual(joined.body.user.team.members.map(row=>row.name),['New Lead','New Peer']);
  await name(peer,'Newest Peer');
  const current=(await profile(lead)).team;
  assert.deepEqual(current.members.map(row=>row.name),['New Lead','Newest Peer']);
  assert.equal(current.remaining,joined.body.user.team.remaining);assert.equal(current.capacity,joined.body.user.team.capacity);
});
async function adminInkFixture() {
  const site=testSite();
  const admin=await site.register(adminEmail,'Admin');
  async function balance(person,day=1) {
    const response=await site.call('owner/member-ink?member='+person.user.id,undefined,admin.session,day);
    assert.equal(response.status,200,JSON.stringify(response.body));
    return response.body.member;
  }
  async function command(person,action,fields={},day=1) {
    const before=await balance(person,day);
    return {memberId:person.user.id,expectedMemberId:admin.user.id,action,...fields,
      day:before.day,revision:before.revision,requestId:crypto.randomUUID()};
  }
  const send=(input,day=1,session=admin.session)=>site.call('owner/member-ink',input,session,day);
  async function edit(person,action,fields={},day=1) {
    const response=await send(await command(person,action,fields,day),day);
    assert.equal(response.status,200,JSON.stringify(response.body));
    return response.body.member;
  }
  return {...site,admin,balance,command,send,edit};
}

test('personal caps preserve paid usage, grant exactly the added Ink even below past debits, then roll only daily changes',async()=>{
  const {admin,register,call,edit,balance}=await adminInkFixture();
  const a=await register('limits@northeastern.edu','Ada');
  const read=m=>[m.recurringCap,m.capacity,m.used,m.remaining];
  assert.deepEqual(read(await balance(a)),[null,50,0,50]);
  assert.deepEqual(read(await edit(a,'set-cap',{cap:80})),[80,80,0,80]);
  assert.equal((await call('posts',textMark(30,'snell'),a.session)).status,200);
  assert.deepEqual(read(await edit(a,'set-cap',{cap:10})),[10,10,30,0]);
  assert.deepEqual(read(await edit(a,'add',{amount:5})),[10,15,30,5]);
  const small=await call('posts',textMark(3,'snell'),a.session);
  assert.equal(small.body.user.ink.personalRemaining,2);
  assert.deepEqual(read(await edit(a,'set-cap',{cap:80})),[80,85,33,52]);
  assert.deepEqual(read(await edit(a,'deduct',{amount:17})),[80,85,33,35]);
  assert.deepEqual(read(await edit(a,'refill')),[80,85,33,85]);
  await call('check-in',{},a.session);
  await call('coupons/redeem',{id:a.user.coupons[0].id},a.session);
  assert.deepEqual(read(await balance(a)),[80,145,33,145]);
  const report=(await call('owner/activity?days=7',undefined,admin.session)).body;
  assert.deepEqual(report.members.find(m=>m.id===a.user.id).personalInk,await balance(a));
  assert.deepEqual(read(await balance(a,2)),[80,80,0,80]);
  assert.deepEqual(read(await edit(a,'set-cap',{cap:null},2)),[null,50,0,50]);
  const zero=await edit(a,'set-cap',{cap:0},2);
  assert.deepEqual([zero.capacity,zero.remaining,zero.unlimited],[0,0,false]);
  assert.equal((await call('posts',textMark(1,'snell'),a.session,2)).status,409);
});

test('a cap affects the first team joined that day and future days without enlarging an already-used team allowance',async()=>{
  const {register,call,edit,balance}=await adminInkFixture();
  const lead=await register('cap-lead@example.org','Lead'),a=await register('cap-peer@example.org','Peer');
  const teamId=(await call('team/create',{name:'Printmakers'},lead.session)).body.user.team.id;
  await edit(a,'set-cap',{cap:200});
  await edit(a,'add',{amount:30});
  const join=async()=>{const {token}=(await call('team/link',{teamId},lead.session)).body;return (await call('team/join',{token},a.session)).body.user.team;};
  const share=team=>team.members.find(m=>m.id===a.user.id);
  assert.equal(share(await join()).contributed,200);
  await edit(a,'set-cap',{cap:105});
  await call('posts',textMark(25,'snell'),a.session);
  assert.equal((await balance(a)).used,0);
  const first=share((await call('me',undefined,lead.session)).body.user.team);
  assert.deepEqual([first.contributed,first.remaining],[200,175]);
  await call('team/leave',{teamId},a.session);
  await edit(a,'set-cap',{cap:170});
  assert.equal((await edit(a,'deduct',{amount:15})).remaining,185);
  await edit(a,'refill');
  const again=share(await join());
  assert.deepEqual([again.contributed,again.remaining],[200,175]);
  const checked=await call('check-in',{},a.session);
  assert.equal(share(checked.body.user.team).remaining,185);
  const tomorrow=(await call('me',undefined,a.session,2)).body.user;
  assert.equal(share(tomorrow.team).remaining,170);
  assert.equal(tomorrow.ink.personalRemaining,170);
});

test('admin changes require owner proof, correct day and revision, and stable idempotency across later actions',async()=>{
  const {register,command,send,balance,edit,call,admin}=await adminInkFixture();
  const a=await register('ink-edit@example.org','Editor');
  const input=await command(a,'add',{amount:7});
  assert.equal((await call('owner/member-ink',input)).status,401);
  assert.equal((await send(input,1,a.session)).status,403);
  assert.equal((await send({...input,expectedMemberId:a.user.id})).status,409);
  for(const invalid of [0,-1,0.5,Number.MAX_SAFE_INTEGER+1])assert.equal((await send({...input,amount:invalid})).status,400);
  assert.equal((await send({...input,action:'set-cap',cap:-1})).status,400);
  const simultaneous=await Promise.all([send(input),send(input)]);
  assert.deepEqual(simultaneous.map(r=>[r.status,r.body.member.remaining]),[[200,57],[200,57]]);
  assert.equal((await send({...input,amount:8})).status,409);
  assert.equal((await send({...input,requestId:crypto.randomUUID()})).status,409);
  await edit(a,'deduct',{amount:4});
  assert.equal((await send(input)).body.member.remaining,53);
  assert.equal((await send(input,2)).status,409);
  assert.equal((await balance(a)).used,0);
  const unlimited=await balance(admin);
  assert.deepEqual([unlimited.unlimited,unlimited.capacity,unlimited.remaining],[true,null,null]);
  assert.equal((await send(await command(admin,'add',{amount:1}))).status,409);
  await edit(admin,'set-cap',{cap:3});
  await edit(admin,'add',{amount:2});
  const post=await call('posts',textMark(5,'snell'),admin.session);
  assert.equal(post.body.user.ink.remaining,0);
  assert.equal((await balance(admin)).used,5);
  assert.equal((await edit(admin,'set-cap',{cap:null})).mode,'standard');
});
