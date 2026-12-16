import test from 'node:test';
import assert from 'node:assert/strict';
import {artworkFrame,draftGripPositions,drawingUnits,inkForPost,limitTextChange,resizeCanvasBounds,strokePoint} from '../public/editor.js';
import {normalizeMark} from '../lib/wall/marks.js';

test('44px grips clear the face in the middle and stay reachable on rotated drafts at the wall corners',()=>{
  const width=390,height=580,diameter=44;
  for(const kind of ['draw','text','pdf']) {
    const post={kind,x:.5,y:.43,w:.4,h:.24,rotation:0,boardAspect:width/height};
    const handles=draftGripPositions(post,width,height,diameter);
    assert.equal(handles.length,kind==='pdf' ? 3 : 5);
    const [move,rotate,widthGrip,heightGrip]=handles;
    assert.ok(move[1]+diameter/2<=0 && rotate[1]+diameter/2<=0);
    if(kind!=='pdf') {
      nearly(widthGrip[0]-diameter/2,post.w*width);nearly(widthGrip[1],post.h*height/2);
      nearly(heightGrip[0],post.w*width/2);nearly(heightGrip[1]-diameter/2,post.h*height);
    }
    for (const rotation of [0,31,90,135,-170]) {
      for(const [x,y] of [[.025,.025],[.975,.025],[.975,.975],[.025,.975]]) {
        const nearEdge={...post,w:.04,h:.04,x,y,rotation};
        const points=draftGripPositions(nearEdge,width,height,diameter);
        const a=rotation*Math.PI/180, cos=Math.cos(a), sin=Math.sin(a);
        const edge=(Math.abs(cos)+Math.abs(sin))*diameter/2;
        for (const [i,[gx,gy]] of points.entries()) {
          const dx=gx-nearEdge.w*width/2,dy=gy-nearEdge.h*height/2;
          const screenX=x*width+dx*cos-dy*sin,screenY=y*height+dx*sin+dy*cos;
          assert.ok(screenX>=edge-1e-6 && screenX<=width-edge+1e-6);
          assert.ok(screenY>=edge-1e-6 && screenY<=height-edge+1e-6);
          for (const [otherX,otherY] of points.slice(i+1))
            assert.ok(Math.abs(gx-otherX)>diameter-.01 || Math.abs(gy-otherY)>diameter-.01);
        }
      }
    }
  }
});

const board = {w:800,h:600};
const start = {kind:'draw',board:'main',x:.5,y:.43,w:.4,h:.44,rotation:0};
const stroke = {brush:'pen',width:5,color:'#2048A8',points:[[400,370],[640,700]]};
const content = {space:{w:.4,h:.44},strokes:[stroke]};
function onWall(mark, point, viewport = board) {
  const frame = artworkFrame(mark,viewport.w,viewport.h);
  const width = mark.w*frame.width, height = mark.h*frame.height;
  const units = drawingUnits(mark,width,height);
  const x = point[0]/1000*units.width-width/2;
  const y = point[1]/1000*units.height-height/2;
  const angle = mark.rotation*Math.PI/180;
  return [mark.x*viewport.w+x*Math.cos(angle)-y*Math.sin(angle),mark.y*viewport.h+x*Math.sin(angle)+y*Math.cos(angle)];
}
function nearly(a,b) { assert.ok(Math.abs(a-b) < 1e-9, a+' differs from '+b); }

test('canvas edges resize independently while the wall-space stroke endpoints and bills remain fixed',async () => {
  for (const rotation of [0,20,75,-135]) {
    let mark = {...start,rotation,content};
    const expected = stroke.points.map(point => onWall(mark,point));
    for (const [w,h] of [[.73,.62],[.2,.17],[.56,.25],[.95,.95],[.4,.44]]) {
      Object.assign(mark,resizeCanvasBounds(mark,w,h,board.w,board.h));
      for (const [i,point] of stroke.points.entries()) {
        const actual = onWall(mark,point);
        actual.forEach((v,j) => nearly(v,expected[i][j]));
      }
      assert.equal(inkForPost(mark),(await normalizeMark(mark)).cost);
    }
  }
});

test('artwork scales with the coordinate frame; geometry survives server normalization',async () => {
  const mark = {...start,content:structuredClone(content)};
  Object.assign(mark,resizeCanvasBounds(mark,.6,.7,board.w,board.h));
  mark.content.strokes[0].points.push([1300,1200]);
  const post = await normalizeMark(mark);
  assert.deepEqual(post.content,mark.content);
  const before = onWall(mark,[1300,1200]), center = [mark.x*board.w,mark.y*board.h];
  mark.w *= 1.2; mark.h *= 1.2; mark.content.space.w *= 1.2; mark.content.space.h *= 1.2;
  const after = onWall(mark,[1300,1200]);
  after.forEach((v,i) => nearly(v-center[i],1.2*(before[i]-center[i])));
  assert.ok(inkForPost(mark)>post.cost);
  await assert.rejects(normalizeMark({...start,content:{space:{w:.001,h:4},strokes:[stroke]}}));
});

