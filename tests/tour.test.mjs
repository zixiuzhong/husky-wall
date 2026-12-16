import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createAccountUI } from '../public/account.js';
import { sampleDockMember } from '../public/team-dock.js';
import { placeCard, readWelcome, saveWelcome } from '../public/tour.js';
import { campusDay, checkInPreview, freshWallet } from '../lib/wall/ink.js';

test('the guide card fits beside its target on desktop, portrait and short landscape walls', () => {
  for (const [w,h,spot] of [
    [1280,800,{left:1080,top:140,width:180,height:400}],
    [390,844,{left:0,top:735,width:270,height:105}],
    [320,568,{left:236,top:456,width:80,height:106}],
    [844,320,{left:690,top:5,width:145,height:300}]
  ]) {
    const cw=Math.min(320,w-20), ch=220;
    const [x,y]=placeCard(w,h,spot,cw,ch);
    assert.ok(x>=0 && y>=0 && x+cw<=w && y+ch<=h);
    assert.ok(x>=spot.left+spot.width || x+cw<=spot.left || y>=spot.top+spot.height || y+ch<=spot.top);
  }
});

class Control extends EventTarget {
  nodes=new Map();
  attrs=new Map();
  classes=new Set();
  dataset={};
  style={setProperty(name,value){this[name]=String(value);}};
  classList={add:name=>this.classes.add(name),remove:name=>this.classes.delete(name)};
  querySelector(key) {if(!this.nodes.has(key)) this.nodes.set(key,new Control());return this.nodes.get(key);}
  querySelectorAll() {return [];}
  setAttribute(name,value) {this.attrs.set(name,value);}
  removeAttribute(name) {this.attrs.delete(name);}
  focus() {document.activeElement=this;}
  select() {}
  click() {this.dispatchEvent(new Event('click'));}
  close() {this.open=false;}
  showModal() {this.open=true;}
}

function fixture(t,{guest=false,api,url='https://wall.test/?wallAccount=pdf'}={}) {
  const original=new Map(), session=new Map(), doc=new Control(), dialog=new Control();
  const setGlobal=(name,value)=>{
    original.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{value,configurable:true});
  };
  setGlobal('window',new Control()); setGlobal('document',doc); setGlobal('location',new URL(url));
  setGlobal('history',{replaceState(_a,_b,url){globalThis.location.href=url.href;}});
  setGlobal('sessionStorage',{setItem:(k,v)=>session.set(k,v),getItem:k=>session.get(k) ?? null,removeItem:k=>session.delete(k)});
  setGlobal('cancelAnimationFrame',()=>{});
  setGlobal('ResizeObserver',class {observe(){} disconnect(){}});
  setGlobal('FormData',class extends Map {constructor(form) {super(form.fields);}});
  const user={id:'visitor-123',streak:0,coupons:[],checkedIn:false,checkInPreview:checkInPreview(freshWallet(campusDay()))};
  let member=guest?null:user;
  const setUser=value=>{member=value;};
  const account=createAccountUI({dialog,getUser:()=>member,setUser,api:api ?? (()=>assert.fail('A guide must not write to the wall'))});
  t.after(()=>{
    account.close(false);
    for(const [k,d] of original){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}
  });
  return {account,dialog,body:dialog.querySelector('#dialog-body'),user,doc,setUser,session};
}

function submitAuth(body, fields) {
  const form = {fields:Object.entries(fields),matches:selector=>selector==='form[data-auth]'};
  const event = new Event('submit',{cancelable:true});
  Object.defineProperty(event,'target',{value:form});
  body.dispatchEvent(event);
}
function clickAction(body,act,id) {
  const button = {dataset:{act,id},closest(){return this;}};
  const event = new Event('click');
  Object.defineProperty(event,'target',{value:button});
  body.dispatchEvent(event);
}
const codeSent = {sent:true,retryAfter:60,expiresIn:600};

