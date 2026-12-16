import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_LIMITS,normalizeLimits,quotePost,budgetCapacity} from '../public/ink-limits.js';
import {inkForPost} from '../public/editor.js';
import {normalizeMark} from '../lib/wall/marks.js';

const place={board:'ryder',boardAspect:1.6,w:.48,h:.34,x:.5,y:.5,rotation:0};
const note={...place,kind:'text',content:{text:'Meet me at Ryder',font:'sans',color:'#111111',size:.04}};
const strokes=[
  [[130,700],[250,245],[412,715],[542,236]],
  [[568,242],[524,450],[506,605],[533,695],[615,728],[710,683],[776,565],[866,260]]
].map(points=>({brush:'marker',width:5,color:'#2549a4',points}));
const drawing={...place,kind:'draw',w:.30,h:.29,content:{strokes}};
const sheet={...place,kind:'pdf',w:.12,h:.25,content:{fileId:'a'.repeat(64),name:'Sample.pdf',bytes:12000}};
const receipt=bytes=>({prepare:()=>({bind:id=>({first:async()=>({id,bytes})})})});

test('building examples and Main use the same coverage price in the live draft, lab and server',async()=>{
  for (const [post,expected] of [[note,25],[drawing,2],[sheet,157]]) {
    assert.equal(quotePost(post).cost,expected);
    assert.equal((await normalizeMark({...post,coveredPixels:1},receipt(sheet.content.bytes),'m')).cost,expected);
    assert.equal(inkForPost({...post,board:'main',rotation:72}),expected*2);
  }
  assert.equal(quotePost({...sheet,content:{bytes:1}}).cost,157);
  assert.equal(quotePost({...sheet,w:.06}).cost,79);
  assert.equal(quotePost({...sheet,content:{bytes:0}}).cost,0);
});

test('text responds to face, glyph, line breaks, sizing and a tight frame',()=>{
  const price=(text,size=.04,font='sans',w=.48,h=.34)=>quotePost({...note,w,h,content:{...note.content,text,size,font}}).units;
  assert.ok(price('WWWW')>price('iiii'));
  assert.notEqual(price('Marker',.04,'tag'),price('Marker'));
  assert.equal(price('Hi   '),price('Hi'));
  assert.ok(Math.abs(price('Hi',.08)-4*price('Hi'))<3);
  assert.ok(price('Meet\nme\nat\nRyder',.04,'sans',.08,.06)<price(note.content.text));
  assert.equal(price(' \n\t'),0);
  assert.ok(price('文🐾')>0);
});

test('drawing bills final visible union, including crop and erase then repaint',async()=>{
  const price=(paths,geometry={})=>quotePost({...drawing,...geometry,content:{space:{w:.30,h:.29},strokes:paths}});
  assert.equal(price([...strokes,...strokes]).units,price(strokes).units);
  assert.equal(price([...strokes,{...strokes[0],color:'#ff0000'}]).units,price(strokes).units);
  const eraser={...strokes[0],brush:'eraser',width:10};
  assert.ok(price([...strokes,eraser]).units<price(strokes).units);
  assert.equal(price([strokes[0],eraser]).cost,0);
  assert.equal(price([strokes[0],eraser,strokes[0]]).units,price([strokes[0]]).units);
  assert.ok(price(strokes,{w:.1,h:.15}).units<price(strokes).units);
  await assert.rejects(normalizeMark({...drawing,content:{strokes:[strokes[0],eraser]}}),/visible ink/);
});

const filledFrame={...drawing,w:.12,h:.096,content:{strokes:[
  {brush:'fill',width:1,color:'#123456',rowHeight:1000,points:[[0,0],[1000,0]]}
]}};
const uploadedFrame=mediaType=>({...sheet,w:filledFrame.w,h:filledFrame.h,content:{...sheet.content,mediaType}});

test('inks for the same 7,200 occupied pixels follow each medium at default and configured base prices',()=>{
  const examples=[
    [filledFrame,4],
    ...['image/png','image/jpeg','image/webp'].map(type=>[uploadedFrame(type),5]),
    [uploadedFrame('application/pdf'),1], [uploadedFrame(undefined),1]
  ];
  for(const rate of [12,60,120,2000]){
    const limits=normalizeLimits({pixelsPerInk:rate});
    const plain=quotePost(note,limits);
    assert.equal(plain.divisor,rate);
    assert.equal(plain.cost,Math.ceil(2941/rate));
    for(const [post,factor] of examples){
      const quote=quotePost(post,limits);
      assert.equal(quote.units,7200);
      assert.equal(quote.divisor,rate*factor);
      assert.equal(quote.cost,Math.ceil(7200/(rate*factor)));
      assert.equal(quotePost({...post,board:'main'},limits).cost,quote.cost*2);
    }
  }
  assert.equal(quotePost(filledFrame).cost,15);
  assert.equal(quotePost(uploadedFrame('image/webp')).cost,12);
  assert.equal(quotePost(uploadedFrame('application/pdf')).cost,60);
});