test('legacy drawings keep their original frame, point bounds, cost and data shape',async () => {
  const legacy = {...start,content:{strokes:[stroke]}};
  assert.deepEqual(drawingUnits(legacy,320,264),{width:320,height:264});
  const normalized = await normalizeMark(legacy);
  assert.deepEqual(normalized.content,legacy.content);
  assert.equal(normalized.cost,inkForPost(legacy));
  await assert.rejects(normalizeMark({...legacy,content:{strokes:[{...stroke,points:[[1001,1001]]}]}}));
});

test('plain-text limits preserve a suffix during paste and count complete Unicode characters',() => {
  const before = 'a'.repeat(1998)+'尾';
  assert.equal(limitTextChange(before,'a'.repeat(1998)+'🐺🐺🐺尾'),'a'.repeat(1998)+'🐺尾');
  assert.equal(limitTextChange('','🐺'.repeat(2001)),'🐺'.repeat(2000));
  assert.equal(limitTextChange('','校园\nBoard'),'校园\nBoard');
});

test('circles and squares from landscape, portrait and legacy walls remain undistorted across devices',async () => {
  const oldWidth = 441*.796, oldHeight = 289*(1-.0481-.0706);
  const authors = [[1600,720,true],[328,756,true],[oldWidth,oldHeight,false]];
  for (const [w,h,newFrame] of authors) {
    const mark = {...start,rotation:37,content:structuredClone(content)};
    if (newFrame) mark.boardAspect = w/h;
    const radius = .22*Math.min(mark.w*w,mark.h*h);
    const samples = Array.from({length:20},(_,i)=>[radius*Math.cos(i*Math.PI/10),radius*Math.sin(i*Math.PI/10)]);
    samples.push([-radius,-radius],[radius,-radius],[radius,radius],[-radius,radius]);
    const points = samples.map(([dx,dy])=>strokePoint(mark,dx,dy,w,h));
    mark.content.strokes[0].points = points;
    const published = await normalizeMark(mark);
    assert.equal(published.boardAspect,mark.boardAspect);
    assert.equal(published.cost,inkForPost(mark));
    for (const viewport of [{w,h},{w:1440,h:600},{w:320,h:830},{w:600,h:600}]) {
      const scale = Math.min(viewport.w/w,viewport.h/h);
      const frame = artworkFrame(published,viewport.w,viewport.h);
      nearly(frame.width/frame.height,w/h);
      for (const [i,point] of points.entries()) {
        const [x,y] = onWall(published,point,viewport);
        // Input coordinates are quantized to 1/1000 of the original drawing frame.
        const tolerance = Math.hypot(w*mark.w,h*mark.h)*scale/1800;
        assert.ok(Math.abs(x-mark.x*viewport.w-samples[i][0]*scale)<tolerance);
        assert.ok(Math.abs(y-mark.y*viewport.h-samples[i][1]*scale)<tolerance);
        assert.deepEqual(strokePoint(published,x-mark.x*viewport.w,y-mark.y*viewport.h,viewport.w,viewport.h),point);
      }
    }
  }
});

test('cropping a rotated draft after changing orientation leaves its ink and existing strokes in place',async () => {
  const mark = {...start,boardAspect:16/9,rotation:39,content:structuredClone(content)};
  const viewport = {w:350,h:790};
  const positions = stroke.points.map(p=>onWall(mark,p,viewport));
  Object.assign(mark,resizeCanvasBounds(mark,.58,.31,viewport.w,viewport.h));
  for (const [i,point] of stroke.points.entries()) {
    onWall(mark,point,viewport).forEach((value,index)=>nearly(value,positions[i][index]));
  }
  assert.equal((await normalizeMark(mark)).cost,inkForPost(mark));
});

test('text and PDF paper carry their original proportions; omitted aspect preserves old payloads',async () => {
  const db = {prepare:()=>({bind:id=>({first:async()=>({id,bytes:200})})})};
  for (const mark of [
    {...start,kind:'text',content:{text:'study',font:'sans',size:.04,color:'#123456'}},
    {...start,kind:'pdf',content:{fileId:'a'.repeat(64),name:'poster.pdf',bytes:200}},
  ]) {
    assert.equal(Object.hasOwn(await normalizeMark(mark,db,'u'),'boardAspect'),false);
    const post = await normalizeMark({...mark,boardAspect:1.75},db,'u');
    const landscape = artworkFrame(post,1200,600), portrait = artworkFrame(post,300,750);
    nearly((post.w*landscape.width)/(post.h*landscape.height),(post.w*portrait.width)/(post.h*portrait.height));
    assert.equal(post.cost,inkForPost({...mark,boardAspect:1.75}));
    for (const bad of [null,0,-2,NaN,Infinity,'1.75']) {
      await assert.rejects(normalizeMark({...mark,boardAspect:bad},db,'u'));
    }
  }
});
