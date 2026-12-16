import test from 'node:test';
import assert from 'node:assert/strict';
import {artworkFrame,artworkHitPoint,forEachSprayDab,inkForPost,inspectUpload,placeUpload} from '../public/editor.js';
import {DEFAULT_LIMITS,MIN_ART_EDGE,quotePost} from '../public/ink-limits.js';
import {normalizeMark} from '../lib/wall/marks.js';

const base={board:'main',kind:'draw',x:.45,y:.35,w:.4,h:.44,rotation:38,boardAspect:1.7};
const points=[[95,110],[220,160],[270,310],[630,420]];

test('a newly placed 240×140 WebP fits a 60 Ink tank using the actual board price',()=>{
  const post={...base,kind:'pdf',boardAspect:1.5,w:.24,h:.24*1.5/(240/140),content:{mediaType:'image/webp',bytes:1024}};
  assert.equal(inkForPost(post),100);
  for(const [board,ink,rate,bill] of [['main',60,120,60],['main',61,75,60],['ryder',61,75,61]]){
    const draft={...post,board},limits={...DEFAULT_LIMITS,pixelsPerInk:rate};
    const size=placeUpload(draft,240/140,false,ink,limits);
    assert.equal(inkForPost({...draft,...size},limits),bill);
    assert.ok(Math.abs(size.w*draft.boardAspect/size.h-240/140)<1e-10);
  }
  assert.equal(inkForPost({...post,...placeUpload(post,240/140,false,Infinity,DEFAULT_LIMITS)}),100);
  const enlarged={...post,w:.9,h:.8};
  const replacement=placeUpload(enlarged,enlarged.w*enlarged.boardAspect/enlarged.h,true,10,DEFAULT_LIMITS);
  assert.ok(Math.abs(replacement.w-enlarged.w)<1e-12 && Math.abs(replacement.h-enlarged.h)<1e-12);
  const pdf={...post,content:{bytes:1024}};
  assert.equal(inkForPost({...pdf,...placeUpload(pdf,240/140,false,0,DEFAULT_LIMITS)}),494);
  const minimum=placeUpload(post,240/140,false,0,DEFAULT_LIMITS);
  assert.equal(Math.min(minimum.w,minimum.h),MIN_ART_EDGE);
  assert.ok(Math.abs(minimum.w*post.boardAspect/minimum.h-240/140)<1e-10);
  assert.ok(inkForPost({...post,...minimum})>0);
});
function makePost(brush='spray-fine',seed=516425895) {
  return {...base,content:{space:{w:.4,h:.44},strokes:[{brush,width:9,color:'#294b35',seed,points:structuredClone(points)}]}};
}
function dabs(post,stroke=post.content.strokes[0]) {
  const out=[];
  forEachSprayDab(post,stroke,(...dab)=>out.push(dab));
  return out;
}

test('spray keeps its grain sequence while drawing, after normalization, undo/redo, crop and resize',async ()=>{
  for (const brush of ['spray-fine','spray-wide']) {
    const mark=makePost(brush), stroke=mark.content.strokes[0];
    const original=dabs(mark), stored=await normalizeMark(mark);
    assert.deepEqual(dabs(stored),original);
    assert.equal(stored.cost,inkForPost(mark));
    const redo=mark.content.strokes.pop();
    assert.equal(inkForPost(mark),0);
    mark.content.strokes.push(redo);
    assert.deepEqual(dabs(mark),original);
    stroke.points.push([900,450]);
    assert.deepEqual(dabs(mark).slice(0,original.length),original);
    stroke.points.pop();
    mark.w=.75; mark.h=.60;
    assert.deepEqual(dabs(mark),original);
    mark.w*=1.2; mark.h*=1.2; mark.content.space.w*=1.2; mark.content.space.h*=1.2;
    const scaled=dabs(mark);
    assert.equal(scaled.length,original.length);
    for (const [i,dab] of scaled.entries()) dab.forEach((v,j)=>assert.ok(Math.abs(v-original[i][j])<1e-9));
    assert.ok(quotePost(mark).units>quotePost(stored).units);
    assert.ok(inkForPost(mark)>=stored.cost);
    assert.equal(inkForPost({...mark,board:'snell'})*2,inkForPost(mark));
  }
});

test('fine and wide caps produce different spreads and their ink bill follows the painted coverage',async ()=>{
  const fine=makePost(), wide=makePost('spray-wide');
  const f=dabs(fine), w=dabs(wide);
  assert.ok(w[0][2]>f[0][2]*2);
  assert.ok(f.length>w.length);
  assert.notDeepEqual(f,dabs(makePost('spray-fine',4192810371)));
  assert.ok(inkForPost(fine)<inkForPost(wide));
  fine.content.strokes.push({brush:'eraser',color:'#ffffff',width:9,points:[[300,200],[350,200]]});
  assert.equal((await normalizeMark(fine)).cost,inkForPost(fine));
  const single=makePost('spray-wide'); single.content.strokes[0].points=[[120,150]];
  assert.equal(dabs(single).length,1);
  assert.ok(inkForPost(single)>0 && inkForPost(single)<inkForPost(wide));
});

