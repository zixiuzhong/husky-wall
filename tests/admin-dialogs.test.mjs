import test from 'node:test';
import assert from 'node:assert/strict';
import {adminDialogs} from '../public/labs/admin-dialogs.js';
import {inkLength,inkCapsule} from '../public/labs/member-ink.js';

function fixture(t,api) {
  class Element {
    children=[];textContent='';open=false;hidden=false;disabled=false;dataset={};attributes={};value='';
    className='';classList={add:(cls)=>this.className+=' '+cls};
    style={setProperty(key,value){this[key]=value;}};
    setAttribute(key,value){this.attributes[key]=value;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.textContent='';this.children=children;}
    querySelector(){return this.closeButton ??= new Element();}
    showModal(){this.open=true;}
    close(){this.open=false;}
  }
  const elements=new Map();
  const el=id=>{
    if(!elements.has(id))elements.set(id,new Element());
    return elements.get(id);
  };
  t.mock.method(globalThis,'fetch',()=>{throw new Error('Unexpected network call');});
  const original=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{getElementById:el,createElement:()=>new Element(),createElementNS:()=>new Element()}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'document',original);else delete globalThis.document;});
  const removals=[],changes=[];let owner='verified-admin';
  const ui=adminDialogs({api,owner:()=>owner,reviewRemoval:post=>removals.push(post),onInkChanged:m=>changes.push(m)});
  return {ui,el,removals,changes,setOwner:id=>{owner=id;}};
}

const standard={id:'member',name:'Alex',day:100,revision:3,remaining:12,capacity:60,used:40,recurringCap:50,mode:'standard',sharing:'team'};
const type=(input,value)=>{input.value=value;input.oninput();};

test('Refresh Ink restores the server’s allowance and keeps actual spending visible after a conflict',async t=>{
  const calls=[],balance={...standard};
  const {ui,el,changes}=fixture(t,async(path,input)=>{
    calls.push({path,input});if(!input)return {member:{...balance}};
    if(input.revision===3)throw Object.assign(new Error('Balance changed'),{status:409});
    return {member:{...balance,revision:5,remaining:60}};
  });
  await ui.showInk('member');
  assert.equal(el('ink-available').textContent,'12');assert.equal(el('ink-used').textContent,'40');
  assert.match(el('ink-effect').textContent,/Ink Team/);assert.match(el('ink-cap-help').textContent,/next Boston day/);
  assert.equal(calls.length,1);
  await el('ink-reset').onclick();
  assert.equal(el('ink-retry').hidden,false);assert.equal(el('ink-reset').disabled,true);
  await el('ink-reset').onclick();assert.equal(calls.length,2);
  balance.revision=4;
  await el('ink-retry').onclick();await el('ink-reset').onclick();
  assert.equal(el('ink-available').textContent,'60');assert.equal(el('ink-used').textContent,'40');
  assert.equal(el('ink-reset').hidden,false);assert.equal(el('ink-reset').disabled,true);
  assert.equal(changes.length,1);
  assert.equal(calls.at(-1).path,'owner/member-ink');assert.equal(calls.at(-1).input.action,'refill');
  assert.equal(calls.at(-1).input.expectedMemberId,'verified-admin');assert.notEqual(calls[1].input.requestId,calls.at(-1).input.requestId);
});

test('member capsules compare capacities across pages while preserving the exact balance and real charge in their labels',t=>{
  fixture(t,()=>{});const opens=[];
  const make=(capacity,remaining,used=0)=>inkCapsule({...standard,capacity,remaining,used},'verified-admin',id=>opens.push(id));
  const zero=make(0,0,20),large=make(5_000_000,4_000_000,1_000_000),small=make(50,20,15);
  assert.match(zero.children[1].className,/is-empty/);assert.match(zero.attributes['aria-label'],/0 of 0 Ink available.*20 spent/);
  assert.equal(small.children[1].children[0].style.width,'40%');
  assert.equal(inkLength(50)*2,inkLength(100));
  for(const [a,b] of [[0,1],[1,50],[100,500],[500,5000],[5000,1000000]])assert.ok(inkLength(a)<inkLength(b));
  assert.ok(inkLength(Number.MAX_SAFE_INTEGER)<100);
  assert.match(large.attributes['aria-label'],/4,000,000 of 5,000,000.*1,000,000 spent/);
  large.onclick();assert.deepEqual(opens,['member']);
  const unlimited=inkCapsule({...standard,mode:'unlimited',remaining:null,capacity:null},'member',()=>{});
  assert.match(unlimited.children[1].className,/is-unlimited/);assert.match(unlimited.attributes['aria-label'],/Unlimited/);
});

