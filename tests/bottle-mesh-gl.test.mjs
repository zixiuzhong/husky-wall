import test from 'node:test';
import assert from 'node:assert/strict';
import {createMeshRenderer} from '../public/labs/bottle-mesh-gl.js';
import {getGlassMesh} from '../public/labs/bottle-glass-mesh.js';
import {bottleDefaults} from '../public/labs/bottle-model.js';

test('sculptures reuse their mesh and optical depth until the view or vessel changes',()=>{
  const calls={drawElements:[],bufferData:[],deleteBuffer:[],uniform2f:[],deleteTexture:[],deleteProgram:[]};
  let handles=0;
  const gl=new Proxy({},{
    get(_,key){
      if(key==='getAttribLocation')return (_,name)=>name==='a_position'?0:1;
      if(key==='getUniformLocation')return (_,name)=>name;
      if(key==='checkFramebufferStatus')return ()=>gl.FRAMEBUFFER_COMPLETE;
      if(key.startsWith('create'))return ()=>++handles;
      if(key in calls)return (...args)=>calls[key].push(args);
      if(key===key.toUpperCase())return key;
      return ()=>{};
    }
  });
  const renderer=createMeshRenderer(gl,{width:0,height:0},()=>++handles);
  const frame={w:180,h:220,scale:100,roll:.15,nod:0,sx:0,sz:0,liquid:.2,total:-2,wave:0,over:false,time:0,
    settings:{...bottleDefaults,shape:'octopus'},bubbles:new Float32Array(30)};
  renderer.draw(frame);
  const faceCount=getGlassMesh('octopus').indices.length;
  assert.equal(calls.drawElements.length,4);
  assert.deepEqual(calls.drawElements.slice(-2).map(call=>call[1]),[faceCount,faceCount]);
  assert.equal(calls.bufferData.length,5);

  // Sloshing, spending and reserving Ink only need the visible surface pass.
  frame.liquid=.08;frame.total=.16;frame.time=1;frame.wave=.05;
  renderer.draw(frame);
  assert.equal(calls.drawElements.length,5);
  assert.equal(calls.bufferData.length,5);
  assert.deepEqual(calls.uniform2f.findLast(call=>call[0]==='levels'),['levels',.08,.16]);

  frame.nod=.3;
  renderer.draw(frame);
  assert.equal(calls.drawElements.length,9);
  assert.equal(calls.bufferData.length,5);

  frame.settings={...frame.settings,shape:'writing'};
  renderer.draw(frame);
  assert.equal(calls.drawElements.at(-1)[1],getGlassMesh('writing').indices.length);
  assert.equal(calls.bufferData.length,10);
  frame.settings={...frame.settings,shape:'octopus'};
  renderer.draw(frame);
  assert.equal(calls.bufferData.length,12); // Only the two reservoir buffers change.
  renderer.dispose();
  assert.equal(calls.deleteBuffer.length,calls.bufferData.length);
  assert.equal(calls.deleteTexture.length,2);
  assert.equal(calls.deleteProgram.length,2);
});
