import assert from 'node:assert/strict';
import {setImmediate as tick, setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createTeamInviter} from '../public/team-inviter.js';

const member = id => ({id,name:id,team:{id:'team-'+id,leaderId:id,members:[{id}],outgoing:[]}});

function setup(t) {
  const storage = new Map(), listeners = {}, nodes = new Map(), reads = [], writes = [];
  const user = member('leader');
  let current = user, opened = false, html, focused;
  function mock(name,value) {
    const original = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(() => { if (original) Object.defineProperty(globalThis,name,original); else delete globalThis[name]; });
  }
  mock('localStorage',{getItem:key => storage.get(key),setItem:(key,value) => storage.set(key,value)});
  mock('location',{href:'https://wall.example/?invite=unrelated#somewhere'});
  mock('navigator',{});
  function node(selector) {
    if (selector === '[name=teamQuery]' && !html.includes('name="teamQuery"')) return null;
    if (!nodes.has(selector)) {
      const name = selector.match(/^\[name=(.+)\]$/)?.[1];
      nodes.set(selector,{name, value:'', textContent:'', innerHTML:'', attrs:{},
        focus() {
          if (focused === this) return;
          if (focused) listeners.focusout({target:focused});
          focused = nodes.get(selector);
          listeners.focusin({target:this});
        },
        select() { this.selected = true; },
        setAttribute(key,value) { this.attrs[key] = value; },
        removeAttribute(key) { delete this.attrs[key]; }
      });
    }
    return nodes.get(selector);
  }
  const body = {querySelector:node,querySelectorAll:() =>
    Array.from(node('#team-options').innerHTML.matchAll(/id="(team-option-\d+)"/g),
      ([,id]) => ({id,setAttribute(){},scrollIntoView(){}})),
    addEventListener:(type,fn) => { listeners[type] = fn; }};
  const ui = createTeamInviter({body, getUser:() => current,isOpen:() => opened,
    screen(_page,_title,contents) { opened = true; html = contents; focused = null; nodes.clear(); },
    showTeam() { opened = false; },
    api(path) {
      const pending = Promise.withResolvers();
      reads.push({params:new URL('https://wall.example/'+path).searchParams,...pending});
      return pending.promise;
    },
    request(path,data,after) {
      const pending = Promise.withResolvers();
      writes.push({path,data,...pending});
      return pending.promise.then(result => { current = result.user; after(current,null,result); });
    }
  });
  ui.open();
  return {ui,user,reads,writes,storage,node,get opened() {return opened;},
    switchUser(id) { current = member(id); ui.refresh(user); },
    mode(id) { ui.click('team-mode',{dataset:{id}}); },
    type(value) { const field = node('[name=teamQuery]'); field.value = value; ui.input(field); },
    key(key) { listeners.keydown({key,target:node('[name=teamQuery]'),preventDefault(){},stopPropagation(){}}); },
    options() { return node('#team-options').innerHTML; },
    searchForm:{dataset:{teamForm:'search'}},link() { ui.click('team-link',{}); }
  };
}

test('live name results ignore older responses and invite exactly the selected full ID',async t => {
  const h = setup(t);
  h.mode('name'); h.type('Al');
  await delay(210);
  assert.equal(h.reads[0].params.get('q'),'Al');
  h.type('Alex'); h.key('Enter');
  const first = {id:'0000abcd-1111-4111-8111-000000000000',name:'Alex <B>'};
  const second = {id:'0000beef-1111-4111-8111-000000000000',name:'Alex <B>'};
  h.reads[1].resolve({members:[first,second]});
  await tick();
  h.reads[0].resolve({members:[{id:'old-id',name:'Obsolete'}]});
  await tick();
  assert.match(h.options(),/Alex &lt;B&gt;.*ID 0000ABCD.*ID 0000BEEF/);
  assert.match(h.options(),/aria-label="Alex &lt;B&gt;, ID 0000BEEF"/);
  assert.match(h.options(),/<span>Alex &lt;B&gt;<\/span> <small>ID 0000BEEF/);
  assert.doesNotMatch(h.options(),/Obsolete/);
  h.ui.submit(h.searchForm);
  assert.equal(h.writes.length,0);
  h.key('ArrowDown'); h.key('ArrowDown'); h.key('Enter');
  h.ui.submit(h.searchForm); h.ui.submit(h.searchForm);
  assert.equal(h.writes.length,1);
  assert.deepEqual(h.writes[0].data,{teamId:'team-leader',target:second.id,expectedMemberId:'leader'});
  assert.equal(h.writes[0].path,'team/invite');
  h.writes[0].resolve({user:h.user});
  await tick();
  assert.equal(h.opened,false);
});

