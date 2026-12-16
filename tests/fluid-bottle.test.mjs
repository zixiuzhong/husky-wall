import test from 'node:test';
import assert from 'node:assert/strict';
import {bottleDefaults,workingFill,normalizeBottleSettings,bottleSections,innerSections,glassFoot,cavitySlices,fluidLevel,stepBottleMotion,rotateBottle,dragPitch,mouthFacing,cameraPitch,cameraUp} from '../public/labs/bottle-model.js';
import {createTeamInkVessel,inkState} from '../public/ink-vessel.js';
import {updateTeamBottleRecipe} from '../public/labs/team-bottle.js';
import {mountLiveBottle} from '../public/labs/bottle-host.js';

test('bottle tuning supports hollow profiles and clamps public settings',()=>{
  assert.deepEqual(normalizeBottleSettings(null),bottleDefaults);
  assert.deepEqual(normalizeBottleSettings({tilt:-1000,shape:'cap',glass:2,pigment:'#102A3F',viscosity:NaN,bubbles:-10}),
    {...bottleDefaults,tilt:-32,glass:1,pigment:'#102a3f',bubbles:0});
  for(const shape of ['flask','bulb','well']){
    const outer=bottleSections(shape),inner=innerSections(shape,1);
    for(let i=1;i<outer.length;i++){
      assert.ok(inner[i][0]>inner[i-1][0]);
      assert.ok(outer[i][1]>inner[i][1]);
    }
    assert.equal(outer.at(-1)[0],inner.at(-1)[0]);
    assert.ok(inner.at(-1)[1]>.06,'open throat');
  }
});

test('volume thresholds preserve usable and reserved ink across tilt and slosh',()=>{
  for(const shape of ['flask','bulb','well']){
    const samples=cavitySlices(innerSections(shape,.6));
    const roll=.65,nod=-.23,sx=.2,sz=-.13;
    const levels=[0,.12,.48,.75,1].map(f=>fluidLevel(samples,f,roll,nod,sx,sz));
    assert.ok(levels.every((v,i)=>!i||v>levels[i-1]));
    // Independent equal-area polar samples check the analytical disk integration.
    let volume=0,below=0;
    for(const [y,r,weight] of samples){
      for(let k=0;k<96;k++){
        const angle=k*2.3999632297, radius=Math.sqrt((k+.5)/96)*r;
        const world=rotateBottle(radius*Math.cos(angle),y,radius*Math.sin(angle),roll,nod);
        volume+=weight;if(world[1]-sx*world[0]-sz*world[2]<=levels[2])below+=weight;
      }
    }
    assert.ok(Math.abs(below/volume-.48*workingFill)<.008);
  }
});

test('dragging excites the free surface and the released bottle eventually sleeps',()=>{
  const m={roll:0,nod:0,vr:0,vn:0,sx:0,sz:0,vx:0,vz:0};
  for(let i=0;i<18;i++)stepBottleMotion(m,{roll:.55,nod:-.3},1/60,.4);
  assert.ok(m.roll>.35 && Math.abs(m.sx)>.008);
  for(let i=0;i<600;i++)stepBottleMotion(m,{roll:0,nod:0},1/60,.4);
  assert.ok(Object.values(m).every(value=>Number.isFinite(value)&&Math.abs(value)<.001));
});

test('dragging up points all three mouths away and dragging down exposes the opening',()=>{
  for(const roll of [-.8,0,.8]){
    for(const dy of [-150,-40,0,40,150]){
      const nod=dragPitch(dy),[,y,z]=rotateBottle(0,1,0,roll,nod);
      assert.ok(Math.abs(mouthFacing(roll,nod)-(y*cameraPitch+z*cameraUp))<1e-10);
    }
    assert.ok(mouthFacing(roll,dragPitch(-150))<0);
    assert.ok(mouthFacing(roll,dragPitch(150))>mouthFacing(roll,0));
  }
});

test('the Ball preset retains the saved bulb key and has a spherical body below the lip',()=>{
  const recipe=normalizeBottleSettings({shape:'bulb',glass:.82,tilt:27,pigment:'#123ABC'});
  assert.equal(recipe.shape,'bulb');assert.equal(recipe.glass,.82);assert.equal(recipe.pigment,'#123abc');
  const sections=bottleSections(recipe.shape);
  assert.equal(sections.length,15); // Same number of rings in both rendering paths.
  for(const [y,r] of sections.slice(0,10))assert.ok(Math.abs(Math.hypot(r,y+.21)-.68)<1e-10);
});

test('each glass foot has a recessed underside and a separate cavity above the supporting heel',()=>{
  for(const shape of ['flask','well','bulb']){
    const outer=bottleSections(shape);
    for(const thickness of [0,.55,1]){
      const inner=innerSections(shape,thickness);
      const {contact,recess,heel,floor}=glassFoot(outer,inner);
      assert.ok(contact[1]>recess[1] && recess[1]>0);
      assert.ok(contact[0]<recess[0] && recess[0]<inner[0][0]);
      assert.ok(contact[1]<heel[1] && heel[0]<floor[0]);
      assert.ok(inner[0][0]-contact[0]>.09);
      assert.ok(inner.every((r,i)=>!i || r[0]>inner[i-1][0]));
    }
    assert.ok(innerSections(shape,1)[0][0]>innerSections(shape,0)[0][0]);
  }
});