test('daily base, campus default, one-day additions and deductions submit distinct guarded operations and update the list',async t=>{
  const calls=[];
  const balance={...standard,sharing:'pair'};
  const {ui,el,changes}=fixture(t,async(path,input)=>{
    if(!input)return {member:{...balance}};
    calls.push(input);
    balance.revision++;
    if(input.action==='set-cap')balance.recurringCap=input.cap;
    if(input.action==='add'){balance.remaining+=input.amount;balance.capacity+=input.amount;}
    if(input.action==='deduct')balance.remaining-=input.amount;
    return {member:{...balance}};
  });
  await ui.showInk(balance.id);
  type(el('ink-cap'),'110');await el('ink-cap-form').onsubmit();
  assert.equal(calls[0].cap,110);assert.equal(calls[0].action,'set-cap');
  await el('ink-default-cap').onclick();assert.equal(calls[1].cap,null);
  for(const invalid of ['','0','-1','1.5','1e3','9007199254740992']) {
    type(el('ink-amount'),invalid);assert.equal(el('ink-add').disabled,true);
  }
  type(el('ink-amount'),'20');assert.equal(el('ink-add').disabled,false);assert.equal(el('ink-deduct').disabled,true);
  await el('ink-add').onclick();
  assert.equal(el('ink-available').textContent,'32');assert.equal(el('ink-capacity').textContent,'80');
  type(el('ink-amount'),'8');await el('ink-deduct').onclick();
  assert.equal(el('ink-available').textContent,'24');assert.equal(el('ink-used').textContent,'40');
  assert.equal(calls[2].action,'add');assert.equal(calls[3].action,'deduct');
  assert.deepEqual(calls.map(x=>x.revision),[3,4,5,6]);assert.equal(changes.length,4);
  assert.match(el('ink-effect').textContent,/shared pair/);
});

test('ambiguous failures retry the same mutation and a suspended administrator page cannot edit another account',async t=>{
  const calls=[];const {ui,el,setOwner,changes}=fixture(t,async(path,input)=>{
    if(!input)return {member:{...standard}};
    calls.push(input);
    if(calls.length===1)throw Error('Connection interrupted');
    return {member:{...standard,remaining:32,capacity:80,revision:4}};
  });
  await ui.showInk('member');
  type(el('ink-amount'),'20');await el('ink-add').onclick();
  assert.equal(el('ink-repeat').hidden,false);assert.equal(el('ink-add').disabled,true);
  await el('ink-repeat').onclick();assert.deepEqual(calls[1],calls[0]);assert.equal(changes.length,1);
  setOwner('another');await el('ink-reset').onclick();assert.equal(calls.length,2);
});

test('the unlimited administrator keeps a visible disabled refresh control and can choose a finite private limit',async t=>{
  let sent;
  const {ui,el}=fixture(t,async(path,input)=>{
    if(!input)return {member:{...standard,id:'verified-admin',mode:'unlimited',recurringCap:null,remaining:null,capacity:null}};
    sent=input;return {member:{...standard,id:'verified-admin',mode:'limited',recurringCap:0,capacity:0,remaining:0,revision:4}};
  });
  await ui.showInk('verified-admin');
  assert.equal(el('ink-available').textContent,'Unlimited');assert.equal(el('ink-reset').hidden,false);assert.equal(el('ink-reset').disabled,true);
  assert.equal(el('ink-add').disabled,true);assert.equal(el('ink-deduct').disabled,true);
  type(el('ink-cap'),'0');await el('ink-cap-form').onsubmit();assert.equal(sent.cap,0);
  assert.equal(el('ink-capacity').textContent,'0');assert.match(el('ink-effect').textContent,/private allowance/);
});

test('full text is displayed as text and an obsolete detail response cannot reopen the previous admin view',async t=>{
  const {promise,resolve}=Promise.withResolvers();
  const summary={id:'123',kind:'text',name:'Author'};
  const literal='<b>Full text</b>\n'+'A'.repeat(200);
  const {ui,el,removals}=fixture(t,()=>promise);
  const pending=ui.showPost(summary,'Main');
  ui.close();
  resolve({post:{...summary,content:{text:literal}}});
  await pending;
  assert.equal(el('post-detail').open,false);
  assert.deepEqual(el('detail-content').children,[]);
  await ui.showPost(summary,'Main');
  assert.equal(el('detail-content').children[0].textContent,literal);
  el('detail-remove').onclick();
  assert.deepEqual(removals,[summary]);
});

test('large uploads use the published thumbnail until the owner opens the full original',async t=>{
  const summary={id:'post',kind:'pdf',name:'Author'};
  const post={...summary,content:{fileId:'sample',name:'Archive.pdf',mediaType:'application/pdf',hasPreview:true}};
  const {ui,el}=fixture(t,async()=>({post}));
  await ui.showPost(summary,'Snell');
  const [image,link]=el('detail-content').children;
  assert.equal(image.src,'/api/files/sample/preview');
  assert.equal(link.href,'/api/files/sample');
  assert.match(link.textContent,/full PDF/);
});