test('a saved wallet link sends a signed-out visitor to the bottle collection after sign-in',t=>{
  const {account,body}=fixture(t,{guest:true,url:'https://wall.test/?wallAccount=wallet'});
  account.openRegistrationForInvite();
  assert.match(body.innerHTML,/Email me a code/);
  assert.equal(location.searchParams.get('wallAccount'),'bottles');
});

test('unused Ink tickets can be redeemed from the husky after the wallet is removed',async t=>{
  const requests=[];
  const {account,body,user}=fixture(t,{api:async (path,data)=>{
    requests.push([path,data]);
    return {user:{...user,coupons:[]}};
  }});
  user.coupons=[{id:'ticket-1',amount:50,reason:'Campus welcome'}];
  account.showCheckIn();
  assert.match(body.innerHTML,/data-act="redeem" data-id="ticket-1"/);
  clickAction(body,'redeem','ticket-1');
  await tick();
  assert.deepEqual(requests,[['coupons/redeem',{id:'ticket-1'}]]);
  assert.match(body.innerHTML,/Daily check-in/);
  assert.doesNotMatch(body.innerHTML,/Use ticket|Ink wallet/);
});

test('the invite dialog highlights earned referral tickets and redeems one at a time',async t=>{
  let coupons=[
    {id:'campus',amount:50,reason:'Northeastern email'},
    {id:'first',amount:50,reason:'Friend invitation'},
    {id:'second',amount:50,reason:'Friend invitation'},
  ];
  const {account,body,user,doc}=fixture(t,{api:async(path,{id})=>{
    assert.equal(path,'coupons/redeem');
    coupons=coupons.filter(ticket=>ticket.id!==id);
    return {user:{...user,coupons}};
  }});
  doc.documentElement=new Control();
  Object.assign(user,{coupons,inviteCode:'HUSKY42'});
  account.showInvite();
  assert.match(body.innerHTML,/2 tickets ready/);
  assert.ok(body.innerHTML.indexOf('class="referral-ticket"')<body.innerHTML.indexOf('Invitation link'));
  assert.doesNotMatch(body.innerHTML,/class="invite-reward"/);
  clickAction(body,'redeem','first');
  await tick();
  assert.match(body.innerHTML,/1 ticket ready/);
  assert.match(body.innerHTML,/data-act="redeem" data-id="second"/);
  clickAction(body,'redeem','second');
  await tick();
  assert.doesNotMatch(body.innerHTML,/class="referral-ticket"/);
  assert.match(body.innerHTML,/class="invite-reward"/);
  assert.match(body.innerHTML,/data-act="redeem" data-id="campus"/);
});

test('new email signup preserves its invite and resumes the original action once, including a concurrent profile refresh',async t=>{
  const response=Promise.withResolvers(),requests=[];
  const email='student@example.org', inviteCode='HUSKY42';
  const {account,dialog,body,user,setUser}=fixture(t,{guest:true,url:'https://wall.test/?invite=HUSKY42',api:async (path,data)=>{
    requests.push([path,data]);
    if(path==='auth/request-code') return codeSent;
    if(path==='auth/verify-code') return {needsProfile:true,expiresIn:600};
    assert.equal(path,'auth/finish');return response.promise;
  }});
  let continued=0;
  account.guard(()=>continued++);
  assert.match(body.innerHTML,/Email address/);
  assert.doesNotMatch(body.innerHTML,/password|ChatGPT|Display name/i);
  submitAuth(body,{email});
  await tick();
  assert.match(body.innerHTML,/autocomplete="one-time-code"/);
  assert.equal(body.querySelector('[data-act=resend-code]').disabled,true);
  clickAction(body,'resend-code');
  submitAuth(body,{code:'038917'});
  await tick();
  assert.match(body.innerHTML,/Display name/);
  assert.match(body.innerHTML,/value="HUSKY42"/);
  submitAuth(body,{name:'Student',inviteCode});
  setUser(user);
  account.refresh(null,true);
  response.resolve({user,isNew:true});
  await tick();
  assert.equal(body.querySelector('#tour-heading').textContent,'Pick a wall');
  assert.equal(readWelcome(user.id).step,0);
  assert.equal(body.querySelector('.tour-back').disabled,true);
  body.querySelector('.tour-skip').click();
  assert.equal(dialog.open,true);
  assert.match(body.innerHTML,/Daily check-in/);
  assert.equal(continued,0);
  account.close();await tick();
  assert.equal(continued,1);
  assert.equal(location.searchParams.has('invite'),false);
  assert.deepEqual(requests,[
    ['auth/request-code',{email}],['auth/verify-code',{email,code:'038917'}],['auth/finish',{name:'Student',inviteCode,email}]
  ]);
});