test('old brush payloads still round-trip and a seedless spray uses a stable first-point fallback',async ()=>{
  for (const brush of ['pen','marker','chalk','spray-fine','spray-wide']) {
    const post=makePost(brush);
    delete post.content.strokes[0].seed; delete post.content.space; delete post.boardAspect;
    assert.deepEqual((await normalizeMark(post)).content,post.content);
    if (!brush.startsWith('spray-')) continue;
    const before=dabs(post);
    post.content.strokes[0].points.push([500,610]);
    assert.deepEqual(dabs(post).slice(0,before.length),before);
  }
  for (const seed of [-1,4294967296,0.2,'1',null]) await assert.rejects(normalizeMark(makePost('spray-wide',seed)));
  for (const seed of [0,4294967295]) assert.equal((await normalizeMark(makePost('spray-fine',seed))).content.strokes[0].seed,seed);
});

test('rotated artwork hit testing inverts published geometry in landscape and portrait',()=>{
  for (const [width,height] of [[1024,600],[325,802]]) {
    const frame=artworkFrame(base,width,height), a=base.rotation*Math.PI/180;
    for (const [x,y] of [[.2,.1],[.5,.8],[-.05,.5],[.4,1.15]]) {
      const dx=(x-.5)*base.w*frame.width, dy=(y-.5)*base.h*frame.height;
      const hit=artworkHitPoint(base,dx*Math.cos(a)-dy*Math.sin(a),dx*Math.sin(a)+dy*Math.cos(a),width,height);
      if (x<0 || y>1) assert.equal(hit,null);
      else { assert.ok(Math.abs(hit.x-x)<1e-10); assert.ok(Math.abs(hit.y-y)<1e-10); }
    }
  }
});

test('chooser and external drops read the actual format and reject unsupported, empty or oversize files',async ()=>{
  const pdf=new File(['%PDF-1.7\n'],'class-notes',{type:''});
  assert.deepEqual(await inspectUpload([pdf]),{file:pdf,mediaType:'application/pdf'});
  for(const [mediaType,header] of [
    ['image/png',Uint8Array.of(137,80,78,71,13,10,26,10)], ['image/jpeg',Uint8Array.of(255,216,255)],
    ['image/webp','RIFF0000WEBPVP8 '], ['image/webp','RIFF0000WEBPVP8L'], ['image/webp','RIFF0000WEBPVP8X']
  ]){
    const file=new File([header],'misnamed.pdf',{type:'application/pdf'});
    assert.deepEqual(await inspectUpload([file]),{file,mediaType});
    assert.equal(inkForPost({...base,kind:'pdf',content:{mediaType,bytes:file.size}}),346);
  }
  assert.equal(inkForPost({...base,kind:'pdf',content:{bytes:pdf.size}}),1726);
  await assert.rejects(inspectUpload([]),/one file/);
  await assert.rejects(inspectUpload([pdf,pdf]),/one file/);
  for(const header of ['png','<svg/>','GIF89a','RIFF0000WAVE','RIFF0000WEBPnope']){
    await assert.rejects(inspectUpload([new File([header],'fake.webp',{type:'image/webp'})]),/WebP, PNG, JPEG or PDF/);
  }
  await assert.rejects(inspectUpload([new File([],'empty.pdf')]),/24 MB/);
  await assert.rejects(inspectUpload([{size:24*1024*1024+1}]),/24 MB/);
});

test('new wall paints preserve their texture seeds; erasing adds no Ink to the bill',async ()=>{
  for (const brush of ['skinny-cap','fat-cap','chisel','mop']) {
    const post=makePost(brush);
    if (brush==='chisel') delete post.content.strokes[0].seed;
    const cost=inkForPost(post);
    post.content.strokes.push({brush:'eraser',color:'#ffffff',width:10,points:[[0,0],[999,999]]});
    const stored=await normalizeMark(post);
    assert.deepEqual(stored.content,post.content);
    assert.ok(stored.cost<=cost);
    assert.equal(inkForPost(post),stored.cost);
    if (brush==='skinny-cap' || brush==='fat-cap') assert.deepEqual(dabs(stored),dabs(post));
    post.content.strokes.shift();
    assert.equal(inkForPost(post),0);
    await assert.rejects(normalizeMark(post),/Add a brush stroke before publishing/);
  }
  // Whole-stroke erasing removes original marks in the editor; it never becomes a permanent mark.
  await assert.rejects(normalizeMark(makePost('stroke-eraser')), /Choose a brush/);
});

test('undo for a whole-stroke sweep restores the original stacking order, including masks',async ()=>{
  const {restoreErasedStrokes}=await import('../public/graffiti.js');
  const original=['back','first cut','yellow mop','blue cap','second cut','front'];
  const entries=[0,1,3,5].map(index=>({index,stroke:original[index]}));
  assert.deepEqual(restoreErasedStrokes(['yellow mop','second cut'],entries),original);
});

test('text alignment survives publication without changing the ink quote or legacy text payloads',async()=>{
  const mark={...base,kind:'text',content:{text:'Meet me\nat Ryder',font:'sans',color:'#294b35',size:.045}};
  const original=await normalizeMark(mark);
  assert.deepEqual(original.content,mark.content);
  for (const align of ['left','center','right']) {
    const aligned={...mark,content:{...mark.content,align}};
    const saved=await normalizeMark(aligned);
    assert.equal(saved.content.align,align);
    assert.equal(saved.cost,original.cost);
    assert.equal(inkForPost(aligned),original.cost);
  }
  await assert.rejects(normalizeMark({...mark,content:{...mark.content,align:'diagonal'}}),/Choose a text alignment/);
});
