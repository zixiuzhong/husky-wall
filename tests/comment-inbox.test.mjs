import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {createCommentInbox} from '../public/comment-inbox.js';

class Element extends EventTarget {
  children=[];dataset={};attributes={};textContent='';scrollTop=0;
  setAttribute(name,value){this.attributes[name]=value;}
  focus(){document.activeElement=this;}
  contains(el){return this===el || this.children.some(child=>child.contains(el));}
  get firstElementChild(){return this.children[0];}
  append(...nodes){for(const node of nodes)this.insertBefore(node,null);}
  insertBefore(node,before){node.parentElement=this;this.children.splice(before?this.children.indexOf(before):this.children.length,0,node);}
  replaceWith(node){const parent=this.parentElement;if(parent){parent.insertBefore(node,this);this.remove();}}
  remove(){const parent=this.parentElement;if(parent)parent.children.splice(parent.children.indexOf(this),1);this.parentElement=null;}
  replaceChildren(...nodes){for(const node of [...this.children])node.remove();this.append(...nodes);}
  showModal(){this.open=true;}close(){this.open=false;}
}

function setup(t) {
  const original=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>new Element()}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'document',original);else delete globalThis.document;});
  const elements=new Map(),select=key=>{if(!elements.has(key))elements.set(key,new Element());return elements.get(key);};
  const trigger=select('bell'),dialog=select('dialog'),list=select('.notification-list'),badge=select('badge');
  dialog.querySelector=select;select('scroll').append(list);
  const calls=[],opened=[],counts=[];
  let user,accountChanges=0;
  const inbox=createCommentInbox({dialog,trigger,badge,announcement:select('status'),getUser:()=>user,boardTitle:id=>id+' wall',
    api(path,data) {const deferred=Promise.withResolvers();calls.push({path,data,...deferred});return deferred.promise;},
    openThread(...args) {opened.push(args);return true;},onAccountChange:()=>{accountChanges++;},
    onCount:(id,count)=>{counts.push(count);user={id,unreadComments:count};inbox.update(user);}});
  const sign=(id,count=0)=>{user=id?{id,unreadComments:count}:null;inbox.update(user);};
  return {inbox,trigger,badge,dialog,list,calls,opened,counts,sign,select,changes:()=>accountChanges};
}
const item=(sequence,unread=true)=>({sequence,postId:'mark-'+sequence,board:'ryder',authorName:'Sam',excerpt:'Hi!',
  createdAt:'2026-01-02T12:00:00Z',unread});
const feed=(items,nextCursor=null,memberId='owner')=>({memberId,items,nextCursor});

test('the bell conveys its unread count and the inbox opens the exact comment and wall, including older pages',async t=>{
  const h=setup(t);h.sign(null);assert.equal(h.trigger.hidden,true);
  h.sign('owner',3);assert.equal(h.badge.textContent,'3');assert.equal(h.badge.hidden,false);
  assert.match(h.trigger.attributes['aria-label'],/3 unread/);
  h.trigger.onclick();h.calls[0].resolve(feed([item(9),item(6)],6));await tick();
  h.select('.notification-more').onclick();assert.equal(h.calls.at(-1).path,'me/notifications?before=6');
  h.calls.at(-1).resolve(feed([item(3,false)]));await tick();
  assert.deepEqual(h.list.children.map(el=>el.dataset.sequence),['9','6','3']);
  const button=h.list.firstElementChild.firstElementChild;
  assert.match(button.attributes['aria-label'],/Unread.*Sam.*ryder.*Hi!/);
  const opening=button.onclick();assert.equal(h.calls.at(-1).path,'me/notifications/9/post');
  const post={id:'mark-9',board:'ryder'};h.calls.at(-1).resolve({memberId:'owner',post});await opening;
  assert.deepEqual(h.opened,[[post,9,h.trigger]]);assert.equal(h.dialog.open,false);
  h.inbox.seen(post.id,9,10,'owner');assert.deepEqual(h.calls.at(-1).data,{expectedMemberId:'owner',postId:post.id,from:9,through:10});
  h.calls.at(-1).resolve({memberId:'owner',unreadComments:0});await tick();assert.deepEqual(h.counts,[0]);assert.equal(h.badge.hidden,true);
});

test('changing identity or receiving an expired session clears the inbox and ignores late private results',async t=>{
  const h=setup(t);h.sign('owner',2);h.inbox.open();h.calls.at(-1).resolve(feed([item(2)]));await tick();
  const opening=h.list.firstElementChild.firstElementChild.onclick(),fetchPost=h.calls.at(-1);
  h.inbox.seen('p',2,2,'owner');const read=h.calls.at(-1);
  h.sign('new',1);fetchPost.resolve({memberId:'owner',post:{id:'p'}});read.resolve({memberId:'owner',unreadComments:0});
  await opening;await tick();assert.equal(h.list.children.length,0);assert.deepEqual(h.counts,[]);assert.deepEqual(h.opened,[]);
  h.inbox.open();h.calls.at(-1).resolve(feed([item(4)],null,'new'));await tick();
  const click=h.list.firstElementChild.firstElementChild.onclick();
  h.calls.at(-1).reject(Object.assign(Error('Sign in.'),{status:401}));await click;
  assert.equal(h.changes(),1);assert.equal(h.dialog.open,false);assert.equal(h.list.children.length,0);
});

test('an interrupted read receipt retries, and removed posts disappear without opening another thread',async t=>{
  const h=setup(t);h.sign('owner',2);h.inbox.seen('mark',1,2,'owner');
  h.calls.at(-1).reject(Error('offline'));await tick();
  h.inbox.sync();assert.equal(h.calls.length,2);h.calls.at(-1).resolve({memberId:'owner',unreadComments:1});await tick();
  h.inbox.open();h.calls.at(-1).resolve(feed([item(2)]));await tick();
  const click=h.list.firstElementChild.firstElementChild.onclick();
  h.calls.at(-1).reject(Object.assign(Error('This post was removed.'),{status:404}));await click;
  assert.equal(h.dialog.open,true);assert.equal(h.list.children.length,0);assert.deepEqual(h.opened,[]);
  assert.match(h.select('.notification-state').textContent,/removed/);
});