test('a returning member retries a wrong code and resumes immediately, without registering again',async t=>{
  const requests=[];
  const email = 'returning@example.org';
  const {account,dialog,body,user,session}=fixture(t,{guest:true,api:async (path,data)=>{
    requests.push([path,data]);
    if(path==='auth/request-code') return codeSent;
    assert.equal(path,'auth/verify-code');
    if(data.code==='012349') throw Object.assign(new Error('Invalid or expired code.'),{status:401});
    return {user,isNew:false};
  }});
  user.checkedIn=true;
  let resumed=0;
  account.guard(()=>resumed++);
  submitAuth(body,{email});
  await tick();
  submitAuth(body,{code:'012349'});
  await tick();
  assert.match(body.querySelector('.acct-error').textContent,/Invalid or expired code/);
  assert.equal(body.querySelector('[name=code]').attrs.get('aria-invalid'),'true');
  assert.doesNotMatch([...session.values()].join(' '),/012349/);
  submitAuth(body,{code:'123456'});
  await tick();
  assert.equal(resumed,1);
  assert.equal(dialog.open,false);
  assert.equal(readWelcome(user.id),null);
  assert.equal(session.has('huskywall.email-step'),false);
  assert.equal(requests.length,3);
});

test('a verified unlinked historical account may keep its original posts after proving its old wall password once',async t=>{
  const {account,body,user}=fixture(t,{guest:true,api:async (path,data)=>{
    if(path==='auth/request-code') return codeSent;
    if(path==='auth/verify-code') return {needsLegacyPassword:true,expiresIn:600};
    assert.deepEqual(data,{email:'returning@example.org',legacyPassword:'previous wall password'});
    return {user,isNew:false};
  }});
  let resumed=0;
  user.checkedIn=true;
  account.guard(()=>resumed++);
  submitAuth(body,{email:'returning@example.org'});
  await tick();
  submitAuth(body,{code:'123456'});
  await tick();
  assert.match(body.innerHTML,/Original wall password/);
  assert.doesNotMatch(body.innerHTML,/Display name|separate account/i);
  submitAuth(body,{legacyPassword:'previous wall password'});
  await tick();
  assert.equal(resumed,1);
});

test('a reload can resume code entry without sending a second email',async t=>{
  const {account,dialog,body,session}=fixture(t,{guest:true,api:async ()=>codeSent});
  account.showAuth();
  submitAuth(body,{email:'student@example.org'});
  await tick();
  assert.equal(JSON.parse(session.get('huskywall.email-step')).stage,'code');
  const refreshedDialog = new Control();
  const refreshed = createAccountUI({dialog:refreshedDialog,getUser:()=>null,setUser:()=>{},api:()=>assert.fail('A reload must not send another email')});
  refreshed.openRegistrationForInvite();
  assert.match(refreshedDialog.querySelector('#dialog-body').innerHTML,/student@example.org/);
  assert.match(refreshedDialog.querySelector('#dialog-body').innerHTML,/Verification code/);
  refreshed.close(false);
  assert.ok(dialog.open);
});

