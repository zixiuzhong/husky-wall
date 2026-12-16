import test from 'node:test';
import assert from 'node:assert/strict';
import {readWall, replayPosition} from '../public/labs/timeline.js';

const posts = [
  {sequence:3,createdAt:'2026-12-09T22:48:00.123Z'},
  {sequence:7,createdAt:'2026-12-09T22:48:00.123Z'},
  {sequence:11,createdAt:'2026-12-10T04:59:59.999Z'},
  {sequence:14,createdAt:'2026-12-10T05:00:00.000Z'}
];

test('a replay cuts off unique post sequences and comments at their own moment',()=>{
  assert.equal(replayPosition(posts),4);
  assert.equal(replayPosition(posts,{type:'post',postSequence:3,at:posts[0].createdAt}),1);
  assert.equal(replayPosition(posts,{type:'comment',postSequence:3,at:'2026-12-10T02:00:00Z'}),2);
  assert.equal(replayPosition(posts,{type:'team',at:'2026-12-08T15:00:00Z'}),0);
  assert.equal(replayPosition([],{type:'registration',at:posts[0].createdAt}),0);
});

test('date-only signups select the end of the Boston day across UTC midnight',()=>{
  const day = Date.parse('2026-12-09T00:00:00Z')/86400000;
  assert.equal(replayPosition(posts,{type:'registration',at:null,day}),3);
});

test('a multi-page replay pins the first high-water mark and preserves the layering order',async()=>{
  const paths = [];
  async function api(path) {
    paths.push(path);
    return paths.length===1
      ? {posts:posts.slice(0,2),nextCursor:7,snapshotThrough:14}
      : {posts:posts.slice(2),nextCursor:null,snapshotThrough:14};
  }
  const result = await readWall(api,'exp',new AbortController().signal);
  assert.deepEqual(result,posts);
  assert.deepEqual(paths,['owner/timeline/wall?board=exp&after=0','owner/timeline/wall?board=exp&after=7&through=14']);
});

test('switching walls or locking the admin view stops an old replay before requesting another page',async()=>{
  const controller = new AbortController();
  const calls = [];
  const api = async(path,body,signal)=>{
    assert.equal(signal,controller.signal);
    calls.push(path);
    controller.abort();
    return {posts,nextCursor:14,snapshotThrough:100};
  };
  await assert.rejects(readWall(api,'main',controller.signal),{name:'AbortError'});
  assert.equal(calls.length,1);
});

test('an empty board starts and ends at the same blank frame',async()=>{
  const noPosts = async()=>({posts:[],through:0,nextCursor:null,snapshotThrough:0});
  const marks = await readWall(noPosts,'iv',new AbortController().signal);
  assert.deepEqual(marks,[]);
  assert.equal(replayPosition(marks),0);
});
