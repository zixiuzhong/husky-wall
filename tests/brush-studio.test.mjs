import test from 'node:test';
import assert from 'node:assert/strict';
import {floodRegion,fillDistance} from '../public/paint-fill.js';
import {normalizeBrushSettings,appendPaintPoint} from '../public/brush-settings.js';
import {normalizeMark} from '../lib/wall/marks.js';
import {inkForPost,forEachSprayDab} from '../public/editor.js';

function pixels(lines) {
  const width=lines[0].length, height=lines.length, data=new Uint8ClampedArray(width*height*4);
  lines.forEach((row,y)=>Array.from(row).forEach((c,x)=>{if(c==='#')data[(y*width+x)*4+3]=255;}));
  return {data,width,height};
}
function region(grid,x,y,budget=12000) {
  return floodRegion(grid.data,grid.width,grid.height,x,y,700,700,'#fe8243',budget);
}
const enclosed=pixels(['.......','.#####.','.#...#.','.#.#.#.','.#...#.','.#####.','.......']);
const asPost=(stroke)=>({kind:'draw',board:'snell',x:.4,y:.4,w:.4,h:.4,rotation:0,content:{space:{w:.4,h:.4},strokes:[stroke]}});
test('bucket records only the connected interior, including holes, with replayable area billing',async()=>{
  const {stroke}=region(enclosed,2,2);
  assert.deepEqual(stroke.points,[[200,200],[500,200],[200,300],[300,300],[400,300],[500,300],[200,400],[500,400]]);
  assert.equal(stroke.rowHeight,100);
  assert.equal(fillDistance(stroke),80000/32);
  const post=asPost(stroke),stored=await normalizeMark(post);
  assert.deepEqual(stored.content,post.content);
  assert.equal(stored.cost,inkForPost(post));assert.ok(stored.cost>0);
  assert.equal(inkForPost({...post,board:'main'}),2*stored.cost);
});
test('an open outline and an over-budget fill leave the drawing untouched',()=>{
  assert.match(region(enclosed,0,0).error,/close the outline/i);
  assert.match(region(enclosed,2,2,3).error,/too detailed/i);
  assert.match(region(pixels(['.....','.###.','.#...','.###.','.....']),2,2).error,/close the outline/i);
});
test('fill geometry is validated before the server bills it or writes it',async()=>{
  const stroke=region(enclosed,2,2).stroke;
  for(const change of [{rowHeight:-2},{points:[[20,12]]},{points:[[20,12],[10,12]]},
    {points:[[20,12],[40,12],[30,12],[50,12]]},{points:[[20,12],[30,16]]}]) {
    await assert.rejects(normalizeMark(asPost({...stroke,...change})),/fill/i);
  }
});
test('tuned spray is saved with the mark; smoothing follows the final pointer endpoint',async()=>{
  const initial={brush:'skinny-cap',width:10,points:[[0,0],[100,45],[160,202]],color:'#123456',seed:9088,flow:48,spread:145};
  const post=asPost(initial),stored=await normalizeMark(post);
  assert.deepEqual(stored.content.strokes[0],initial);
  function radius(stroke) {let r;forEachSprayDab(post,stroke,(_x,_y,v)=>{r=v;});return r;}
  const original={...initial};delete original.spread;
  assert.ok(Math.abs(radius(initial)-radius(original)*1.45)<1e-10);
  const points=[[0,0]];
  assert.equal(appendPaintPoint(points,[8,4],80),true);
  assert.ok(points[1][0]<8);
  appendPaintPoint(points,[16,9],80,true);
  assert.deepEqual(points.at(-1),[16,9]);
  assert.deepEqual(normalizeBrushSettings({flow:-8,spread:888,smoothing:Infinity}),{flow:20,spread:150,smoothing:36,defaultBrush:'skinny-cap',defaultWidth:6});
  for (const change of [{flow:0},{spread:400}]) await assert.rejects(normalizeMark(asPost({...initial,...change})),/paint/i);
});

test('undercoat expansion follows the painted edge without spilling into the opposite side',()=>{
  const grid=pixels(['.........','.#######.','.#.....#.','.#..#..#.','.#.....#.','.#######.','.........']);
  const {stroke}=floodRegion(grid.data,grid.width,grid.height,2,2,900,700,'#fe8243',12000,{underpaint:true});
  assert.equal(stroke.underpaint,true);
  const painted=(x,y)=>stroke.points.some(([left,top],i)=>i%2===0 && y>=top && y<top+stroke.rowHeight && left<=x && x<stroke.points[i+1][0]);
  assert.ok(painted(150,250));
  assert.ok(painted(350,250));
  assert.equal(painted(50,250),false);
  assert.equal(painted(350,50),false);
});
