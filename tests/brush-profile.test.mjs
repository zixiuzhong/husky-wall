import test from 'node:test';
import assert from 'node:assert/strict';
import {createBrushProfile} from '../public/brush-profile.js';
import {normalizeBrushPreferences} from '../public/brush-settings.js';

function memory() {
  const data=new Map();
  return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
}
const ready=()=>new Promise(resolve=>setImmediate(resolve));
function server() {
  const states=new Map();
  let member;
  return {
    signIn(id) { member=id; },
    async request(body) {
      const state=states.get(member) || {memberId:member,revision:0,settings:null};
      if(!body) return state;
      if(body.expectedMemberId!==member || body.revision!==state.revision) throw Object.assign(new Error(),{status:409});
      const next={memberId:member,revision:state.revision+1,settings:body.settings};
      states.set(member,next);return next;
    }
  };
}
function client(server,local=memory(),session=memory()) {
  let settings;
  const profile=createBrushProfile({local,session,request:server.request,delay:100000,
    apply:value=>{settings=value;}});
  return {profile,get settings(){return settings;}};
}
test('brush, tip, color and response follow the signed-in member across devices while guest stays separate',async()=>{
  const api=server(),a=client(api),b=client(api);
  const all={brush:'splatter-cap',width:23,color:'#ea360b',flow:58,spread:138,smoothing:65};
  a.profile.edit({color:'#123456'});
  api.signIn('alice');a.profile.setMember('alice');await ready();
  assert.equal(a.settings.color,'#2048a8');
  a.profile.edit(all);await a.profile.flush();
  b.profile.setMember('alice');await ready();assert.deepEqual(b.settings,all);
  api.signIn('bob');b.profile.setMember('bob');await ready();assert.deepEqual(b.settings,normalizeBrushPreferences());
  a.profile.setMember(null);assert.equal(a.settings.color,'#123456');
  a.profile.destroy();b.profile.destroy();
});
test('a stale device merges its changed field onto the newly committed settings',async()=>{
  const api=server(),a=client(api),b=client(api);api.signIn('alice');
  a.profile.setMember('alice');b.profile.setMember('alice');await ready();
  a.profile.edit({color:'#daa411'});await a.profile.flush();
  b.profile.edit({width:18});await b.profile.flush(); // stale revision
  await b.profile.flush(); // read the current server version and retry the same field
  assert.equal(b.settings.width,18);assert.equal(b.settings.color,'#daa411');
  a.profile.destroy();b.profile.destroy();
});
test('a pending edit is restored only for the account that made it',async()=>{
  const api=server(),session=memory(),local=memory();
  const a=client(api,local,session);api.signIn('alice');a.profile.setMember('alice');await ready();
  a.profile.edit({brush:'twin-tip'});a.profile.destroy();
  api.signIn('bob');const b=client(api,local,session);b.profile.setMember('bob');await ready();
  assert.equal(b.settings.brush,'skinny-cap');
  api.signIn('alice');b.profile.setMember('alice');await ready();
  assert.equal((await api.request()).settings.brush,'twin-tip');
  b.profile.destroy();
});
