import test from 'node:test';
import assert from 'node:assert/strict';
import {fitArtworkToInk} from '../public/editor-ink.js';
import {DEFAULT_LIMITS,MIN_ART_EDGE,quotePost} from '../public/ink-limits.js';
import {normalizeMark} from '../lib/wall/marks.js';

test('saved artwork quoted at 130 Ink scales proportionally to 30 on both price tiers',async()=>{
  for (const [board,lines,last] of [['main',6,864],['ryder',13,890]]) {
    const strokes=Array.from({length:lines},(_,i)=>({brush:'marker',width:20,color:'#112233',
      points:[[38,40+i*23],[i===lines-1 ? last : 960,40+i*23]]}));
    const mark={kind:'draw',board,boardAspect:1.6,x:.5,y:.5,w:.75,h:.7,rotation:0,
      content:{space:{w:.75,h:.7},strokes}};
    const snapshot=structuredClone(mark);
    assert.equal(quotePost(mark).cost,130);
    const fit=fitArtworkToInk(mark,30,DEFAULT_LIMITS);
    assert.equal(fit.fits,true);assert.equal(fit.quote.cost,30);
    assert.deepEqual(mark,snapshot);
    const {scale}=fit;
    const resized={...mark,w:mark.w*scale,h:mark.h*scale,content:{strokes,space:{w:mark.w*scale,h:mark.h*scale}}};
    assert.equal((await normalizeMark(resized)).cost,30);
  }
});

test('an odd balance on the main wall respects double pricing; an unaffordable minimum is reported',()=>{
  const mark={kind:'pdf',board:'main',boardAspect:1.6,w:.24,h:.3,content:{name:'Map.pdf',bytes:123,mediaType:'application/pdf'}};
  assert.equal(fitArtworkToInk(mark,31,DEFAULT_LIMITS).quote.cost,30);
  const impossible=fitArtworkToInk(mark,1,DEFAULT_LIMITS);
  assert.equal(impossible.fits,false);assert.ok(impossible.quote.cost>1);
});

test('a wide or tall four-percent banner scales below its old floor without a padded frame',()=>{
  for (const [w,h] of [[.86,.04],[.04,.86]]) for (const mediaType of ['image/png','application/pdf']) {
    const mark={kind:'pdf',board:'main',boardAspect:1.6,w,h,content:{name:'Panorama',bytes:123,mediaType}};
    assert.ok(quotePost(mark).cost>30);
    const fit=fitArtworkToInk(mark,30,DEFAULT_LIMITS);
    assert.equal(fit.fits,true);
    const scaled={...mark,w:w*fit.scale,h:h*fit.scale};
    assert.ok(Math.min(scaled.w,scaled.h)<.04 && Math.min(scaled.w,scaled.h)>=MIN_ART_EDGE);
    assert.ok(Math.abs(scaled.w/scaled.h-w/h)<1e-10);
    assert.equal(quotePost(scaled).cost,30);
  }
});

test('a four-percent-high reused drawing can fit two main-wall Ink; its resized coordinates are accepted by the server',async()=>{
  const mark={kind:'draw',board:'main',boardAspect:1.6,x:.5,y:.5,w:.86,h:.04,rotation:0,
    content:{space:{w:.86,h:.04},strokes:[{brush:'fill',width:1,color:'#d22a44',points:[[0,0],[1000,0]],rowHeight:1000}]}};
  assert.ok(quotePost(mark).cost>30);
  for (const remaining of [0,1]) assert.equal(fitArtworkToInk(mark,remaining,DEFAULT_LIMITS).fits,false);
  const fit=fitArtworkToInk(mark,2,DEFAULT_LIMITS);
  assert.equal(fit.fits,true);assert.equal(fit.quote.cost,2);
  const w=mark.w*fit.scale,h=mark.h*fit.scale;
  assert.ok(h<.04 && h>=MIN_ART_EDGE);
  const fitted={...mark,w,h,content:{...mark.content,space:{w,h}}};
  assert.equal((await normalizeMark(fitted)).cost,2);
  await assert.rejects(normalizeMark({...fitted,h:MIN_ART_EDGE/2}),/valid mark height/);
  await assert.rejects(normalizeMark({...fitted,content:{...fitted.content,space:{w,h:MIN_ART_EDGE/2}}}),/coordinate height/);
});
