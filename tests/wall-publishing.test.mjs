import assert from 'node:assert/strict';
import test from 'node:test';
import { createWallPublisher } from '../public/wall-publishing.js';

test('first sign-in preserves the anonymous PDF handoff and changing a signed-in account discards its drafts', async () => {
  let resets = 0;
  const publisher = createWallPublisher(() => assert.fail('Unexpected request'),() => resets++);
  await assert.rejects(publisher.publish({content:{}}),/Sign in/);
  publisher.setMember('alice');
  const identity = publisher.identity;
  publisher.setMember('alice');
  assert.equal(publisher.identity,identity);
  assert.equal(resets,0);
  publisher.setMember('bob');
  assert.equal(resets,1);
  publisher.setMember(null);
  assert.equal(resets,2);
  publisher.setMember('alice');
  assert.notEqual(publisher.identity,identity);
  assert.equal(resets,2);
});

test('a late PDF upload cannot publish across accounts, and a receipt is reused only by its original session', async () => {
  const calls = [], first = Promise.withResolvers();
  async function api(path, data, isFile, author) {
    calls.push({path,data,isFile,author});
    if (calls.length === 1) return first.promise;
    if (path === 'files') return {id:'receipt-'+author,bytes:data.size};
    return {post:{id:'posted'}};
  }
  const publisher = createWallPublisher(api,() => {});
  const file = new File(['%PDF-1.4'],'campus.pdf'), draft = {content:{name:file.name}};
  publisher.setMember('alice');
  const original = publisher.publish(draft,file);
  publisher.setMember('bob');
  first.resolve({id:'receipt-alice',bytes:file.size});
  await assert.rejects(original,/account changed/);
  assert.deepEqual(calls.map(c=>[c.path,c.author]),[['files','alice']]);
  await publisher.publish(draft,file);
  await publisher.publish(draft,file);
  assert.deepEqual(calls.map(c=>c.path),['files','files','posts','posts']);
  assert.equal(calls[1].author,'bob');
  for (const call of calls.slice(2)) {
    assert.equal(call.data.expectedMemberId,'bob');
    assert.equal(call.data.content.fileId,'receipt-bob');
  }
  publisher.setMember('alice');
  await publisher.publish(draft,file);
  assert.equal(calls.at(-2).author,'alice');
  assert.equal(calls.at(-1).data.content.fileId,'receipt-alice');
  assert.deepEqual(draft.content,{name:file.name});
});

test('an image retry posts the verified receipt and uploads the exact original bytes only once',async()=>{
  const requests=[];
  const file=new File(['RIFF0000WEBPVP8X'],'wall-art',{type:''});
  const publisher=createWallPublisher(async(path,data,type,member)=>{
    requests.push({path,data,type,member});
    if (path==='files') return {id:'original.webp',bytes:file.size,mediaType:'image/webp'};
    if (requests.length===2) throw new Error('Try again.');
    return {post:{id:'posted'}};
  },()=>{});
  publisher.setMember('artist');
  const draft={kind:'pdf',content:{name:file.name,mediaType:'image/webp'}};
  await assert.rejects(publisher.publish(draft,file),/Try again/);
  await publisher.publish(draft,file);
  assert.deepEqual(requests.map(r=>r.path),['files','posts','posts']);
  assert.equal(requests[0].data,file);
  assert.equal(requests[0].type,'image/webp');
  assert.equal(requests[0].member,'artist');
  assert.deepEqual(requests[2].data.content,{name:file.name,mediaType:'image/webp',fileId:'original.webp',bytes:file.size});
});