test('five resting team canvases reuse three physical poses as the shared pool changes',async t => {
  class Path {
    points=[];
    moveTo(x,y){this.points.push([x,y]);}
    lineTo(x,y){this.points.push([x,y]);}
    closePath(){} addPath(){}
  }
  const originalPath = globalThis.Path2D;
  globalThis.Path2D = Path;
  t.after(() => {
    if (originalPath) globalThis.Path2D = originalPath;
    else delete globalThis.Path2D;
  });
  const fetch = t.mock.method(globalThis,'fetch',async () => new Response(JSON.stringify({settings:{bottle:null}})));
  const hosts = [], sources = [], fills = [];
  let frames = 0;
  const doc = {defaultView:{Path2D:Path},querySelectorAll:()=>hosts,
    createElementNS(namespace,tag) {
      assert.equal(namespace,'http://www.w3.org/2000/svg');assert.equal(tag,'svg');
      const parts = ['team-remaining','team-capacity','team-divider','team-draft'].map(part => ({dataset:{part},setAttribute(key,value){this[key]=value;}}));
      return {setAttribute(){},parts,querySelectorAll(){return parts;}};
    },
    createElement(tag) {
      assert.equal(tag,'canvas');
      const context = {setTransform(){},clearRect(){frames++;},createLinearGradient(){return {addColorStop(){}};},
        save(){},restore(){},clip(){},fillRect(){},stroke(path){this.lastStroke=path;},fill(){fills.push(this.fillStyle);},
        drawImage(source){sources.push(source);}};
      return {setAttribute(){},getContext(kind){assert.equal(kind,'2d');return context;}};
    }
  };
  const paints = [];
  for (let i=0;i<5;i++) {
    const host = {dataset:{},ownerDocument:doc,replaceChildren(canvas){this.canvas=canvas;},append(reading){this.reading=reading;}};
    hosts.push(host);paints.push(createTeamInkVessel(host,i));
  }
  const draw = (remaining,cost=0) => {
    const state=inkState({remaining,capacity:280},cost);
    paints.forEach(paint=>paint(state));
  };
  draw(160);draw(160);
  assert.equal(frames,3);assert.equal(sources.length,5);assert.equal(new Set(sources).size,3);
  assert.equal(hosts.filter(h=>h.reading).length,1);
  const [upper,lower] = hosts[0].reading.parts;
  assert.equal(upper.textContent,'160');assert.equal(lower.textContent,'280');
  assert.ok(upper.x>104 && upper.x<184 && upper.y>166 && lower.y<280);
  assert.ok(upper['font-size']>29 && upper['font-size']===lower['font-size']);
  // The same fraction can represent a different balance without redrawing glass.
  paints[0](inkState({remaining:80,capacity:140}));
  assert.equal(upper.textContent,'80');assert.equal(lower.textContent,'140');assert.equal(frames,3);
  assert.equal(new Set(hosts.map(h=>h.canvas)).size,5);
  assert.equal(sources[0],sources[3]);assert.equal(sources[1],sources[4]);
  const rimX = source => {
    const points = source.getContext('2d').lastStroke.points;
    return points.reduce((sum,[x])=>sum+x,0)/points.length;
  };
  assert.ok(rimX(sources[0])<-.2 && rimX(sources[1])>.2 && Math.abs(rimX(sources[2]))<.09);
  assert.ok(fills.includes(bottleDefaults.pigment));
  assert.equal(fetch.mock.callCount(),1);
  fills.length=0;draw(160,65);
  assert.equal(frames,6);assert.equal(sources.length,10);
  assert.equal(upper.textContent,'95');
  assert.ok(fills.includes('#89908c') && fills.includes(bottleDefaults.pigment));
  fills.length=0;draw(0);
  assert.equal(frames,9);assert.ok(!fills.includes('#89908c') && !fills.includes(bottleDefaults.pigment));
  draw(280);assert.equal(frames,12);assert.ok(fills.includes(bottleDefaults.pigment));
  hosts.pop(); // The dialog/dock removed this drawing before the next published recipe.
  const copies=sources.length;
  updateTeamBottleRecipe(doc,{shape:'bulb',pigment:'#76324d'});
  assert.equal(frames,15);assert.equal(sources.length,copies+4);assert.ok(fills.includes('#76324d'));
});

