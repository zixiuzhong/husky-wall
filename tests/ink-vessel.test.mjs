import test from 'node:test';
import assert from 'node:assert/strict';
import {bindInkBottle,bindWallHusky,createInkVessel,describeInk,inkState} from '../public/ink-vessel.js';

function mount(kind) {
  const parts = Object.fromEntries(['reserve','reserve-surface','reserve-line','liquid','liquid-surface','liquid-line','readout-clip','number','limit','draft','divider']
    .map(part => [part,{dataset:{part},setAttribute(name,value) {this[name]=value;}}]));
  const classes = new Set();
  const node = {dataset:{},classList:{toggle(name,on){if (on) classes.add(name); else classes.delete(name);}},
    querySelectorAll(){return Object.values(parts);}};
  const paint = createInkVessel(node,kind);
  return {node,parts,classes,paint};
}
const numbers = path => Array.from(path.matchAll(/-?\d+(?:\.\d+)?/g), match => Number(match[0]));

test('both tilted vessels preserve a horizontal gravity plane between the sides of a mid-body meniscus',() => {
  for (const kind of ['round','conical']) {
    const {parts,paint}=mount(kind);
    let lastLevel=Infinity;
    for (const remaining of [24,31,40]) {
      paint(inkState({remaining,capacity:50},0));
      const front=numbers(parts['liquid-line'].d);
      assert.ok(front.length>12);
      assert.ok(Math.abs(front[1]-front.at(-1))<.45);
      assert.ok(front[1]<lastLevel);
      lastLevel=front[1];
      assert.equal(parts.reserve.d,'');
    }
  }
});

test('zero, reserved, unlimited and over-budget states update the same rendered vessel',() => {
  const {parts,classes,paint}=mount('round');
  paint(inkState({capacity:50,remaining:0},0));
  assert.equal(parts.liquid.d,'');
  assert.equal(parts.reserve.d,'');
  const finite=inkState({capacity:50,remaining:35},15);
  assert.equal(finite.left,20);paint(finite);
  assert.ok(parts.reserve.d && parts.liquid.d && parts.reserve.d!==parts.liquid.d);
  const unlimited=inkState({unlimited:true},500);
  assert.equal(unlimited.over,0);assert.equal(unlimited.left,null);paint(unlimited);
  assert.ok(parts.reserve.d && parts.liquid.d && !classes.has('is-over'));
  const over=inkState({capacity:50,remaining:5},20);
  assert.equal(over.over,15);paint(over);
  assert.equal(parts.liquid.d,'');assert.ok(parts.reserve.d);assert.ok(classes.has('is-over'));
  paint(inkState({capacity:50,remaining:5},0));
  assert.equal(classes.has('is-over'),false);
});

test('legacy shapes and unknown tank URLs resolve to an open glass model',() => {
  for (const [kind,expected] of [['well','round'],['tube','conical'],['conical','conical'],['toString','round'],[null,'round']]) {
    const {node}=mount(kind);
    assert.equal(node.dataset.vessel,expected);
    assert.match(node.innerHTML,/class="vessel-rim"[^>]+fill-rule="evenodd"/);
    assert.match(node.innerHTML,/class="vessel-throat"/);
  }
});

test('finite balances sit diagonally in the glass with the projected debit underneath',() => {
  for (const kind of ['round','conical']) {
    const {node,parts,paint}=mount(kind);
    const d=node.innerHTML.match(/class="vessel-inner" d="([^"]+)"/)[1];
    const outline=[...d.matchAll(/(?:M|L)(-?[\d.]+) (-?[\d.]+)/g)].map(m=>[+m[1],+m[2]]);
    for (const [ink,cost,visible] of [
      [{remaining:50,capacity:50},0,['50','50','']],
      [{remaining:50,capacity:50},18,['32','50','−18']],
      [{remaining:0,capacity:50},0,['0','50','']],
      [{remaining:5,capacity:50},20,['0','50','!15']],
      [{remaining:0,capacity:0},0,['0','0','']],
      [{unlimited:true},0,['∞','','']],
      [{unlimited:true},9,['∞','','−9']],
      [{remaining:8876543210987654,capacity:Number.MAX_SAFE_INTEGER},0,['8.8e15','9e15','']],
      [{remaining:8876543210987654,capacity:Number.MAX_SAFE_INTEGER},15,['8.8e15','9e15','−15']]
    ]) {
      const state=inkState(ink,cost);paint(state);
      assert.deepEqual(['number','limit','draft'].map(key=>parts[key].textContent),visible);
      assert.equal(parts['readout-clip'].d,parts.liquid.d);
      for (const key of ['number','limit','draft']) {
        const row=parts[key];
        if (!row.textContent) continue;
        const y=Math.round((row.y-row['font-size']*.34)*2)/2;
        const bounds=outline.filter(p=>p[1]===y).map(p=>p[0]);
        assert.ok(+row.x-row.textLength/2>=Math.min(...bounds));
        assert.ok(+row.x+row.textLength/2<=Math.max(...bounds));
        assert.ok(row['font-size']>=8);
      }
      if(!ink.unlimited){
        assert.ok(+parts.number.y < +parts.limit.y && +parts.number.x < +parts.limit.x);
        assert.equal(parts.divider.textContent,'/');
      }
      if(cost)assert.ok(+parts.draft.y>+parts.number.y);
      if(ink.capacity===Number.MAX_SAFE_INTEGER) {
        assert.ok(describeInk(state).includes(state.left.toLocaleString('en-US')));
        assert.ok(describeInk(state,'zh').includes('9,007,199,254,740,991'));
      }
    }
  }
});

