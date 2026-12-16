import test from 'node:test';
import assert from 'node:assert/strict';
import {bottleDefaults,bottleSkin,bottlePoint,bottleProjectionScale,bottleSections,cavitySlices,fluidLevel,innerSections,projectBottle,sculptedShapes,settingsForSkin} from '../public/labs/bottle-model.js';
import {projectSculpture,sculptureImage} from '../public/labs/bottle-sculpture.js';
import {getGlassMesh} from '../public/labs/bottle-glass-mesh.js';
import {createBottlePreview,createInkVessel,createTeamInkVessel,inkState} from '../public/ink-vessel.js';

test('each collectible retains its own hollow tank and a steady projected volume during a drag',()=>{
  const published={...bottleDefaults,shape:'bulb',pigment:'#334455',tilt:24};
  assert.deepEqual(settingsForSkin(published,null),published);
  assert.equal(bottleSkin('unknown'),null);
  for (const id of ['flask','well','bulb',...sculptedShapes]) {
    const settings=settingsForSkin(published,id);
    assert.equal(settings.shape,id);
    assert.equal(settings.pigment,published.pigment);
    const seals=bottleSections(id),inside=innerSections(id,settings.glass);
    assert.equal(seals.length,15);
    assert.ok(seals.every(([y,r],i)=>inside[i][1]<r && (!i || inside[i][0]>inside[i-1][0]) && Number.isFinite(y)));
    const slices=cavitySlices(inside,id);
    const heights=[0,.1,.5,.9,1].map(v=>fluidLevel(slices,v,.57,-.31,.14,-.08));
    assert.ok(heights.every((v,i)=>Number.isFinite(v) && (!i || heights[i-1]<v)));
  }
  for (const id of ['archive','writing']) {
    const [x]=bottlePoint(id,-.18,.50,0),[,,z]=bottlePoint(id,-.18,.50,Math.PI/2);
    assert.ok(z<x*.75,'pages and keys have a shallower liquid reservoir');
  }
});

test('each blown vessel is one connected watertight surface, including its open mouth and inner wall',()=>{
  for(const shape of sculptedShapes){
    const mesh=getGlassMesh(shape);
    assert.equal(mesh,getGlassMesh(shape));
    const {positions,normals,indices}=mesh,count=positions.length/3;
    assert.ok(count>1000 && normals.length===positions.length);
    const parents=Array.from({length:count},(_,i)=>i);
    function root(id){
      while(parents[id]!==id){parents[id]=parents[parents[id]];id=parents[id];}
      return id;
    }
    const edges=new Map();
    for(let i=0;i<indices.length;i+=3){
      const tri=Array.from(indices.subarray(i,i+3));
      for(let j=0;j<3;j++){
        const a=tri[j],b=tri[(j+1)%3];
        assert.ok(a<count && a!==b);
        parents[root(a)]=root(b);
        const key=Math.min(a,b)*count+Math.max(a,b);
        edges.set(key,(edges.get(key)||0)+1);
      }
    }
    assert.equal(new Set(parents.map((_,i)=>root(i))).size,1,shape+' has a detached decoration');
    assert.ok([...edges.values()].every(n=>n===2),shape+' has a gap or duplicate surface');
    for(let i=0;i<normals.length;i+=3)assert.ok(Math.abs(Math.hypot(normals[i],normals[i+1],normals[i+2])-1)<.03);
    for(const [roll,nod] of [[0,0],[.67,-.54],[-.57,.53]]){
      const scale=bottleProjectionScale(shape,roll,nod,167,151,1.22);
      for(let i=0;i<positions.length;i+=3){
        const [x,y]=projectBottle(positions[i],positions[i+1],positions[i+2],roll,nod);
        assert.ok(Math.abs(x*scale)<=83.5 && Math.abs(y*scale)<=75.5,shape+' feature clipped');
      }
    }
  }
});

test('the octopus mantle stays rounded with eight short lobes projecting beyond its belly',()=>{
  const {positions}=getGlassMesh('octopus');
  const reach=Array(8).fill(0),profile=bottleSections('octopus');
  for(const [y,r] of profile.slice(0,10))assert.ok(Math.abs(((y-.041)/.591)**2+(r/.608)**2-1)<1e-8);
  for(let i=0;i<positions.length;i+=3){
    if(positions[i+1]>-.42)continue;
    const x=positions[i],z=positions[i+2];
    const sector=Math.floor(((Math.atan2(z,x)/(2*Math.PI)+1)%1)*8);
    reach[sector]=Math.max(reach[sector],Math.hypot(x,z));
  }
  assert.ok(reach.every(radius=>radius>.72 && radius<.85));
});

test('software stills preserve transparency and reflections on both sides of the ink',()=>{
  for(const shape of sculptedShapes){
    const {near,far}=projectSculpture(shape,.17,.12);
    for(const layer of [near,far]){
      const pixels=layer.pixels.filter(Boolean);
      assert.ok(pixels.length>1000 && pixels.length<layer.width*layer.height);
      assert.ok(new Set(pixels).size>18,'flat shading');
      const vector=sculptureImage(layer);
      const tones=[...vector.matchAll(/stroke="rgb\(([0-9]+),[0-9]+,[0-9]+\)" stroke-opacity="([.0-9]+)"/g)];
      assert.ok(tones.length>18);
      assert.ok(tones.every(t=>Number(t[2])>0 && Number(t[2])<.85));
      const reflectedLightThreshold=layer===near?.4:.15;
      assert.ok(tones.some(t=>Number(t[1])>180 && Number(t[2])>reflectedLightThreshold));
      assert.ok(tones.some(t=>Number(t[2])<.08),'missing clear glass');
    }
  }
});

function withoutCanvas(id='') {
  return {id,dataset:{},classList:{toggle(){}},ownerDocument:{documentElement:{dataset:{}}},
    querySelectorAll(){
      this.parts=Object.fromEntries([...this.innerHTML.matchAll(/data-part="([^"]+)"/g)].map(([,part])=>
        [part,{dataset:{part},setAttribute(key,value){this[key]=value;}}]));
      return Object.values(this.parts);
    }};
}

test('preview, solo and team owner share the selected sculpture, draft band and readout without a canvas',()=>{
  const balance=inkState({remaining:47,capacity:80},7);
  const preview=withoutCanvas(),solo=withoutCanvas('tank-drawing'),team=withoutCanvas();
  const paints=[createBottlePreview(preview,'flask'),createInkVessel(solo,'round'),createTeamInkVessel(team,0)];
  for(const id of sculptedShapes) {
    for(const paint of paints){paint.setSkin(id);paint(balance);}
    for(const host of [preview,solo,team]) {
      assert.equal(host.dataset.bottleSkin,id);
      assert.equal(host.dataset.vessel,'sculpture');
      assert.equal(host.parts['team-remaining'].textContent,'40');
      assert.equal(host.parts['team-capacity'].textContent,'80');
      assert.ok(host.parts.reserve.d.length>30 && host.parts.liquid.d.length>30);
      assert.notEqual(host.parts.reserve.d,host.parts.liquid.d);
      assert.equal(host.innerHTML,preview.innerHTML);
    }
  }
  const miniature=withoutCanvas();
  const small=createBottlePreview(miniature,'octopus',{interactive:false});
  small(balance);
  assert.doesNotMatch(miniature.innerHTML,/team-glass-reading/);
  for(const paint of paints) paint.setSkin(null);
  assert.equal(solo.dataset.vessel,'round');
  assert.equal(team.dataset.vessel,'conical');
  for(const paint of [...paints,small]) paint.dispose();
});