test('a refreshed new member resumes the right step, then check-in, then the original PDF action just once',async t=>{
  const {account,dialog,body,user,doc}=fixture(t);
  saveWelcome('different-member',{step:0,action:'draw'});
  saveWelcome(user.id,{step:3,action:'pdf'});
  let resumed=0;
  doc.querySelector('[data-tool="pdf"]').addEventListener('click',()=>resumed++);
  account.refresh(null,true);
  account.openRegistrationForInvite();
  assert.equal(body.querySelector('#tour-heading').textContent,'Check the cost');
  assert.equal(dialog.open,true);
  assert.equal(resumed,0);
  const previous=new Event('keydown',{cancelable:true});
  Object.defineProperty(previous,'key',{value:'ArrowLeft'});
  dialog.dispatchEvent(previous);
  assert.equal(readWelcome(user.id).step,2);
  dialog.dispatchEvent(new Event('cancel',{cancelable:true}));
  assert.match(body.innerHTML,/Daily check-in/);
  assert.equal(readWelcome(user.id),null);
  assert.equal(dialog.open,true);
  assert.equal(resumed,0);
  account.close();
  await Promise.resolve();
  assert.equal(resumed,1);
  assert.equal(location.searchParams.has('wallAccount'),false);
  account.refresh(user,true);
  assert.equal(dialog.open,false);
  assert.equal(readWelcome('different-member').step,0);
});

test('existing members can replay and finish without starting check-in or changing account data',t=>{
  const {account,dialog,body,user}=fixture(t);
  user.checkedIn=true;
  account.refresh(null,true);
  assert.ok(!dialog.open);
  account.showTour();
  const keys=['map','create','comments','ink','checkin','invite','team'];
  for (const [i,key] of keys.entries()) {
    const card=body.querySelector('.tour-card');
    assert.equal(card.dataset.scene,key);
    assert.match(body.querySelector('.tour-scene').innerHTML,/hoodie-husky/);
    assert.equal(body.querySelector('.tour-count').textContent,(i+1)+' / 7');
    assert.equal(body.querySelector('.tour-team').hidden,key!=='team');
    if (key!=='team') body.querySelector('.tour-next').click();
  }
  assert.equal(body.querySelector('.tour-next').textContent,'Done');
  body.querySelector('.tour-next').click();
  assert.equal(dialog.open,false);
  assert.equal(readWelcome(user.id),null);
  account.refresh(user,true);
  assert.equal(dialog.open,false);
});

test('a guide link opens once for a guest and can lead into team signup on request',t=>{
  const {account,dialog,body}=fixture(t,{guest:true,url:'https://wall.test/?guide=1'});
  account.refresh(null,true);
  assert.equal(body.querySelector('.tour-card').dataset.scene,'map');
  assert.equal(location.searchParams.has('guide'),false);
  body.querySelector('.tour-skip').click();
  account.refresh(null,true);
  assert.equal(dialog.open,false);
  account.showTour();
  for(let i=0;i<6;i++) body.querySelector('.tour-next').click();
  body.querySelector('.tour-team').click();
  assert.match(body.innerHTML,/Email me a code/);
  assert.equal(location.searchParams.get('wallAccount'),'team');
});

test('a new member going to Team can check in first; an interrupted post keeps its original destination',async t=>{
  const {account,body,user}=fixture(t,{url:'https://wall.test/?guide=1'});
  saveWelcome(user.id,{step:6,action:''});
  account.refresh(null,true);
  assert.equal(body.querySelector('.tour-next').textContent,'Check in');
  assert.equal(body.querySelector('.tour-team').hidden,false);
  body.querySelector('.tour-team').click();
  assert.match(body.innerHTML,/Daily check-in/);
  account.close(); await tick();
  assert.match(body.innerHTML,/data-create-team/);
  account.close();
  saveWelcome(user.id,{step:6,action:'pdf'});
  account.refresh(null,true);
  assert.equal(body.querySelector('.tour-team').hidden,true);
});

