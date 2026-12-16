import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { createCommentUI } from '../public/comments.js';

class Element extends EventTarget {
  dataset = {};
  children = [];
  value = '';
  focus() { document.activeElement = this; }
  append(...nodes) { this.children.push(...nodes); }
  insertBefore(node,next) {this.children.splice(next ? this.children.indexOf(next) : this.children.length,0,node);}
  replaceChildren(...nodes) { this.children = nodes; }
  get lastElementChild() { return this.children.at(-1); }
}

function setup(t,{readPage,onSeen,onPostAuthor}={}) {
  const controls = new Map(), dialog = new Element();
  const original = Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:() => new Element()}});
  t.after(() => {
    if (original) Object.defineProperty(globalThis,'document',original);
    else delete globalThis.document;
  });
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  dialog.querySelector = name => {
    if (!controls.has(name)) controls.set(name,new Element());
    return controls.get(name);
  };
  const calls = [], removed = [];
  let readError;
  let member = {id:'alice'};
  function api(path, data) {
    if (!data && readPage) return readPage(path);
    if (!data) return readError ? Promise.reject(readError) : Promise.resolve({comments:[],nextCursor:null});
    const pending = Promise.withResolvers();
    calls.push({path,data,...pending});
    return pending.promise;
  }
  const ui = createCommentUI({dialog,api,onSeen,onPostAuthor,getUser:() => member,onRemoved:(id,board)=>removed.push([id,board])});
  const field = dialog.querySelector('textarea'), form = dialog.querySelector('.comment-form');
  const post = {id:'notice',board:'main',kind:'text',content:{text:'On the wall'},authorName:'Sam'};
  return {
    ui,field,calls,removed,dialog,open:(id=post.id) => ui.open({...post,id}),
    failReading(error) {readError=error;},
    send(text) {
      if (text !== undefined) {field.value = text;field.dispatchEvent(new Event('input'));}
      form.dispatchEvent(new Event('submit',{cancelable:true}));
    },
    signIn(id,isAdmin=false,name) { member = id ? {id,isAdmin,name} : null; },
    submitButton:dialog.querySelector('.comment-send'),rows:dialog.querySelector('.comment-list'),
    state:dialog.querySelector('.comment-send-state')
  };
}

test('an uploaded image opens its original and accepts comments on the same wall post',async t=>{
  const h=setup(t);
  h.ui.open({id:'image-post',board:'main',kind:'pdf',authorName:'Sam',
    content:{fileId:'sketch.webp',mediaType:'image/webp',name:'sketch.webp'}});
  const [byline,image,download]=h.dialog.querySelector('.comment-context').children;
  assert.equal(byline.textContent,'Image by Sam');
  assert.equal(image.src,'/api/files/sketch.webp');
  assert.equal(download.href,image.src);
  assert.equal(download.download,'sketch.webp');
  h.send('Nice colors');
  assert.equal(h.calls[0].path,'posts/image-post/comments');
  h.calls[0].resolve({comment:{id:'c',text:'Nice colors',author:'Sam'}});
  await tick();
});

const reply = {comment:{id:'reply',sequence:1,authorName:'Alice',text:'Hello'}};

test('initial identity resolution keeps the public thread, reading position and keyboard focus', async t => {
  const h = setup(t);
  h.signIn(null);
  h.open();
  const scroll = h.dialog.querySelector('.comment-scroll');
  scroll.scrollTop = 83;
  h.dialog.querySelector('.comment-signin').focus();
  h.signIn('alice');
  h.ui.refreshAccount();
  assert.equal(h.dialog.open,true);
  assert.equal(scroll.scrollTop,83);
  assert.equal(document.activeElement,h.field);
  assert.equal(h.dialog.querySelector('.comment-form').hidden,false);
  h.send('Hello');
  assert.equal(h.calls[0].data.expectedMemberId,'alice');
  h.calls[0].resolve(reply);
  await tick();
  assert.equal(h.rows.children.length,1);
});

