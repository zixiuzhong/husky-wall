import test from 'node:test';
import assert from 'node:assert/strict';
import {reuseDrawing} from '../public/drawing-library.js';
import {inkForPost} from '../public/editor.js';
import {LEGACY_WALL_ASPECT} from '../public/spray-geometry.js';

const spray = {brush:'fat-cap',width:7,seed:135,color:'#2855a8',points:[[100,500],[400,400],[650,360]]};
const old = {id:'published',authorName:'Painter',sequence:6,cost:900,requestId:'original',
  board:'ryder',kind:'draw',x:.16,y:.7,w:.36,h:.22,rotation:18,content:{strokes:[spray]}};

test('reusing an older drawing creates independent editable strokes, preserves its appearance and quotes the destination',()=>{
  const first=reuseDrawing(old,'main'), second=reuseDrawing(old,'exp');
  assert.equal(first.board,'main');assert.equal(second.board,'exp');
  assert.notEqual(first.requestId,second.requestId);assert.notEqual(first.requestId,old.requestId);
  for(const key of ['id','sequence','cost','authorName'])assert.ok(!Object.hasOwn(first,key));
  assert.equal(first.boardAspect,LEGACY_WALL_ASPECT);
  assert.equal(first.w,old.w);assert.equal(first.h,old.h);assert.equal(first.rotation,old.rotation);
  assert.deepEqual(first.content.space,{w:old.w,h:old.h});
  assert.equal(inkForPost(first),2*inkForPost(old));assert.equal(inkForPost(second),inkForPost(old));
  first.content.strokes[0].points[0][0]=250;first.content.strokes[0].color='#ffffff';
  assert.equal(old.content.strokes[0].points[0][0],100);
  assert.deepEqual(second.content.strokes,old.content.strokes);
});

test('reusing a cropped or resized post preserves separate paint space, texture, underpaint, erase order and author proportions',()=>{
  const source={...old,boardAspect:.65,content:{space:{w:.78,h:.63},strokes:[
    structuredClone(spray),
    {brush:'fill',color:'#c23c21',width:1,underpaint:true,rowHeight:3,points:[[50,150],[260,150]]},
    {brush:'eraser',width:12,color:'#000000',points:[[100,200],[250,240]]}
  ]}};
  const draft=reuseDrawing(source,'snell');
  assert.deepEqual(draft.content,source.content);assert.notEqual(draft.content.space,source.content.space);
  assert.equal(draft.boardAspect,source.boardAspect);assert.equal(inkForPost(draft),inkForPost(source));
});