test('a team invite survives signup, the tour and check-in until the new member chooses Join',async t=>{
  const token='campus.fake-invite', email='guest@example.org', requests=[];
  const {account,body,user}=fixture(t,{guest:true,url:'https://wall.test/?guide=1&teamInvite='+token,api:async (path,data)=>{
    requests.push([path,data]);
    if(path.startsWith('team/preview?')) return {invite:{teamName:'Wall Club',leaderName:'Ari',requiresEmail:true}};
    if(path==='auth/request-code') return codeSent;
    if(path==='auth/verify-code') return {needsProfile:true,expiresIn:600};
    if(path==='auth/finish') return {user,isNew:true};
    if(path==='team/join') return {user:{...user,team:{id:'club',name:'Wall Club',leaderId:'ari',
      members:[{id:'ari',name:'Ari',remaining:50,capacity:50},{id:user.id,name:'Guest',remaining:50,capacity:50}],
      remaining:100,capacity:100}}};
    assert.fail(path);
  }});
  account.refresh(null,true);
  account.openRegistrationForInvite();await tick();
  assert.match(body.innerHTML,/Sign in to join/);
  clickAction(body,'team-sign-in');
  submitAuth(body,{email});await tick();submitAuth(body,{code:'039840'});await tick();
  submitAuth(body,{name:'Guest'});await tick();
  body.querySelector('.tour-skip').click();
  assert.match(body.innerHTML,/Daily check-in/);
  account.close();await tick();
  assert.match(body.innerHTML,/Join team/);
  assert.equal(requests.some(([path])=>path==='team/join'),false);
  clickAction(body,'team-join-now');await tick();
  assert.match(body.innerHTML,/Shared Ink/);
  assert.doesNotMatch(body.innerHTML,/Invite member|Disband team/);
  assert.equal(location.searchParams.has('teamInvite'),false);
  assert.deepEqual(requests.at(-1),['team/join',{token,expectedCurrentTeamId:null,expectedMemberId:user.id}]);
});

test('a solo leader can accept or decline an inbox invite and sees what accepting closes',async t=>{
  const requests=[];
  const {account,body,user,setUser}=fixture(t,{api:async (path,data)=>{
    requests.push([path,data]);
    throw new Error('Your current team changed. Reopen the invitation.');
  }});
  const invite={id:'invite',teamId:'new-team',teamName:'Print Club',leaderName:'Ari'};
  const team={id:'solo',name:'My Studio',leaderId:user.id,members:[{id:user.id,name:'Sam',contributed:50}],
    remaining:50,capacity:50,outgoing:[{kind:'link',id:'pass',name:'Share link'}]};
  setUser({...user,team,teamInvites:[invite]});
  account.showTeam();
  assert.match(body.innerHTML,/Joining will close your one-person team and cancel its pending invitations/);
  assert.match(body.innerHTML,/data-act="team-accept" data-id="invite"/);
  assert.match(body.innerHTML,/data-act="team-decline" data-id="invite"/);
  assert.ok(body.innerHTML.indexOf('Team invitations')<body.innerHTML.indexOf('Shared Ink'));
  // A late wallet update cannot authorize closing a different solo team.
  setUser({...user,team:{...team,id:'changed-team'},teamInvites:[invite]});
  clickAction(body,'team-accept',invite.id);await tick();
  assert.deepEqual(requests.at(-1),['team/accept',{teamId:invite.teamId,inviteId:invite.id,expectedCurrentTeamId:'solo',expectedMemberId:user.id}]);
  assert.equal(body.querySelector('.acct-error').textContent,'Your current team changed. Reopen the invitation.');
  clickAction(body,'team-decline',invite.id);await tick();
  assert.deepEqual(requests.at(-1),['team/decline',{teamId:invite.teamId,inviteId:invite.id,expectedMemberId:user.id}]);
});

