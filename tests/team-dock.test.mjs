import test from 'node:test';
import assert from 'node:assert/strict';
import {createTeamBottles,dockReading,sampleDockMember,teamInkState} from '../public/team-dock.js';

test('the same pooled balance drives the team at rest and reserves shared Ink for a draft',() => {
  const member = sampleDockMember(5);
  const shared = dockReading(member,0);
  assert.equal(shared.caption,'Team Ink');
  assert.equal(shared.state.left,160);
  assert.equal(shared.state.capacity,280);
  assert.equal(dockReading(member,65).state.left,95);
  assert.equal(dockReading(member,170).state.over,10);
  const legacy = {...member,team:{members:[{remaining:42,capacity:50},{remaining:118,capacity:230}]}};
  assert.deepEqual(teamInkState(legacy,65),dockReading(member,65).state);
  const updated = {...member,team:{...member.team,remaining:200,capacity:320}};
  assert.equal(teamInkState(updated,10).left,190);
  assert.equal(teamInkState(updated).capacity,320);
});

test('private posting allowances never change the pool shown in the team tanks',() => {
  const member = sampleDockMember(5);
  const limited = {...member,ownerInk:{mode:'limited'},ink:{remaining:900,capacity:1250}};
  const unlimited = {...member,ink:{unlimited:true}};
  for (const user of [limited,unlimited]) assert.deepEqual(teamInkState(user,65),teamInkState(member));
  assert.equal(dockReading(limited,65).state.left,835);
  assert.equal(dockReading(unlimited,170).state.unlimited,true);
  assert.equal(dockReading({...member,ink:{remaining:12,capacity:30}},0,{studio:false}).state.left,12);
});

test('each preview size from one to five includes the owner and funds one pool from daily contributions',() => {
  for (const size of [1,2,3,4,5]) {
    const member = sampleDockMember(size);
    const roster = member.team?.members || [member];
    assert.equal(roster.length,size);
    assert.ok(roster.some(person => person.id === member.id));
    assert.equal(member.ink.remaining,[42,76,94,153,160][size-1]);
    assert.equal(member.ink.capacity,roster.reduce((sum,p) => sum+p.contributed,0));
    assert.ok(roster.every(person => !Object.hasOwn(person,'remaining')));
  }
  assert.equal(sampleDockMember(1).team,null);
  for (const invalid of [0,2.5,6,NaN]) assert.equal(sampleDockMember(invalid),null);
  assert.equal(dockReading(null,0).caption,'');
});

// The vector path also runs in browsers that decline a 2D canvas context.
function dockGroup() {
  const doc = {createElement() {
    return {ownerDocument:doc,dataset:{},children:[],attrs:{},events:{},innerHTML:'',textContent:'',
      style:{setProperty(name,value){this[name]=value;}},classList:{toggle(){}},
      setAttribute(name,value){this.attrs[name]=value;},
      addEventListener(name,callback){this.events[name]=callback;},
      querySelectorAll() {
        this.parts = Object.fromEntries([...this.innerHTML.matchAll(/data-part="([^"]+)"/g)].map(([,part]) =>
          [part,{dataset:{part},setAttribute(name,value){this[name]=value;}}]));
        return Object.values(this.parts);
      },
      append(...nodes){for(const node of nodes)this.insertBefore(node,null);},
      insertBefore(node,next) {
        node.remove();
        this.children.splice(next ? this.children.indexOf(next) : this.children.length,0,node);
        node.parent=this;
      },
      remove(){if(this.parent){this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;}}
    };
  }};
  return doc.createElement();
}

