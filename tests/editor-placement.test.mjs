import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {createWallEditor} from '../public/editor.js';
import {normalizeMark} from '../lib/wall/marks.js';

// Exercise the shipped editor's event handlers and submission payload in Node.
// Layout, image decoding and canvas pixels are supplied by the host in production.
class Control extends EventTarget {
  constructor(tag) {
    super();
    this.tagName=tag.toUpperCase();
    this.className=''; this.children=[]; this.dataset={}; this.attributes=new Map();
    this.style={setProperty(key,value){this[key]=value;}};
    this.classList={
      contains:key=>this.className.split(' ').includes(key),
      add:(...keys)=>{this.className=[...new Set([...this.className.split(' '),...keys])].join(' ').trim();},
      remove:(...keys)=>{this.className=this.className.split(' ').filter(key=>!keys.includes(key)).join(' ');},
      toggle:(key,force)=>{const on=force ?? !this.classList.contains(key);this.classList[on ? 'add' : 'remove'](key);}
    };
    this.clientLeft=this.clientTop=this.clientWidth=this.clientHeight=this.scrollHeight=0;
    this.width=300; this.height=150; this.value='';
  }
  append(...children) { for(const child of children){child.remove();child.parentElement=this;this.children.push(child);} }
  prepend(child) { this.append(child);this.children.unshift(this.children.pop()); }
  replaceChildren(...children) { for(const child of [...this.children]) child.remove();this.append(...children); }
  remove() { if(this.parentElement) this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null; }
  matches(selector) {
    return selector.split(/,\s*/).some(part=>{
      if(part.startsWith('.')) return this.classList.contains(part.slice(1));
      if(part==='[data-placeholder]') return Object.hasOwn(this.dataset,'placeholder');
      return this.tagName.toLowerCase()===part;
    });
  }
  closest(selector) {return this.matches(selector) ? this : this.parentElement?.closest(selector) || null;}
  contains(child) {return child===this || this.children.some(element=>element.contains(child));}
  querySelectorAll(selector) {return this.children.flatMap(child=>[...(child.matches(selector) ? [child] : []),...child.querySelectorAll(selector)]);}
  querySelector(selector) {return this.querySelectorAll(selector)[0] || null;}
  setAttribute(key,value) {this.attributes.set(key,String(value));}
  removeAttribute(key) {this.attributes.delete(key);}
  toggleAttribute(key,on) {if(on)this.setAttribute(key,'');else this.removeAttribute(key);}
  focus() {document.activeElement=this;}
  setSelectionRange(start,end) {this.selectionStart=start;this.selectionEnd=end;}
  get options() {return this.children;}
  get offsetWidth() {return this.classList.contains('wbe-handle') ? 44 : this.clientWidth;}
  getBoundingClientRect() {return this.rect || {left:0,top:0,width:this.clientWidth,height:this.clientHeight};}
  getContext() {
    let painted=false;
    return this.context ||= {
      clearRect(){painted=false;}, drawImage(){painted=true;}, fillRect(){painted=true;},
      getImageData:()=>({data:Uint8Array.of(0,0,0,painted?255:0)}),
      save(){},restore(){},beginPath(){},arc(){},fill(){painted=true;},
      createRadialGradient:()=>({addColorStop(){}})
    };
  }
}