test('invite links let a solo leader switch teams and update when the roster changes',async t=>{
  let destination='solo';
  const token='leader.test-token',requests=[];
  const {account,body,user,setUser}=fixture(t,{url:'https://wall.test/?teamInvite='+token,api:async (path,data)=>{
    if(path.startsWith('team/preview?'))return {invite:{teamId:destination,teamName:'Print Club',leaderName:'Ari'}};
    requests.push([path,data]);throw new Error('This team is full.');
  }});
  const team={id:'solo',leaderId:user.id,name:'My Studio',members:[{id:user.id,name:'Sam',contributed:50}],outgoing:[]};
  const solo={...user,team,checkedIn:true};setUser(solo);
  account.openRegistrationForInvite();await tick();
  assert.match(body.innerHTML,/already on this team/);
  assert.doesNotMatch(body.innerHTML,/data-act="team-join-now"/);
  destination='other';
  account.openRegistrationForInvite();await tick();
  assert.match(body.innerHTML,/Joining will close your one-person team\./);
  assert.doesNotMatch(body.innerHTML,/cancel its pending invitations/);
  assert.match(body.innerHTML,/data-act="team-join-now"/);
  clickAction(body,'team-join-now');await tick();
  assert.deepEqual(requests.at(-1),['team/join',{token,expectedCurrentTeamId:'solo',expectedMemberId:user.id}]);
  const bigger={...solo,team:{...team,members:[...team.members,{id:'ari',name:'Ari'}]}};
  setUser(bigger);account.refresh(solo);await tick();
  assert.match(body.innerHTML,/Disband your current team before joining another/);
  assert.doesNotMatch(body.innerHTML,/data-act="team-join-now"/);
  setUser(solo);account.refresh(bigger);await tick();
  assert.match(body.innerHTML,/data-act="team-join-now"/);
});

const contributions = body => [...body.innerHTML.matchAll(/class="team-member-contribution"><b>(\d+)<\/b> Ink/g)].map(match => Number(match[1]));

test('the guest team preview spends pooled Ink and keeps today’s contributions fixed',t=>{
  const {account,body,user} = fixture(t,{guest:true});
  const changes = [];
  account.showTeamPreview(sampleDockMember(5),remaining => changes.push(remaining));
  assert.deepEqual(changes,[]);
  assert.equal(account.isTeamPreviewOpen(),true);
  assert.equal((body.innerHTML.match(/class="team-tank"/g)||[]).length,5);
  assert.match(body.innerHTML,/Sample · 5 \/ 5 members/);
  assert.doesNotMatch(body.innerHTML,/Invite member|Remove|Disband|Leave team/);
  const reading = body.querySelector('[data-team-remaining]');
  const spend = body.querySelector('[data-sample-spend]'), reset = body.querySelector('[data-sample-reset]');
  assert.equal(reading.textContent,'160');
  assert.deepEqual(contributions(body),[50,60,50,70,50]);
  assert.ok(reset.disabled);
  spend.click();
  assert.equal(reading.textContent,'150');
  assert.deepEqual(contributions(body),[50,60,50,70,50]);
  assert.deepEqual(changes,[150]);
  account.refresh(user,true);
  assert.equal(account.isTeamPreviewOpen(),true);
  assert.equal(reading.textContent,'150');
  for (let i=0; i<15; i++) spend.click();
  assert.equal(reading.textContent,'0');
  assert.deepEqual(contributions(body),[50,60,50,70,50]);
  assert.ok(spend.disabled);
  reset.click();
  assert.equal(reading.textContent,'160');
  assert.deepEqual(contributions(body),[50,60,50,70,50]);
  assert.equal(changes.at(-1),160);
  spend.click();
  account.close(false);
  assert.equal(account.isTeamPreviewOpen(),false);
  account.showTeamPreview(sampleDockMember(1));
  assert.equal(reading.textContent,'42');
  assert.equal((body.innerHTML.match(/class="team-tank"/g)||[]).length,1);
});