test('recent searches keep five distinct queries per account and method, including ID prefixes and UUIDs',async t => {
  const h = setup(t);
  h.mode('id');
  const uuid = 'abc00123-1111-4111-8111-000000000000';
  for (const term of ['f','ff','fff','abc00123','abc00123-','abc00123-11',uuid]) {
    h.type(term); h.key('Enter');
    assert.equal(h.reads.at(-1).params.get('q'),term);
    h.reads.at(-1).resolve({members:[]});
  }
  h.type('');
  assert.match(h.options(),/abc00123-1111-4111-8111-000000000000.*abc00123-11.*abc00123-</);
  assert.equal((h.options().match(/role="option"/g) || []).length,5);
  assert.doesNotMatch(h.options(),/>ff?</);
  h.mode('name');
  assert.equal(h.options(),'');
  h.type('Mina');
  h.node('[data-ti-send]').focus();  // Leaving the field commits a real search even before its debounce expires.
  assert.equal(h.reads.at(-1).params.get('q'),'Mina');
  h.node('[name=teamQuery]').focus(); h.type('');
  assert.match(h.options(),/>Mina</);
  h.type('not-a-search@example.com'); h.key('Enter');
  assert.doesNotMatch([...h.storage.values()].join(''),/@/);
  const oldRequest = h.reads.at(-1);
  h.switchUser('other'); h.ui.open(); h.mode('name');
  oldRequest.resolve({members:[{id:'old',name:'Other account result'}]});
  await tick();
  assert.equal(h.options(),'');
  h.mode('id');
  assert.equal(h.options(),'');
});

test('email invitations and a single-use link respect reservations and the clipboard fallback',async t => {
  const h = setup(t);
  const emailForm = {dataset:{teamForm:'email'}, reportValidity:() => true,elements:{email:{value:'  MeMbEr@example.org  '}}};
  h.user.team.outgoing.push({id:'pending',kind:'email',name:'member@example.org'});
  h.ui.submit(emailForm);
  assert.equal(h.writes.length,0);
  emailForm.elements.email.value = ' New@example.org ';
  h.ui.submit(emailForm);
  assert.equal(h.writes[0].data.target,'new@example.org');
  h.writes[0].resolve({user:h.user});
  await tick();
  h.ui.open(); h.mode('link');
  h.user.team.members.push({id:'two'},{id:'three'});
  h.link(); h.link();
  assert.equal(h.writes.length,2);
  assert.equal(h.writes[1].path,'team/link');
  h.user.team.outgoing.push({id:'one-link',kind:'link',token:'leader.one-link'});
  h.writes[1].resolve({user:h.user,token:'leader.one-link'});
  await tick();
  h.link();
  await tick();
  assert.equal(h.node('[name=teamLink]').value,'https://wall.example/?teamInvite=leader.one-link');
  assert.equal(h.node('[name=teamLink]').selected,true);
  assert.match(h.node('.ti-status').textContent,/selected link/);
  h.mode('email');
  assert.equal(h.node('[data-ti-send]').disabled,true);
  h.ui.submit(emailForm);
  assert.equal(h.writes.length,2);
});