test('the viewer gets the one shared reading and every glass reflects the same draft',() => {
  const group = dockGroup(), chosen = [];
  const render = createTeamBottles(group,id=>chosen.push(id));
  const sample = sampleDockMember(5);
  const member = {...sample,id:sample.team.members[3].id};
  render(member);
  assert.equal(group.dataset.count,'5');
  assert.equal(group.style['--tank-count'],'5');
  assert.equal(group.hidden,false);
  const buttons = [...group.children];
  const glasses = buttons.map(button=>button.children[0]);
  buttons.forEach(button=>button.events.click());
  assert.deepEqual(chosen,[member.id,...sample.team.members.filter(person=>person.id!==member.id).map(person=>person.id)]);
  assert.deepEqual(buttons.map(button=>button.dataset.slot),['0','1','2','3','4']);
  assert.deepEqual(buttons.map(button=>button.dataset.self),['true','false','false','false','false']);
  assert.equal(buttons[0].attrs['aria-label'],'Shared Ink, 160 of 280. Open Bottle collection');
  assert.equal(buttons[0].children[1].hidden,true);
  assert.equal(buttons[0].title,'');
  assert.equal(new Set(glasses.map(glass=>glass.innerHTML.match(/id="(ink-glass-\d+)-inside"/)[1])).size,5);
  for (const button of buttons) {
    assert.equal(button.children.length,button === buttons[0] ? 2 : 1);
    if (button !== buttons[0]) {
      assert.equal(button.attrs['aria-label'],'Open Team');
      assert.doesNotMatch(button.children[0].innerHTML,/team-glass-reading/);
    }
    assert.doesNotMatch(button.children[0].innerHTML,/class="vessel-reading-wet"/);
  }
  assert.deepEqual(glasses.map(glass=>glass.dataset.vessel),['conical','round','inkwell','conical','round']);
  const initialLines = glasses.map(glass=>glass.parts['liquid-line'].d);
  const upper = glasses[0].parts['team-remaining'], lower = glasses[0].parts['team-capacity'];
  assert.equal(upper.textContent,'160');assert.equal(lower.textContent,'280');
  assert.equal(upper['font-size'],lower['font-size']);assert.ok(upper['font-size']>12);
  assert.equal(new Set(initialLines).size,3);
  assert.equal(initialLines[0],initialLines[3]);
  assert.equal(initialLines[1],initialLines[4]);
  const height = path => {
    const coords = Array.from(path.matchAll(/-?\d+(?:\.\d+)?/g),m=>Number(m[0]));
    assert.ok(coords.length>8 && Math.abs(coords[1]-coords.at(-1))<.45,'meniscus endpoints are level');
    return coords[1];
  };
  render(member,65);
  assert.deepEqual(group.children,buttons);
  assert.equal(upper.textContent,'95');assert.equal(lower.textContent,'280');
  for (const [i,glass] of glasses.entries()) {
    assert.equal(glass.parts['reserve-line'].d,initialLines[i]);
    assert.ok(height(glass.parts['liquid-line'].d)>height(initialLines[i]));
  }
  for (const remaining of [0,280]) {
    render({...member,team:{...member.team,remaining}});
    assert.equal(upper.textContent,String(remaining));
    for (const glass of glasses) {
      assert.equal(Boolean(glass.parts['liquid-line'].d),remaining>0);
      assert.equal(glass.parts['reserve-line'].d,'');
    }
  }
  const smaller=sampleDockMember(3);
  render(smaller,0,{sample:true});
  assert.deepEqual(group.children,[buttons[1],buttons[2],buttons[3]]);
  assert.equal(buttons[1].title,'Open team tank preview');
  assert.equal(buttons[1].children[1].textContent,'Preview tanks');
  assert.equal(buttons[1].children[1].hidden,false);
  assert.equal(glasses[1].parts['team-remaining'].textContent,'94');
  render({...smaller,team:{...smaller.team,members:[smaller.team.members[0],smaller.team.members[2]]}});
  assert.deepEqual(group.children,[buttons[1],buttons[3]]);
  assert.equal(buttons[1].children[1].hidden,true);
  assert.equal(glasses[3].dataset.vessel,'round');
  render(sampleDockMember(1));
  assert.equal(group.children.length,0);assert.equal(group.hidden,true);
});