test('a moderate mark never rounds down to zero and Main doubles the rounded building price',()=>{
  const smallLimits=normalizeLimits({pixelsPerInk:10000});
  for(const post of [filledFrame,uploadedFrame('image/png'),uploadedFrame('application/pdf'),note]){
    assert.equal(quotePost(post,smallLimits).cost,1);
    assert.equal(quotePost({...post,board:'main'},smallLimits).cost,2);
  }
  const empty={...filledFrame,content:{strokes:[]}};
  assert.equal(quotePost({...empty,board:'main'}).cost,0);
});

test('sixty Ink buys four times the drawing coverage and five times the image coverage',async()=>{
  const title={...note,w:.9,h:.5,content:{...note.content,size:.0623}};
  const painting={...filledFrame,w:.24,h:.192}; // 28,800 occupied pixels
  const photo={...uploadedFrame('image/webp'),w:.24,h:.24}; // 36,000 occupied pixels
  photo.content.fileId='a'.repeat(64)+'.webp';
  for(const post of [title,painting,photo,uploadedFrame('application/pdf')]){
    assert.equal(inkForPost(post),60);
    assert.equal((await normalizeMark(post,receipt(sheet.content.bytes),'m')).cost,60);
    assert.equal(quotePost({...post,board:'main'}).cost,120);
  }
  for(const [kind,type,factor] of [['text',undefined,1],['draw',undefined,4],['pdf','image/webp',5],['pdf','application/pdf',1]]){
    const capacity=budgetCapacity(kind,'ryder',60,DEFAULT_LIMITS,type);
    assert.equal(capacity.maximum,7200*factor);
    const oddWallet=budgetCapacity(kind,'main',61,normalizeLimits({pixelsPerInk:75}),type);
    assert.equal(oddWallet.maximum,30*75*factor);
  }
});

test('wash marker and spray charge the visible pigment in a single pass',async()=>{
  const piece={...drawing,w:.4,h:.64};
  const stroke={width:9,points:[[240,520],[410,290],[750,674]],seed:7123,flow:75,spread:115,color:'#353940'};
  // Independent 400 × 400 canvas alpha sums for the actual rendered marks.
  for(const [brush,measuredPixels] of [['marker',1381],['fat-cap',8508],['skinny-cap',3263],['splatter-cap',866]]) {
    const mark={...stroke,brush},post={...piece,content:{strokes:[mark]}};
    const quote=quotePost(post);
    assert.ok(Math.abs(quote.units-measuredPixels)<measuredPixels*.07,brush);
    assert.equal((await normalizeMark(post)).cost,quote.cost);
    assert.equal(quotePost({...piece,content:{strokes:[mark,{...mark,color:'#c05034'}]}}).units,quote.units);
    assert.ok(quotePost({...piece,content:{strokes:[{...mark,flow:35}]}}).units<quote.units);
  }
});

test('legacy tuning retains safety ceilings and does not convert incompatible prices',async()=>{
  const old={textPerInk:2,drawPerInk:100,pdfKiBPerInk:2,areaPerInk:2,textMax:4,drawMax:2,pdfMaxKiB:4,pdfEdge:20};
  const limits=normalizeLimits(old);
  assert.equal(limits.pixelsPerInk,DEFAULT_LIMITS.pixelsPerInk);
  assert.deepEqual(normalizeLimits(null),DEFAULT_LIMITS);
  for (const post of [note,drawing,sheet]) {
    const quote=quotePost(post,limits);
    assert.ok(quote.error);
    await assert.rejects(normalizeMark(post,receipt(sheet.content.bytes),'abc',limits),e=>e.message===quote.error);
  }
  assert.match(quotePost({...sheet,content:{bytes:1}},limits).error,/20%/);
  assert.equal(budgetCapacity('text','main',51).maximum,3000);
  assert.equal(budgetCapacity('pdf','ryder',50).maximum,6000);
  assert.deepEqual(budgetCapacity('draw','main',1),{maximum:0,frameEdge:0});
});

test('meter follows the angle of the actual chisel and preserves holes in seeded overspray',()=>{
  const piece={...drawing,w:.4,h:.64}; // Square, 400 × 400 reference pixels.
  const units=(...strokes)=>quotePost({...piece,content:{strokes}}).units;
  const chisel={brush:'chisel',width:10,points:[[300,400],[600,190]]};
  const across={...chisel,points:[[300,400],[510,700]]};
  assert.ok(units(across)>units(chisel)*3);
  const spray={brush:'splatter-cap',width:20,points:[[500,500]],seed:0};
  const dot={brush:'pen',width:2,points:[[535,535]]};
  // The dot sits inside the dab's extent but between this seed's droplets.
  assert.equal(units(spray,dot),units(spray)+units(dot));
  assert.equal(units(spray,spray),units(spray));
  assert.ok(units({...spray,brush:'fat-cap'})>units(spray)*3);
});

test('cached wet-stroke previews match stateless server prices across edits',()=>{
  const cache={}, paths=structuredClone(strokes);
  const price=()=> {
    const post={...drawing,content:{strokes:paths}};
    assert.deepEqual(quotePost(post,undefined,cache),quotePost(post));
  };
  price();paths.push({...strokes[0],brush:'mop'});price();
  paths.at(-1).points.push([900,800]);price();
  paths.pop();price();
  paths.shift();price();
  paths.unshift({...strokes[0],points:[[500,500]],seed:90,brush:'skinny-cap'});price();
});