test('post removal requires an active administrator and confirmation tied to the open post', async t => {
  const h=setup(t), control=cls=>h.dialog.querySelector(cls);
  h.open();
  assert.equal(control('.comment-moderation').hidden,true);
  control('.comment-delete').onclick();
  await control('.comment-confirm-delete').onclick();
  assert.equal(h.calls.length,0);
  h.signIn('alice',true);h.ui.refreshAccount();
  control('.comment-delete').onclick();
  assert.match(control('.comment-delete-review p').textContent,/text post by Sam/);
  assert.equal(h.calls.length,0);
  control('.comment-keep').onclick();
  await control('.comment-confirm-delete').onclick();
  assert.equal(h.calls.length,0);
  control('.comment-delete').onclick();
  const commitment=control('.comment-confirm-delete').onclick();
  await control('.comment-confirm-delete').onclick();
  assert.equal(h.calls.length,1);
  assert.deepEqual(h.calls[0].data,{postId:'notice',expectedMemberId:'alice'});
  h.ui.close();h.open('other');
  h.calls[0].resolve({removedId:'notice',board:'main'});await commitment;
  assert.deepEqual(h.removed,[['notice','main']]);
  assert.equal(h.dialog.open,true);
});

test('a removed thread is closed and its draft comment is forgotten', async t => {
  const h=setup(t);
  h.open();await tick();h.send('draft');
  h.calls[0].reject(Error('offline'));await tick();
  h.failReading(Object.assign(Error('Post removed'),{status:404}));
  h.ui.sync();await tick();
  assert.equal(h.dialog.open,false);
  assert.deepEqual(h.removed,[['notice','main']]);
  h.failReading(null);h.open();assert.equal(h.field.value,'');
});

test('reopening a slow submission reconnects to the same comment and clears the form on success', async t => {
  const h = setup(t);
  h.open();
  h.send('Hello');
  assert.equal(h.calls[0].data.expectedMemberId,'alice');
  h.ui.close();
  h.open();
  assert.equal(h.field.value,'Hello');
  assert.equal(h.field.readOnly,true);
  assert.equal(h.submitButton.disabled,true);
  h.send();
  assert.equal(h.calls.length,1);
  h.calls[0].resolve(reply);
  await tick();
  assert.equal(h.rows.children.length,1);
  assert.equal(h.field.value,'');
  assert.equal(h.field.readOnly,false);
  assert.equal(h.submitButton.disabled,true);
  h.send();
  assert.equal(h.calls.length,1);
});

test('a failed request keeps its idempotency key after switching threads', async t => {
  const h = setup(t);
  h.open();
  h.send('Hello');
  h.ui.close();
  h.open('another-post');
  h.calls[0].reject(new Error('No connection'));
  await tick();
  assert.equal(h.state.textContent,'');
  h.ui.close();
  h.open();
  assert.equal(h.state.textContent,'No connection');
  assert.equal(h.field.readOnly,false);
  h.send();
  assert.deepEqual(h.calls[0].data,h.calls[1].data);
  h.calls[1].resolve(reply);
  await tick();
  assert.equal(h.rows.children.length,1);
});

test('a changed account cannot submit the old form or receive another account’s pending result', async t => {
  const h = setup(t);
  h.open();
  h.signIn('bob');
  h.send('Alice draft');
  assert.equal(h.calls.length,0);
  h.signIn('alice');
  h.send('Hello');
  h.ui.resetAccount();
  h.signIn('bob');
  h.open();
  assert.equal(h.field.value,'');
  h.field.value = 'Bob draft';
  h.calls[0].resolve(reply);
  await tick();
  assert.equal(h.rows.children.length,0);
  assert.equal(h.field.value,'Bob draft');
  assert.equal(h.state.textContent,'');
  h.send();
  assert.equal(h.calls[1].data.expectedMemberId,'bob');
  assert.notEqual(h.calls[0].data.requestId,h.calls[1].data.requestId);
  h.calls[1].resolve({comment:{...reply.comment,authorName:'Bob',text:'Bob draft'}});
  await tick();
  assert.equal(h.rows.children.length,1);
});