test('a reopened sample starts at the current pooled balance and resets to the original total',t=>{
  const {account,body} = fixture(t,{guest:true});
  const sample = sampleDockMember(3);
  sample.initialRemaining = sample.team.remaining;
  sample.team.remaining -= 20;
  const changes = [];
  account.showTeamPreview(sample,remaining => changes.push(remaining));
  const reading = body.querySelector('[data-team-remaining]'), reset = body.querySelector('[data-sample-reset]');
  assert.equal(reading.textContent,'74');
  assert.deepEqual(contributions(body),[50,60,50]);
  assert.equal(reset.disabled,false);
  assert.deepEqual(changes,[]);
  reset.click();
  assert.equal(reading.textContent,'94');
  assert.deepEqual(contributions(body),[50,60,50]);
  assert.deepEqual(changes,[94]);
});

test('sample layout selection updates the rack and comparison link while preserving the shared spend',t=>{
  const {account,body} = fixture(t,{guest:true});
  const layouts = ['flank','tuck','peek'];
  const choices = layouts.map(layout => Object.assign(new Control(),{dataset:{sampleLayout:layout}}));
  body.querySelectorAll = key => key === '[data-sample-layout]' ? choices : [];
  body.ownerDocument = {getElementById:() => ({dataset:{dock:'peek'}}),documentElement:{dataset:{inkType:'mono',inkRatio:'lower'}}};
  const rack = body.querySelector('.team-tank-list');
  rack.dataset = {count:'5'};
  const changes = [];
  account.showTeamPreview(sampleDockMember(5),undefined,layout => changes.push(layout));
  assert.match(body.innerHTML,/data-tank-layout="peek" data-count="5"/);
  assert.match(body.innerHTML,/data-sample-layout="peek" aria-pressed="true"/);
  body.querySelector('[data-sample-spend]').click();
  choices[1].click();
  assert.equal(rack.attrs.get('data-tank-layout'),'tuck');
  assert.deepEqual(choices.map(choice => choice.attrs.get('aria-pressed')),['false','true','false']);
  assert.equal(body.querySelector('.team-layout-link').attrs.get('href'),'/dock-layouts.html?dock=tuck&dockSample=5&inkType=mono&inkRatio=lower');
  account.updateTeamPreviewLayout('flank');
  assert.equal(rack.attrs.get('data-tank-layout'),'flank');
  assert.deepEqual(changes,['tuck']);
  assert.equal(body.querySelector('[data-team-remaining]').textContent,'150');
});

