import test from 'node:test';
import assert from 'node:assert/strict';
import {createBottleShelf} from '../public/bottle-shelf.js';

function element() {
  const children=new Map();
  return {
    dataset:{},attrs:{},events:{},classList:{toggle(){}},ownerDocument:{documentElement:{dataset:{}}},
    addEventListener(name,handler) {this.events[name]=handler;},
    setAttribute(name,value) {this.attrs[name]=value;}, removeAttribute(name) {delete this.attrs[name];},
    focus() {this.hasFocus=true;},
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector,element());
      return children.get(selector);
    },
    querySelectorAll(selector) {
      if (selector!=='[data-part]') return [];
      const parts=[...this.innerHTML.matchAll(/data-part="([^"]+)"/g)].map(([,part])=>{
        const node=element();node.dataset.part=part;return node;
      });
      this.parts=Object.fromEntries(parts.map(node=>[node.dataset.part,node]));
      return parts;
    },
  };
}

test('visitors can inspect a locked bottle with the keyboard without spending or equipping anything',async()=>{
  const body=element(),requests=[];
  const choices=['flask','well','bulb','octopus','writing','archive'].map(id=>{
    const button=element();button.dataset.bottle=id;return button;
  });
  body.querySelectorAll=selector=>selector==='[data-bottle-choice] button'?choices:[];
  const user={id:'artist',ink:{remaining:1,capacity:50},bottles:{
    equipped:'flask',unlocked:['flask','well'],loginDays:4,usage:{text:105,draw:33,pdf:7},
  }};
  const shelf=createBottleShelf({body,getUser:()=>user,screen(_page,_title,html){body.innerHTML=html;},
    request(_path,data,after){requests.push(data);user.bottles.equipped=data.bottleId;after();}
  });
  shelf.show();
  const find=selector=>body.querySelector(selector);
  function key(index,keyName) {
    find('[data-bottle-choice]').events.keydown({target:choices[index],key:keyName,preventDefault(){}});
  }
  assert.doesNotMatch(body.innerHTML,/Drag to tilt|45% sample fill|bottle-preview-hint/);
  assert.equal(find('.bottle-handle').attrs['aria-label'],'Tilt Studio Flask preview');
  assert.doesNotMatch(body.innerHTML,/Back to Ink wallet/);
  assert.equal(choices[0].tabIndex,0);
  key(0,'ArrowDown');
  assert.equal(choices[3].hasFocus,true);
  assert.equal(find('.bottle-detail-title').textContent,'Octopus');
  assert.equal(find('.bottle-progress progress').value,33);
  assert.equal(find('[data-equip-bottle]').hidden,true);
  find('[data-equip-bottle]').events.click();
  assert.deepEqual(requests,[]);
  key(3,'End');
  assert.equal(find('.bottle-detail-title').textContent,'Book Spine');
  assert.equal(find('.bottle-condition').textContent,'Spend 1,000 Ink on uploads.');
  assert.equal(find('.bottle-progress span').textContent,'7 / 1,000 Ink');
  user.bottles.usage.pdf+=12;
  shelf.refresh();
  assert.equal(find('.bottle-progress span').textContent,'19 / 1,000 Ink');
  key(5,'Home');key(0,'ArrowRight');
  assert.equal(find('[data-equip-bottle]').hidden,false);
  assert.equal(user.bottles.equipped,'flask');
  find('[data-equip-bottle]').events.click();
  await Promise.resolve();
  assert.deepEqual(requests,[{bottleId:'well',expectedMemberId:'artist'}]);
  assert.equal(find('.bottle-state').textContent,'Equipped');
  // The display case keeps its sample, including when a live profile poll returns a full tank.
  const model=find('.bottle-stage-preview');
  const shown=model.parts.liquid.attrs.d;
  user.ink.remaining=50;
  shelf.refresh();
  assert.equal(model.parts.liquid.attrs.d,shown);
  shelf.dispose();
});