test('following a notification focuses its reply, marks only loaded ranges and keeps both sides of the thread accessible',async t=>{
  const reads=[],seen=[];
  const replies=(...ids)=>ids.map(sequence=>({sequence,id:'c'+sequence,authorName:'Jo',text:'Comment '+sequence}));
  const h=setup(t,{onSeen:(...args)=>seen.push(args),readPage:async path=>{
    reads.push(path);
    if(path.includes('from=101'))return {comments:replies(101,102),previousCursor:101,nextCursor:102};
    if(path.includes('before=101'))return {comments:replies(99,100),previousCursor:null,nextCursor:null};
    return {comments:replies(103),nextCursor:null};
  }});
  h.ui.open({id:'notice',kind:'text',board:'ryder',authorName:'Alice',content:{text:'At Ryder'}},null,101);await tick();
  assert.equal(document.activeElement.dataset.sequence,101);
  assert.deepEqual(seen,[['notice',101,102,'alice']]);
  const earlier=h.dialog.querySelector('.comment-earlier'),more=h.dialog.querySelector('.comment-more');
  assert.equal(earlier.hidden,false);assert.equal(more.hidden,false);
  earlier.onclick();await tick();more.onclick();await tick();
  assert.deepEqual(h.rows.children.map(row=>row.dataset.sequence),[99,100,101,102,103]);
  assert.ok(reads[1].includes('before=101') && reads[2].includes('after=102'));
  assert.equal(earlier.hidden,true);assert.equal(more.hidden,true);
  assert.deepEqual(seen.slice(1),[['notice',99,100,'alice'],['notice',103,103,'alice']]);
});

test('live rename updates only matching author IDs without disturbing a reply or an open delete prompt',async t=>{
  const updates=[];
  const h=setup(t,{onPostAuthor:post=>updates.push(post),readPage:path=>{
    assert.match(path,/includePostAuthor=1/);
    return {postAuthor:{id:'alice',name:'Jo'},comments:[
      {id:'a',sequence:1,authorId:'alice',authorName:'Jo',text:'A'},
      {id:'b',sequence:2,authorId:'bob',authorName:'Jo',text:'B'}
    ],nextCursor:null};
  }});
  h.signIn('alice',true,'Jo');
  h.ui.open({id:'p',board:'main',kind:'text',authorId:'alice',authorName:'Jo',content:{text:'Art'}});
  await tick();
  h.field.value='Unsent';const scroll=h.dialog.querySelector('.comment-scroll');scroll.scrollTop=139;
  h.dialog.querySelector('.comment-delete').onclick();
  h.signIn('alice',true,'Rowan');h.ui.refreshAuthor();
  assert.equal(h.dialog.querySelector('.comment-context').children[0].textContent,'Text by Rowan');
  assert.match(h.dialog.querySelector('.comment-delete-review p').textContent,/by Rowan/);
  assert.deepEqual(h.rows.children.map(row=>row.children[0].textContent),['Rowan','Jo']);
  assert.equal(h.field.value,'Unsent');assert.equal(scroll.scrollTop,139);
  h.ui.sync();await tick();
  assert.equal(updates.length,1);assert.equal(updates[0].authorName,'Rowan');
});

test('opening a cached post refreshes another author’s byline with an empty comment page',async t=>{
  const h=setup(t,{readPage:()=>({comments:[],nextCursor:null,postAuthor:{id:'other',name:'Current'}})});
  h.ui.open({id:'p',board:'ryder',kind:'text',authorName:'Original',authorId:'other',content:{text:'Hi'}});
  await tick();
  assert.equal(h.dialog.querySelector('.comment-context').children[0].textContent,'Text by Current');
});