test('team management shows daily contributions for all members, with a capacity fallback for older snapshots',t=>{
  const {account,body,setUser} = fixture(t);
  const sample = sampleDockMember(3);
  sample.team.members = [
    {...sample.team.members[0],contributed:40,capacity:50},
    {...sample.team.members[1],contributed:0,capacity:60},
    {id:sample.team.members[2].id,name:'Jules',capacity:50,remaining:8}
  ];
  setUser({...sample,isAdmin:true,ink:{unlimited:true},ownerInk:{mode:'unlimited'}});
  account.showTeam();
  assert.equal((body.innerHTML.match(/class="team-tank"/g)||[]).length,3);
  assert.match(body.innerHTML,/data-team-remaining>94<\/span>/);
  assert.match(body.innerHTML,/ of 160 Ink available/);
  assert.deepEqual(contributions(body),[40,0,50]);
  assert.match(body.innerHTML,/Contributed today/);
  const gallery = body.innerHTML.match(/<ul class="team-tank-list.*?<\/ul>/)[0];
  assert.doesNotMatch(gallery,/You|Mina|Jules/);
  assert.match(gallery,/data-slot="0" data-self="true"/);
  assert.doesNotMatch(body.innerHTML,/Unlimited|∞|data-sample-spend|data-sample-layout/);
  assert.match(body.innerHTML,/data-tank-layout="tuck" data-count="3"/);
  assert.equal((body.innerHTML.match(/data-act="team-review-remove"/g)||[]).length,2);
  assert.match(body.innerHTML,/Invite member/);
  assert.match(body.innerHTML,/Disband team/);
  assert.match(body.innerHTML,/href="\/dock-layouts.html"/);
  setUser({...sample,id:sample.team.members[2].id});
  account.showTeam();
  assert.deepEqual(contributions(body),[50,40,0]);
  assert.doesNotMatch(body.innerHTML,/data-act="team-review-remove"/);
  assert.doesNotMatch(body.innerHTML,/Preview tank layouts/);
  assert.match(body.innerHTML,/Leave team/);
});

test('daily check-in has one claim action and collapses the three-day forecast',t=>{
  const {account,body}=fixture(t);
  account.showCheckIn();
  assert.match(body.innerHTML,/data-act="feed"[^>]*>Check in</);
  assert.match(body.innerHTML,/<details class="check-forecast"><summary>Next three days<\/summary>/);
  assert.equal((body.innerHTML.match(/class="cycle-step /g)||[]).length,7);
});

test('first-time sign-in explains the campus ticket beside the email field and recognizes a qualifying address',t=>{
  const {account,body}=fixture(t,{guest:true});
  account.showAuth();
  assert.match(body.innerHTML,/aria-describedby="campus-offer-copy"/);
  assert.match(body.innerHTML,/\+50 Ink/);
  assert.match(body.innerHTML,/Eligible email addresses/);
  assert.match(body.innerHTML,/@northeastern\.edu/);
  function typeEmail(value) {
    const event=new Event('input');
    Object.defineProperty(event,'target',{value:{name:'email',value}});
    body.dispatchEvent(event);
    return body.querySelector('#campus-offer-copy').textContent;
  }
  assert.match(typeEmail('student@NORTHEASTERN.EDU'),/qualifies/);
  assert.doesNotMatch(typeEmail('student@another.edu'),/qualifies/);
});

test('a campus welcome ticket can be used directly from the member profile',async t=>{
  const {account,body,user}=fixture(t,{api:async(path,data)=>{
    assert.equal(path,'coupons/redeem');assert.equal(data.id,'welcome-one');
    return {user:{...user,coupons:[]}};
  }});
  user.ink={remaining:50,capacity:50};
  user.coupons=[{id:'welcome-one',reason:'Northeastern email',amount:50}];
  account.showProfile();
  assert.match(body.innerHTML,/Northeastern welcome ticket/);
  clickAction(body,'redeem','welcome-one');
  await tick();
  assert.doesNotMatch(body.innerHTML,/Northeastern welcome ticket|Invitation link/);
  assert.match(body.innerHTML,/data-act="bottles"[^>]*>Bottles<\/button>/);
});

test('members can cancel, reject an empty name, and save a new name from their own profile',async t=>{
  const requests=[];
  const {account,body,user}=fixture(t,{api:async(path,data)=>{
    requests.push([path,data]);return {user:{...user,name:data.name}};
  }});
  user.name='Old name';user.email='student@example.org';user.ink={remaining:24,capacity:50};
  account.showProfile();
  const nameLine=body.innerHTML.match(/<div class="profile-name-line">([\s\S]*?)<\/div>/)?.[1];
  assert.match(nameLine,/Old name<\/h2><button[^>]*data-act="edit-name"/);
  assert.equal((body.innerHTML.match(/data-act="edit-name"/g)||[]).length,1);
  clickAction(body,'edit-name');
  assert.match(body.innerHTML,/autocomplete="nickname"/);
  assert.match(body.innerHTML,/value="Old name"/);
  clickAction(body,'cancel-name');
  assert.deepEqual(requests,[]);
  clickAction(body,'edit-name');
  function save(value) {
    const field={value,setAttribute(){},focus(){}};
    const event=new Event('submit',{cancelable:true});
    Object.defineProperty(event,'target',{value:{matches:s=>s==='form[data-display-name]',
      dataset:{displayName:user.id},elements:{displayName:field}}});
    body.dispatchEvent(event);
  }
  save('  ');
  assert.match(body.querySelector('.acct-error').textContent,/Enter a display name/);
  save('  森林  ');
  await tick();
  assert.deepEqual(requests,[['me/name',{name:'森林',expectedMemberId:user.id}]]);
  assert.match(body.innerHTML,/森林/);
  assert.match(body.innerHTML,/student@example.org/);
});
