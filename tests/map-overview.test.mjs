import test from 'node:test';
import assert from 'node:assert/strict';
import {wallOverview} from '../public/map.js';
import {resizeCanvasBounds} from '../public/editor.js';

test('a desktop wall centers at its original scale and reveals both side margins',()=>{
  const window={left:0,top:0,width:1440,height:900};
  const wall={left:0,top:0,width:1120,height:900};
  const pdf={left:-100,right:1120+120,top:15,bottom:600};
  const frame=wallOverview(window,wall,[pdf]);
  assert.equal(frame.scale,1);assert.equal(frame.x,160);assert.equal(frame.y,0);
  assert.ok(pdf.left+frame.x>0 && pdf.right+frame.x<window.width);
});

test('mobile and inset editions fit the full rotated mark without changing aspect or original coordinates',()=>{
  for(const [vp,w] of [
    [{left:0,top:0,width:390,height:844},{left:0,top:0,width:390,height:662}],
    [{left:0,top:60,width:918,height:650},{left:15,top:197,width:640,height:420}],
  ]){
    const mark={left:-.25*w.width,right:w.width+110,top:-8,bottom:w.height+49};
    const frame=wallOverview(vp,w,[mark]);
    const cx=w.left+w.width/2+frame.x,cy=w.top+w.height/2+frame.y;
    assert.equal(cx,vp.left+vp.width/2);assert.equal(cy,vp.top+vp.height/2);
    const projectX=x=>cx+(x-w.width/2)*frame.scale;
    const projectY=y=>cy+(y-w.height/2)*frame.scale;
    assert.ok(projectX(mark.left)>vp.left && projectX(mark.right)<vp.left+vp.width);
    assert.ok(projectY(mark.top)>vp.top && projectY(mark.bottom)<vp.top+vp.height);
    assert.ok(projectX(-frame.bleedX)<=vp.left && projectX(w.width+frame.bleedX)>=vp.left+vp.width);
    assert.ok(projectY(-frame.bleedY)<=vp.top && projectY(w.height+frame.bleedY)>=vp.top+vp.height);
  }
});

test('resizing at a side can cross the crop while the center remains reachable and the far corner stays pinned',()=>{
  const start={x:.88,y:.4,w:.18,h:.2,boardAspect:1,rotation:0};
  const resized=resizeCanvasBounds(start,.55,.2,500,500);
  assert.ok(resized.x<=1 && resized.x+resized.w/2>1.12);
  assert.ok(Math.abs((resized.x-resized.w/2)-(start.x-start.w/2))<1e-9);
});