test('the active owner glass rotates, distinguishes a drag from a tap, resizes and hands off one graphics context',() => {
  const win=new EventTarget(), doc=new EventTarget(), frames=new Map(), uniforms=new Map();
  let nextFrame=0, stamp=0, modal=null, liveContexts=0, peakContexts=0, captures=0;
  let allowGraphics=true;
  const preference=Object.assign(new EventTarget(),{matches:true});
  Object.assign(win,{AbortController,devicePixelRatio:2,matchMedia:()=>preference,
    requestAnimationFrame(fn){frames.set(++nextFrame,fn);return nextFrame;},cancelAnimationFrame(id){frames.delete(id);}});
  function draw() {
    for (const [id,fn] of [...frames]) {frames.delete(id);fn(stamp+=16);}
  }
  function context() {
    liveContexts++;peakContexts=Math.max(peakContexts,liveContexts);
    let lost=false;
    // Track WebGL resource ownership and the uniforms passed to the real draw path.
    const api={getProgramParameter:()=>true,getShaderParameter:()=>true,isContextLost:()=>lost,
      getUniformLocation:(_program,name)=>name,uniform1f:(key,value)=>uniforms.set(key,value),
      uniform2f:(key,a,b)=>uniforms.set(key,[a,b]),
      getExtension:()=>({loseContext(){if(!lost)liveContexts--;lost=true;}})};
    return new Proxy(api,{get:(obj,key)=>obj[key] ?? (()=>({}))});
  }
  Object.assign(doc,{defaultView:win,documentElement:{dataset:{}},querySelectorAll:selector=>selector==='dialog[open]'&&modal ? [modal] : [],
    createElement(tag) {
      assert.equal(tag,'canvas');
      return Object.assign(new EventTarget(),{setAttribute(){},getContext:kind=>kind==='webgl'&&allowGraphics ? context() : null});
    },
    createElementNS(_ns,tag) {
      assert.equal(tag,'svg');
      const partNames=['team-remaining','team-capacity','team-divider','team-draft'];
      const parts=partNames.map(part=>({dataset:{part},setAttribute(key,value){this[key]=value;}}));
      return {setAttribute(key,value){this[key]=value;},querySelectorAll:()=>parts,parts};
    }});
  function makeHost(dialog=null) {
    const host=Object.assign(new EventTarget(),{dataset:{vessel:'resting'},ownerDocument:doc,
      isConnected:true,clientWidth:120,clientHeight:144,classList:{toggle(){}},childNodes:['resting art'],
      closest:selector=>selector==='dialog'?dialog:null,replaceChildren(...nodes){this.childNodes=nodes;},
      setPointerCapture(){captures++;},hasPointerCapture:()=>captures>0,releasePointerCapture(){captures--;}});
    return [host,mountLiveBottle(host,state=>{host.balance=state.left;})];
  }
  function send(target,name,fields={}) {
    const event=Object.assign(new Event(name,{cancelable:true}),{pointerId:1,pointerType:'mouse',detail:1,
      clientX:12,clientY:20,isPrimary:true,button:0,...fields});target.dispatchEvent(event);return event;
  }
  const state=inkState({remaining:160,capacity:280});
  const [solo,paintSolo]=makeHost();paintSolo(state);
  assert.equal(solo.dataset.renderer,'webgl');draw();
  assert.equal(solo.childNodes[1].parts[0].textContent,'160');
  const restRoll=uniforms.get('roll');
  send(solo,'pointerdown');send(win,'pointermove',{clientX:53,clientY:54});draw();
  assert.notEqual(uniforms.get('roll'),restRoll);assert.notEqual(uniforms.get('nod'),0);
  send(win,'pointerup',{clientX:53,clientY:54});assert.equal(captures,0);
  assert.equal(send(solo,'click').defaultPrevented,true);
  send(solo,'pointerdown');send(win,'pointerup');assert.equal(send(solo,'click').defaultPrevented,false);
  assert.equal(send(solo,'click',{pointerType:'',detail:0}).defaultPrevented,false);
  solo.clientWidth=170;win.dispatchEvent(new Event('resize'));draw();
  assert.deepEqual(uniforms.get('viewport'),[340,288]);
  paintSolo.setActive(false);assert.equal(liveContexts,0);assert.deepEqual(solo.childNodes,['resting art']);
  const [dock,paintDock]=makeHost();paintDock(state);draw();assert.equal(dock.dataset.renderer,'webgl');
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));assert.equal(liveContexts,0);
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));draw();assert.equal(dock.dataset.renderer,'webgl');
  modal={};doc.dispatchEvent(new Event('toggle'));assert.equal(liveContexts,0);
  const [sheet,paintSheet]=makeHost(modal);paintSheet(inkState({remaining:160,capacity:280},20));draw();
  assert.equal(sheet.dataset.renderer,'webgl');assert.equal(sheet.childNodes[1].parts[0].textContent,'140');
  assert.ok(sheet.childNodes[1].parts[3].textContent.includes('20'));
  assert.equal(dock.dataset.vessel,'resting');
  paintSheet.dispose();sheet.isConnected=false;modal=null;doc.dispatchEvent(new Event('toggle'));draw();
  assert.equal(dock.dataset.renderer,'webgl');assert.equal(peakContexts,1);
  const loss=new Event('webglcontextlost',{cancelable:true});dock.childNodes[0].dispatchEvent(loss);
  assert.equal(loss.defaultPrevented,true);assert.equal(liveContexts,0);assert.equal(dock.balance,160);
  allowGraphics=false;paintDock.dispose();paintSolo.setActive(true);paintSolo(state);
  assert.deepEqual(solo.childNodes,['resting art']);paintSolo.dispose();assert.equal(frames.size,0);
});