function interactiveButton(reduced=false) {
  const view=new EventTarget(), button=new EventTarget(), classes=new Set(), properties=new Map(), timers=new Map();
  let next=0, capture=null;
  Object.assign(view,{
    AbortController,matchMedia:()=>({matches:reduced}),
    setTimeout(fn){timers.set(++next,fn);return next;},clearTimeout(id){timers.delete(id);}
  });
  Object.assign(button,{
    ownerDocument:{defaultView:view},
    classList:{add:(...names)=>names.forEach(n=>classes.add(n)),remove:(...names)=>names.forEach(n=>classes.delete(n))},
    style:{setProperty:(name,value)=>properties.set(name,value),removeProperty:name=>properties.delete(name)},
    setPointerCapture:id=>{capture=id;},hasPointerCapture:id=>capture===id,releasePointerCapture:()=>{capture=null;}
  });
  function emit(target,type,fields={}) {
    const event=Object.assign(new Event(type,{cancelable:true}),{
      pointerId:1,button:0,isPrimary:true,clientX:50,clientY:50,pointerType:'mouse',detail:1,...fields
    });
    target.dispatchEvent(event);return event;
  }
  return {button,view,classes,properties,emit,finishTimers(){for (const fn of timers.values()) fn();timers.clear();}};
}

test('bottle numerals keep an equal default size and can emphasize the lower number',()=>{
  for (const kind of ['round','conical']) {
    const {node,parts,paint}=mount(kind);
    for (const [ratio,scale] of [['equal',1],['lower',1.1]]) {
      node.ownerDocument={documentElement:{dataset:{inkRatio:ratio}}};
      paint(inkState({remaining:28,capacity:50},0));
      assert.ok(Math.abs(parts.limit['font-size']/parts.number['font-size']-scale)<.002);
    }
  }
});

test('a bottle drag stays bounded, settles, and consumes only its own native click',()=>{
  const {button,view,classes,properties,emit,finishTimers}=interactiveButton();
  let opened=0;
  const dispose=bindInkBottle(button,()=>opened++);
  emit(button,'pointerdown'); assert.ok(classes.has('ink-bubbling'));
  emit(view,'pointermove',{clientX:800});assert.ok(classes.has('ink-dragging'));assert.equal(properties.get('--ink-angle'),'14deg');
  assert.equal(properties.get('--ink-slosh'),'-8.96deg');
  emit(view,'pointermove',{clientX:-100});assert.equal(properties.get('--ink-angle'),'-14deg');
  emit(view,'pointerup');assert.equal(properties.size,0);assert.equal(classes.has('ink-pressed'),false);
  assert.ok(emit(button,'click').defaultPrevented);assert.equal(opened,0);
  emit(button,'pointerdown');emit(view,'pointerup',{clientX:52});emit(button,'click');assert.equal(opened,1);
  emit(button,'pointerdown');emit(view,'pointercancel');
  emit(button,'click',{pointerType:'',detail:0});assert.equal(opened,2);
  finishTimers();assert.equal(classes.has('ink-bubbling'),false);
  dispose();emit(button,'click');assert.equal(opened,2);
});

test('touch taps, final movement on release, other pointers and reduced motion preserve wallet activation',()=>{
  const {button,view,classes,emit}=interactiveButton(true);let opened=0;
  const dispose=bindInkBottle(button,()=>opened++);
  const touch={pointerType:'touch'};
  emit(button,'pointerdown',touch);assert.equal(classes.has('ink-bubbling'),false);
  emit(view,'pointermove',{...touch,pointerId:3,clientX:200});assert.equal(classes.has('ink-dragging'),false);
  emit(view,'pointerup',{...touch,clientX:54});emit(button,'click',touch);assert.equal(opened,1);
  emit(button,'pointerdown',touch);emit(view,'pointerup',{...touch,clientX:100});
  emit(button,'click',{...touch,detail:0});assert.equal(opened,1);
  emit(button,'pointerdown',touch);emit(view,'blur');assert.equal(classes.has('ink-pressed'),false);
  emit(button,'click',{detail:0,pointerType:''});assert.equal(opened,2);
  dispose();
});

test('bubbles are clipped to both the moving glass cavity and the current gray or black liquid',()=>{
  for (const kind of ['round','conical']) {
    const {node,parts,paint}=mount(kind);
    const inner=node.innerHTML;
    const id=inner.match(/id="(ink-glass-\d+)-inside"/)[1];
    assert.ok(inner.includes('<use href="#'+id+'-reserve"/><use href="#'+id+'-liquid"/>'));
    assert.ok(inner.indexOf('clip-path="url(#'+id+'-inside)"')<inner.indexOf('class="vessel-bubbles"'));
    assert.ok(inner.includes('clip-path="url(#'+id+'-ink)"><g class="vessel-bubbles"'));
    paint(inkState({remaining:0,capacity:50}));assert.equal(parts.liquid.d+parts.reserve.d,'');
    paint(inkState({remaining:5,capacity:50},12));assert.equal(parts.liquid.d,'');assert.ok(parts.reserve.d);
  }
});

test('the wall husky perks on press and opens check-in once for each native click or keyboard activation',()=>{
  const {button,classes,emit,finishTimers}=interactiveButton();let opened=0;
  const dispose=bindWallHusky(button,()=>opened++);
  emit(button,'pointerdown');assert.ok(classes.has('husky-responding'));assert.equal(opened,0);
  emit(button,'click');assert.equal(opened,1);finishTimers();assert.equal(classes.has('husky-responding'),false);
  emit(button,'click',{detail:0,pointerType:''});assert.equal(opened,2);assert.ok(classes.has('husky-responding'));
  dispose();assert.equal(classes.has('husky-responding'),false);emit(button,'click');assert.equal(opened,2);
});
