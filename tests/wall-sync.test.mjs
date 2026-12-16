import assert from 'node:assert/strict';
import test from 'node:test';
import {createPollingRead, mergeWallChanges} from '../public/wall-sync.js';

test('a removed post stays off the wall when an older poll or publish result arrives', () => {
  const posts = new Map(), removed = new Set();
  const one = {id:'one'}, two = {id:'two'};
  assert.equal(mergeWallChanges(posts,removed,[one,two],[]),true);
  assert.equal(mergeWallChanges(posts,removed,[],['one']),true);
  assert.equal(mergeWallChanges(posts,removed,[one,two],['unseen']),false);
  assert.equal(mergeWallChanges(posts,removed,[{id:'unseen'}],[]),false);
  assert.deepEqual([...posts.keys()],['two']);
});

test('quiet posts and wallets slow independently, then shared Ink returns to the active cadence', async () => {
  let time = 0, shared = false, newPost = false;
  const posts = [], wallets = [];
  const wall = createPollingRead(async () => { posts.push(time); return newPost; }, () => 32_000, () => time);
  const wallet = createPollingRead(async () => { wallets.push(time); return false; }, () => shared ? 8_000 : 64_000, () => time);
  await Promise.all([wall.run(true), wallet.run(true)]);
  for (time = 8_000; time <= 120_000; time += 8_000) {
    newPost = time === 88_000;
    shared = time >= 72_000 && time <= 88_000;
    await Promise.all([wall.run(), wallet.run()]);
  }
  assert.deepEqual(posts, [0, 8_000, 24_000, 56_000, 88_000, 96_000, 112_000]);
  assert.deepEqual(wallets, [0, 8_000, 24_000, 56_000, 72_000, 80_000, 88_000, 96_000, 112_000]);
});

test('a focus wake joins an in-flight read and a previous wall cannot postpone polling a newly selected one', async () => {
  const old = Promise.withResolvers();
  let time = 0, calls = 0;
  const stream = createPollingRead(() => ++calls === 1 ? old.promise : Promise.resolve(false), () => 32_000, () => time);
  const first = stream.run();
  assert.equal(stream.run(true), first);
  stream.reset();
  await stream.run(true);
  time = 7_999;
  await stream.run();
  assert.equal(calls, 2);
  old.resolve(false);
  await first;
  time = 8_000;
  await stream.run();
  assert.equal(calls, 3);
  time = 9_000;
  await stream.run(true);
  assert.equal(calls, 4);
});

test('failed reads can retry on focus, and read latency does not double the live polling period', async () => {
  let time = 0, calls = 0;
  const stream = createPollingRead(async () => {
    if (++calls === 1) throw new Error('offline');
    time += 200;
    return false;
  }, () => 8_000, () => time);
  await assert.rejects(stream.run(true), /offline/);
  time = 1_000;
  await stream.run(true);
  time = 9_000;
  await stream.run();
  assert.equal(calls, 3);
});

test('an author rename uses the member ID for existing marks and stale read receipts',()=>{
  const art={text:'Permanent'},own={id:'a',authorId:'1',authorName:'Jo',content:art};
  const other={...own,id:'b',authorId:'2'},unknown={id:'c',authorName:'Jo'};
  const removed=new Set(),posts=new Map(),member={id:'1',name:'Rowan'};
  mergeWallChanges(posts,removed,[own,other,unknown],[]);
  assert.equal(mergeWallChanges(posts,removed,posts.values(),[],member),true);
  assert.equal(posts.get('a').authorName,'Rowan');assert.equal(posts.get('a').content,art);
  assert.equal(posts.get('b'),other);assert.equal(posts.get('c'),unknown);
  assert.equal(mergeWallChanges(posts,removed,[own,{...other,authorId:'1'}],[],member),false);
  mergeWallChanges(posts,removed,[{...own,id:'older-page'}],[],member);
  assert.equal(posts.get('older-page').authorName,'Rowan');
});