const boardRect={left:80,top:35,width:800,height:500};
function setup(t,{onOpenPost}={}) {
  const document=new Control('document'), body=new Control('body'), root=new Control('html');
  Object.assign(document,{body,documentElement:root,activeElement:body,createElement:tag=>new Control(tag),
    createElementNS:(_,tag)=>new Control(tag)});
  root.dataset.editorUi='full';document.append(root);root.append(body);
  const board=new Control('main'), panel=new Control('aside');
  Object.assign(board,{clientWidth:1000,clientHeight:625,offsetHeight:625,rect:boardRect});
  body.append(board,panel);
  const observer=class {observe(){} disconnect(){}};
  // Node treats a boolean capture flag differently on removal. Browsers accept
  // both spellings, so gesture listeners must actually detach between drags.
  const window=new EventTarget();
  window.removeEventListener=function(type,listener,options) {
    EventTarget.prototype.removeEventListener.call(this,type,listener,options===true ? {capture:true} : options);
  };
  const globals={document,window,location:new URL('https://example.test/'),
    MutationObserver:observer,ResizeObserver:observer,getComputedStyle:()=>({fontSize:'16px'}),
    requestAnimationFrame:callback=>setImmediate(callback),cancelAnimationFrame:clearImmediate,
    Image:class {naturalWidth=300;naturalHeight=200;async decode(){}},
    fetch:async()=>Response.json({settings:{}})};
  const originals=new Map();
  for(const [key,value] of Object.entries(globals)) {
    originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  const posts=[],costs=[];
  let boardId='ryder',ink=Infinity;
  const editor=createWallEditor({board,panel,onOpenPost,getBoardId:()=>boardId,getInk:()=>ink,onCost:ink=>costs.push(ink),
    async submit(mark,file){posts.push({mark,file});return {id:String(posts.length)};}});
  t.after(()=>{
    editor.destroy();
    for(const [key,original] of originals)
      if(original) Object.defineProperty(globalThis,key,original);else delete globalThis[key];
  });
  return {board,panel,editor,posts,costs,setInk:value=>{ink=value;editor.refresh();},open:kind=>editor.open(kind,null,{focus:false}),
    switchBoard:id=>{editor.close();boardId=id;},
    place:()=>board.querySelector('.wbe-placement'),holder:()=>board.querySelector('.wbe-draft'),
    post:()=>panel.querySelector('.wbe-confirm'),input:()=>panel.querySelector('.wbe-file')};
}

function fire(target,type,properties={}) {
  assert.ok(target,'an interaction needs a live control');
  const event=Object.assign(new Event(type,{cancelable:true}),properties);
  target.dispatchEvent(event);
  return target['on'+type]?.(event);
}

function point(x,y) {return {clientX:boardRect.left+x*boardRect.width,clientY:boardRect.top+y*boardRect.height};}
function pointer(target,type,x,y) {return fire(target,type,{...point(x,y),button:0,pointerId:9,isPrimary:true});}
function near(actual,expected,tolerance=.002) {assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} expected within ${tolerance} of ${expected}`);}
function assertWaiting(h) {
  assert.ok(h.place());
  assert.ok(!h.holder() || h.holder().hidden,'a waiting tool must not display a centered frame');
  assert.equal(h.post().disabled,true);
}
function imageFile() {return new File([Uint8Array.of(255,216,255)],'tag.jpg',{type:'image/jpeg'});}
async function loaded(h,file) {
  for(let i=0;i<25 && h.panel.querySelector('.wbe-file-name').textContent!==file.name;i++) await tick();
  assert.equal(h.panel.querySelector('.wbe-file-name').textContent,file.name);
}

test('opening and switching all three tools never creates a visible draft or a payable post', async t=>{
  const h=setup(t);
  for(const kind of ['text','draw','pdf','text']) {
    h.open(kind);assertWaiting(h);assert.equal(h.costs.at(-1),0);
    await h.post().onclick();
  }
  assert.deepEqual(h.posts,[]);
});

test('text starts at the chosen spot and its content and position survive switching tools and walls',async t=>{
  const h=setup(t),x=.18,y=.64;
  h.open('text');pointer(h.place(),'pointerdown',x,y);
  const field=h.holder().querySelector('textarea');
  assert.equal(document.activeElement,field);
  field.value='At this spot';fire(field,'input');
  const before={left:h.holder().style.left,top:h.holder().style.top};
  h.open('draw');assertWaiting(h);
  h.switchBoard('main');h.open('text');assertWaiting(h);
  h.switchBoard('ryder');h.open('text');
  assert.equal(h.place(),null);
  assert.equal(h.holder().querySelector('textarea').value,'At this spot');
  assert.equal(h.holder().style.left,before.left);assert.equal(h.holder().style.top,before.top);
  await h.post().onclick();
  const {mark}=h.posts[0];
  assert.equal(mark.board,'ryder');assert.equal(mark.content.text,'At this spot');
  // For left-aligned type, the writing origin is the upper-left of the box.
  near(mark.x-mark.w/2,x,.025);near(mark.y-mark.h/2,y,.04);
});

test('the first drawing drag paints from pointerdown through pointerup even near a wall edge',async t=>{
  const h=setup(t);
  h.open('draw');
  pointer(h.place(),'pointerdown',.78,.04);
  pointer(window,'pointermove',.81,.06);
  pointer(window,'pointerup',.86,.10);
  assert.equal(h.post().disabled,false);
  h.open('text');h.open('draw');
  assert.equal(h.place(),null);
  await h.post().onclick();
  const {mark}=h.posts[0],{strokes,space}=mark.content;
  assert.equal(strokes.length,1);
  const mapped=strokes[0].points.map(([x,y])=>[mark.x-mark.w/2+x*space.w/1000,mark.y-mark.h/2+y*space.h/1000]);
  assert.ok(mapped.length>=2);
  near(mapped[0][0],.78); near(mapped[0][1],.04);
  near(mapped.at(-1)[0],.86);near(mapped.at(-1)[1],.10);
});

test('choosing a file or dropping onto the inspector waits for an explicit wall position and survives switching tools',async t=>{
  const h=setup(t);
  for(const method of ['choose','drop']) {
    h.open('pdf');const file=imageFile();
    if(method==='choose'){h.input().files=[file];fire(h.input(),'change');}
    else fire(h.panel,'drop',{...point(.5,.5),dataTransfer:{types:['Files'],files:[file]}});
    await loaded(h,file);assertWaiting(h);
    const count=h.posts.length;await h.post().onclick();assert.equal(h.posts.length,count);
    h.open('draw');h.open('pdf');
    assertWaiting(h);assert.equal(h.panel.querySelector('.wbe-file-name').textContent,file.name);
    pointer(h.place(),'pointerdown',.27,.61);
    assert.equal(h.post().disabled,false);
    await h.post().onclick();
    const {mark,file:sent}=h.posts.at(-1);
    near(mark.x,.27);near(mark.y,.61);assert.equal(sent,file);
  }
});

test('dropping an upload directly on the wall uses the drop coordinates immediately',async t=>{
  const h=setup(t),file=imageFile();
  fire(h.board,'drop',{...point(.76,.30),dataTransfer:{types:['Files'],files:[file]}});
  await tick();await loaded(h,file);
  assert.equal(h.place(),null);assert.equal(h.post().disabled,false);
  h.open('text');h.open('pdf');
  assert.equal(h.place(),null);
  await h.post().onclick();
  assert.equal(h.posts[0].file,file);
  near(h.posts[0].mark.x,.76);near(h.posts[0].mark.y,.30);
});

test('an upload position may be chosen before a file and replacing the file keeps that position',async t=>{
  const h=setup(t);
  h.open('pdf');pointer(h.place(),'pointerdown',.63,.32);
  assert.equal(h.place(),null);
  assert.ok(h.holder() && !h.holder().hidden);
  assert.equal(h.post().disabled,true);await h.post().onclick();assert.equal(h.posts.length,0);
  const picker=t.mock.fn();h.input().click=picker;
  fire(h.holder().querySelector('.wbe-upload-empty'),'click');
  assert.equal(picker.mock.callCount(),1);
  const first=imageFile(), second=new File([first],'second-tag.jpg',{type:first.type});
  h.input().files=[first];fire(h.input(),'change');await loaded(h,first);
  assert.equal(h.post().disabled,false);
  h.input().files=[second];fire(h.input(),'change');
  await loaded(h,second);
  await h.post().onclick();
  assert.equal(h.posts[0].file,second);
  near(h.posts[0].mark.x,.63);near(h.posts[0].mark.y,.32);
});

test('keyboard placement moves the writing origin, and a secondary click cannot confirm it',async t=>{
  const h=setup(t);h.open('text');
  const placement=h.place();
  fire(placement,'pointerdown',{...point(.82,.11),button:2,isPrimary:true,pointerId:1});
  assertWaiting(h);
  fire(placement,'keydown',{key:'ArrowLeft',shiftKey:true});
  fire(placement,'keydown',{key:'ArrowUp'});
  assertWaiting(h);
  const x=parseFloat(placement.style['--spot-x'])/100,y=parseFloat(placement.style['--spot-y'])/100;
  assert.ok(x<.5 && y<.5);
  fire(placement,'keydown',{key:'Enter'});
  const field=h.holder().querySelector('textarea');
  assert.equal(document.activeElement,field);
  field.value='Keyboard';fire(field,'input');await h.post().onclick();
  const {mark}=h.posts[0];
  near(mark.x-mark.w/2,x);near(mark.y-mark.h/2,y);
});

test('an explicit second wall drop moves the upload to that new spot',async t=>{
  const h=setup(t),first=imageFile(),replacement=new File([first],'new-tag.jpg',{type:first.type});
  h.open('pdf');
  fire(h.board,'drop',{...point(.26,.35),dataTransfer:{types:['Files'],files:[first]}});await loaded(h,first);
  fire(h.board,'drop',{...point(.67,.41),dataTransfer:{types:['Files'],files:[replacement]}});await loaded(h,replacement);
  assert.equal(h.place(),null);
  await h.post().onclick();
  assert.equal(h.posts[0].file,replacement);
  near(h.posts[0].mark.x,.67);near(h.posts[0].mark.y,.41);
});

test('setting right alignment before placement anchors the writing origin to the click',async t=>{
  const h=setup(t);h.open('text');
  const right=h.panel.querySelectorAll('.wbe-align').find(button=>button.title==='Align right');
  const color=h.panel.querySelector('.wbe-swatch');
  fire(right,'click');fire(color,'click');assertWaiting(h);
  pointer(h.place(),'pointerdown',.86,.36);
  const field=h.holder().querySelector('textarea');field.value='Right here';fire(field,'input');
  await h.post().onclick();
  const {mark}=h.posts[0];
  assert.equal(mark.content.align,'right');
  near(mark.x+mark.w/2,.86);near(mark.y-mark.h/2,.36);
});

test('a newer placement takes precedence while a file dropped on the wall is still decoding',async t=>{
  const h=setup(t),file=imageFile(),started=Promise.withResolvers(),decoded=Promise.withResolvers();
  t.mock.method(Image.prototype,'decode',()=>{started.resolve();return decoded.promise;});
  h.open('pdf');
  fire(h.board,'drop',{...point(.81,.64),dataTransfer:{types:['Files'],files:[file]}});
  await started.promise;
  pointer(h.place(),'pointerdown',.26,.35);
  assert.equal(h.post().disabled,true);
  decoded.resolve();await loaded(h,file);await h.post().onclick();
  assert.equal(h.posts[0].file,file);
  near(h.posts[0].mark.x,.26);near(h.posts[0].mark.y,.35);
});

function readBox(h) {
  const {style}=h.holder();
  return {
    x:parseFloat(style.left)*h.board.clientWidth/100,y:parseFloat(style.top)*h.board.clientHeight/100,
    w:parseFloat(style.width),h:parseFloat(style.height),
    angle:Number(style.transform.match(/rotate\(([-.\d]+)deg\)/)[1])*Math.PI/180
  };
}

function toWall(box,dx,dy) {
  return [box.x+dx*Math.cos(box.angle)-dy*Math.sin(box.angle),box.y+dx*Math.sin(box.angle)+dy*Math.cos(box.angle)];
}

function assertAnchor(before,after) {
  const first=toWall(before,-before.w/2,-before.h/2),current=toWall(after,-after.w/2,-after.h/2);
  near(current[0],first[0]);near(current[1],first[1]);
}

function dragHandle(h,mode,dx,dy) {
  const box=readBox(h),handle=h.holder().querySelector('.wbe-'+mode);
  assert.ok(handle,mode+' handle');
  const localX=mode==='height' ? 0 : box.w/2,localY=mode==='width' ? 0 : box.h/2;
  const [startX,startY]=toWall(box,localX,localY);
  const [endX,endY]=toWall(box,localX+dx,localY+dy);
  pointer(handle,'pointerdown',startX/h.board.clientWidth,startY/h.board.clientHeight);
  pointer(window,'pointermove',endX/h.board.clientWidth,endY/h.board.clientHeight);
  pointer(window,'pointerup',endX/h.board.clientWidth,endY/h.board.clientHeight);
  return readBox(h);
}

// A key pressed on a handle also reaches the frame unless its handler stops it.
function keyOnHandle(handle,key,shiftKey=false) {
  assert.ok(handle);
  const event=Object.assign(new Event('keydown',{bubbles:true,cancelable:true}),{key,shiftKey});
  handle.dispatchEvent(event);
  for(let target=handle;target;target=target.parentElement) {
    target.onkeydown?.(event);
    if(event.cancelBubble) break;
  }
}

test('rotated canvas edges and corner resize the frame independently and preserve the first stroke through undo and redo',async t=>{
  const h=setup(t);h.open('draw');
  pointer(h.place(),'pointerdown',.43,.42);pointer(window,'pointerup',.48,.46);
  const costBefore=h.costs.at(-1),initial=readBox(h);
  for(let i=0;i<5;i++) fire(h.holder(),'keydown',{key:']'});
  const rotated=readBox(h);near(rotated.angle,25*Math.PI/180);
  const wider=dragHandle(h,'width',48,23);
  near(wider.w,rotated.w+48);near(wider.h,rotated.h);assertAnchor(rotated,wider);
  const taller=dragHandle(h,'height',-15,30);
  near(taller.w,wider.w);near(taller.h,wider.h+30);assertAnchor(wider,taller);
  const corner=dragHandle(h,'bounds',32,18);
  near(corner.w,taller.w+32);near(corner.h,taller.h+18);assertAnchor(taller,corner);
  const history=title=>h.panel.querySelectorAll('.wbe-edit-action').find(button=>button.title===title);
  for(const expected of [taller,wider,rotated]) {fire(history('Undo'),'click');assert.deepEqual(readBox(h),expected);}
  for(const expected of [wider,taller,corner]) {fire(history('Redo'),'click');assert.deepEqual(readBox(h),expected);}
  assert.equal(h.post().disabled,false);await h.post().onclick();
  const {mark}=h.posts[0],{strokes,space}=mark.content;
  near(space.w,initial.w/h.board.clientWidth);near(space.h,initial.h/h.board.clientHeight);
  assert.equal(strokes.length,1);assert.equal(strokes[0].width,6);
  const expectedPoints=[[.43,.42],[.48,.46]].map(([x,y])=>[
    Math.round(((x*h.board.clientWidth-initial.x)/initial.w+.5)*1000),
    Math.round(((y*h.board.clientHeight-initial.y)/initial.h+.5)*1000)
  ]);
  assert.deepEqual(strokes[0].points,expectedPoints);
  assert.equal(mark.expectedInkCost,costBefore);
  assert.equal((await normalizeMark(mark)).cost,costBefore);
});

test('focused frame handles resize only the selected local axis and Shift gives a larger increment',async t=>{
  const h=setup(t);h.open('text');pointer(h.place(),'pointerdown',.20,.20);
  const field=h.holder().querySelector('textarea');field.value='Wall';fire(field,'input');
  const size=field.style.fontSize,start=readBox(h);
  const handle=mode=>h.holder().querySelector('.wbe-'+mode);
  keyOnHandle(handle('width'),'ArrowDown');assert.deepEqual(readBox(h),start);
  keyOnHandle(handle('height'),'ArrowRight');assert.deepEqual(readBox(h),start);
  keyOnHandle(handle('width'),'ArrowRight');
  const wide=readBox(h);assert.ok(wide.w>start.w);near(wide.h,start.h);assertAnchor(start,wide);
  keyOnHandle(handle('width'),'ArrowRight',true);
  const large=readBox(h);assert.ok(large.w-wide.w>wide.w-start.w);near(large.h,start.h);
  keyOnHandle(handle('height'),'ArrowDown');
  const tall=readBox(h);assert.ok(tall.h>large.h);near(tall.w,large.w);assertAnchor(start,tall);
  keyOnHandle(handle('bounds'),'ArrowLeft');
  const narrow=readBox(h);assert.ok(narrow.w<tall.w);near(narrow.h,tall.h);
  keyOnHandle(handle('bounds'),'ArrowUp');
  const short=readBox(h);assert.ok(short.h<narrow.h);near(short.w,narrow.w);assertAnchor(start,short);
  fire(h.holder(),'keydown',{key:'+'});
  const larger=readBox(h);assert.ok(larger.w>short.w && larger.h>short.h);assertAnchor(short,larger);
  fire(h.holder(),'keydown',{key:'-'});
  near(readBox(h).w,short.w);near(readBox(h).h,short.h);
  assert.equal(field.style.fontSize,size);
  await h.post().onclick();
  assert.equal(h.posts[0].mark.content.text,'Wall');near(h.posts[0].mark.content.size,parseFloat(size)/h.board.clientWidth);
});

test('an upload has one proportional scale handle and remains publishable after resizing',async t=>{
  const h=setup(t),file=imageFile();h.open('pdf');
  h.input().files=[file];fire(h.input(),'change');await loaded(h,file);pointer(h.place(),'pointerdown',.45,.45);
  for(const mode of ['width','height','bounds']) assert.equal(h.holder().querySelector('.wbe-'+mode),null);
  const start=readBox(h),grown=dragHandle(h,'scale',55,0);
  assert.ok(grown.w>start.w && grown.h>start.h);
  near(grown.w/grown.h,start.w/start.h);
  fire(h.holder(),'keydown',{key:'-'});
  const shrunk=readBox(h);assert.ok(shrunk.w<grown.w && shrunk.h<grown.h);near(shrunk.w/shrunk.h,start.w/start.h);
  await h.post().onclick();assert.equal(h.posts[0].file,file);
});

test('shrinking a text box keeps the visible multiline text readable at its existing type size',async t=>{
  const h=setup(t);h.open('text');pointer(h.place(),'pointerdown',.2,.25);
  const field=h.holder().querySelector('textarea');
  // Supply a native layout slightly taller than the quote's reference font.
  // Both the live textarea and its detached measurement copy use these metrics.
  const textHeight=node=>Math.ceil(node.value.split('\n').length*parseFloat(node.style.fontSize)*1.18);
  Object.defineProperties(field,{
    clientHeight:{get:()=>Math.round(parseFloat(h.holder().style.height))},
    scrollHeight:{get:()=>Math.max(field.clientHeight,textHeight(field))}
  });
  field.cloneNode=()=>{
    const probe=new Control('textarea');
    Object.defineProperties(probe,{
      clientWidth:{get:()=>Math.round(parseFloat(probe.style.width))},
      scrollWidth:{get:()=>probe.clientWidth},
      scrollHeight:{get:()=>textHeight(probe)}
    });
    return probe;
  };
  field.value='A\nB\nC';fire(field,'input');
  const initial=readBox(h),storedFont=parseFloat(field.style.fontSize);
  const shorter=dragHandle(h,'height',0,-120);
  assertAnchor(initial,shorter);
  assert.ok(shorter.h<initial.h && shorter.h>initial.h-120,'the frame can shrink until the last line fits');
  near(parseFloat(field.style.fontSize),storedFont,.25);
  assert.ok(field.scrollHeight<=field.clientHeight+1,'existing lines still fit without clipping');
  assert.equal(h.post().disabled,false);await h.post().onclick();
  const {mark}=h.posts[0],saved=await normalizeMark(mark);
  assert.equal(saved.content.text,field.value);near(saved.content.size*h.board.clientWidth,storedFont);
  assert.equal(saved.cost,mark.expectedInkCost);
});

test('an expanded drawing accepts new ink outside the original canvas and keyboard resizing keeps its original drawing space',async t=>{
  const h=setup(t);h.open('draw');pointer(h.place(),'pointerdown',.40,.42);pointer(window,'pointerup',.42,.43);
  const original=readBox(h),enlarged=dragHandle(h,'width',100,0);
  const face=h.holder().querySelector('canvas');
  const x=(original.x+original.w/2+45)/h.board.clientWidth,y=original.y/h.board.clientHeight;
  pointer(face,'pointerdown',x,y);pointer(window,'pointerup',x+.01,y+.01);
  fire(h.holder(),'keydown',{key:'+'});
  const bigger=readBox(h);
  assertAnchor(enlarged,bigger);assert.ok(bigger.w>enlarged.w && bigger.h>enlarged.h);
  fire(h.holder(),'keydown',{key:'-'});
  near(readBox(h).w,enlarged.w);near(readBox(h).h,enlarged.h);
  await h.post().onclick();
  const {mark}=h.posts[0],{space,strokes}=mark.content;
  near(space.w,original.w/h.board.clientWidth);near(space.h,original.h/h.board.clientHeight);
  assert.equal(strokes.length,2);assert.equal(strokes[0].width,strokes[1].width);
  assert.ok(strokes[1].points.every(([px])=>px>1000));
  const saved=await normalizeMark(mark);
  assert.deepEqual(saved.content,mark.content);assert.equal(saved.cost,mark.expectedInkCost);
});

test('frame dimensions and border movement preserve independent axes and never scale the text',async t=>{
  const h=setup(t);
  h.open('text');pointer(h.place(),'pointerdown',.24,.2);
  const holder=h.holder(),field=holder.querySelector('textarea'),dimensions=h.panel.querySelector('.wbe-dimensions').querySelectorAll('input');
  assert.equal(field.readOnly,false);
  field.value='Mark';fire(field,'input');
  const cost=h.costs.at(-1),before=readBox(h);
  dimensions[0].value='490';fire(dimensions[0],'change');
  const wider=readBox(h);near(wider.w,490);near(wider.h,before.h);assertAnchor(before,wider);
  dimensions[1].value='118';fire(dimensions[1],'keydown',{key:'Enter'});
  const shorter=readBox(h);near(shorter.h,118);near(shorter.w,490);assertAnchor(before,shorter);
  assert.equal(h.costs.at(-1),cost);
  const edge=holder.querySelector('.wbe-frame-top');
  pointer(edge,'pointerdown',.49,.2);pointer(window,'pointerup',.59,.25);
  const moved=readBox(h);near(moved.x,shorter.x+100);near(moved.y,shorter.y+31.25);
  assert.equal(holder.dataset.selection,'selected');assert.equal(field.readOnly,true);
  pointer(h.board,'pointerdown',.93,.93);
  assert.equal(holder.dataset.selection,'idle');
  pointer(field,'pointerdown',.43,.26);assert.equal(field.readOnly,true);assert.equal(holder.dataset.selection,'selected');
  pointer(field,'pointerdown',.43,.26);assert.equal(field.readOnly,false);
  fire(field,'keydown',{key:'Escape'});assert.equal(field.readOnly,true);
  fire(holder,'keydown',{key:'Enter'});assert.equal(field.readOnly,false);
  await h.post().onclick();assert.equal(h.posts[0].mark.content.text,'Mark');
});

test('a payable draft survives losing wallet balance and Fit scales it to 30 Ink without changing its text',async t=>{
  const h=setup(t);h.open('text');pointer(h.place(),'pointerdown',.16,.19);
  const field=h.holder().querySelector('textarea');
  field.value='HUSKY WALL '.repeat(15);fire(field,'input');
  const original=h.costs.at(-1);assert.ok(original>30);
  const before=readBox(h);
  h.setInk(30);
  assert.equal(h.post().disabled,true);
  const fit=h.panel.querySelector('.wbe-fit-budget');
  assert.equal(fit.hidden,false);assert.equal(fit.textContent,'Fit to 30 Ink');
  fire(fit,'click');
  assert.equal(fit.hidden,true);assert.equal(h.post().disabled,false);
  const after=readBox(h);near(after.w/before.w,after.h/before.h);assert.ok(after.w<before.w);
  assert.ok(h.costs.at(-1)<=30 && h.costs.at(-1)>=29);
  await h.post().onclick();assert.equal(h.posts[0].mark.content.text,field.value);
  assert.equal((await normalizeMark(h.posts[0].mark)).cost,h.posts[0].mark.expectedInkCost);
});

test('a long brush stroke keeps its last payable point, a fresh stroke can trace at the cap, and undo still releases ink',async t=>{
  const h=setup(t);h.setInk(1);h.open('draw');
  pointer(h.place(),'pointerdown',.27,.4);pointer(window,'pointermove',.46,.4);pointer(window,'pointerup',.46,.4);
  assert.equal(h.costs.at(-1),1);
  assert.equal(h.post().disabled,false);
  assert.ok(h.holder().classList.contains('wbe-ink-limit'));
  assert.match(h.panel.querySelector('.wbe-hint').textContent,/Scale down/);
  const canvas=h.holder().querySelector('canvas');
  pointer(canvas,'pointerdown',.27,.4);pointer(window,'pointerup',.27,.4);
  assert.equal(h.costs.at(-1),1);
  const undo=h.panel.querySelectorAll('.wbe-edit-action').find(b=>b.title==='Undo');
  fire(undo,'click');fire(undo,'click');
  assert.equal(h.costs.at(-1),0);
  const redo=h.panel.querySelectorAll('.wbe-edit-action').find(b=>b.title==='Redo');fire(redo,'click');
  assert.equal(h.costs.at(-1),1);
  await h.post().onclick();
  const mark=h.posts[0].mark;
  assert.equal(mark.content.strokes.length,1);
  const points=mark.content.strokes[0].points;
  assert.ok(points.length>1);assert.ok(points.at(-1)[0]>points[0][0]);
  const last=mark.x-mark.w/2+points.at(-1)[0]*mark.content.space.w/1000;
  assert.ok(last<.46 && last>.27);
  assert.equal((await normalizeMark(mark)).cost,1);
});

test('Shift-dragging the drawing corner scales the paint with the frame and supports keyboard undo/redo',async t=>{
  const h=setup(t);h.open('draw');
  pointer(h.place(),'pointerdown',.5,.43);pointer(window,'pointerup',.61,.49);
  const initial=readBox(h),handle=h.holder().querySelector('.wbe-bounds');
  const send=(target,type,x,y)=>fire(target,type,{...point(x,y),button:0,pointerId:9,isPrimary:true,shiftKey:true});
  const cx=initial.x/h.board.clientWidth,cy=initial.y/h.board.clientHeight;
  send(handle,'pointerdown',cx+.2,cy+.22);send(window,'pointerup',cx+.1,cy+.11);
  const small=readBox(h);near(small.w,initial.w/2);near(small.h,initial.h/2);
  fire(h.holder(),'keydown',{key:'z',metaKey:true});assert.deepEqual(readBox(h),initial);
  fire(h.holder(),'keydown',{key:'Z',metaKey:true,shiftKey:true});assert.deepEqual(readBox(h),small);
  await h.post().onclick();
  const {mark}=h.posts[0];near(mark.content.space.w,mark.w);near(mark.content.space.h,mark.h);
  assert.deepEqual(mark.content.strokes[0].points[0],[500,500]);
});

test('reframing a miniature canvas stays inside the saved stroke coordinate range',async t=>{
  const h=setup(t);h.open('draw');
  pointer(h.place(),'pointerdown',.5,.43);pointer(window,'pointerup',.59,.48);
  const decrease=h.panel.querySelectorAll('button').find(b=>b.title==='Decrease drawing scale');
  for(let i=0;i<35;i++) fire(decrease,'click');
  const tiny=readBox(h);
  assert.ok(tiny.w<5);
  const width=h.panel.querySelector('.wbe-dimensions').querySelector('input');
  width.value='800';fire(width,'change');
  assert.ok(readBox(h).w<=tiny.w*25+.01);
});

test('renaming a published author preserves the draft and mark DOM; keyboard and pointer open the current byline',t=>{
  const opened=[],h=setup(t,{onOpenPost:post=>opened.push(post)});
  const post={kind:'pdf',id:'a',authorId:'alice',authorName:'Jo',x:.5,y:.5,w:.4,h:.4,rotation:0,boardAspect:1.6,content:{name:'Notes.pdf'}};
  const other={...post,id:'b',x:.05,y:.05,authorId:'bob'};
  h.editor.setPosts([post,other]);
  const [mark,second]=h.board.querySelectorAll('.wbe-post');
  h.open('text');pointer(h.place(),'pointerdown',.3,.3);
  const field=h.holder().querySelector('textarea');field.value='Keep this draft';fire(field,'input');
  h.editor.setPosts([{...post,authorName:'Rowan'},other]);
  assert.equal(h.board.querySelectorAll('.wbe-post')[0],mark);
  assert.equal(mark.title,'By Rowan');
  assert.match(mark.attributes.get('aria-label'),/by Rowan$/);
  assert.equal(second.title,'By Jo');
  assert.equal(h.holder().querySelector('textarea'),field);
  assert.equal(document.activeElement,field);assert.equal(field.value,'Keep this draft');
  h.editor.close();
  fire(mark,'keydown',{key:'Enter'});
  fire(mark,'click',{detail:0});
  fire(h.board,'click',{detail:1,...point(.5,.5)});
  assert.deepEqual(opened.map(item=>[item.authorId,item.authorName]),Array(3).fill(['alice','Rowan']));
});
