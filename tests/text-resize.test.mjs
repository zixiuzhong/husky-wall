import assert from 'node:assert/strict';
import test from 'node:test';
import {createTextResizeGuard,resizeCanvasBounds} from '../public/editor.js';
import {quotePost} from '../public/ink-limits.js';

const board={clientWidth:800,clientHeight:500};
const textPost={kind:'text',board:'snell',boardAspect:1.6,rotation:16,x:.45,y:.43,w:.52,h:.4,
  content:{font:'serif',size:.035,text:'横向拖窄以后继续换行\n第三行🙂'}};
const bounds=(post,w,h)=>resizeCanvasBounds(post,w,h,board.clientWidth,board.clientHeight);

test('a rotated text frame reflows at its original size and stops before the quote shrinks',()=>{
  const guard=createTextResizeGuard(textPost,null,board);
  const original=quotePost(textPost);
  const narrower=bounds(textPost,.27,.4);
  assert.deepEqual(guard(narrower),narrower);
  for (const target of [bounds(textPost,.05,.4),bounds(textPost,.52,.04),bounds(textPost,.07,.05)]) {
    assert.ok(quotePost({...textPost,...target}).fontSize<original.fontSize);
    const safe=guard(target);
    const result=quotePost({...textPost,...safe});
    assert.equal(result.fontSize,original.fontSize);
    assert.equal(result.cost,original.cost);
    const amount=target.w===textPost.w ? (safe.h-textPost.h)/(target.h-textPost.h) :
      (safe.w-textPost.w)/(target.w-textPost.w);
    assert.ok(amount>0 && amount<1);
    for (const axis of ['x','y']) {
      assert.ok(Math.abs(safe[axis]-(textPost[axis]+amount*(target[axis]-textPost[axis])))<1e-9);
    }
  }
});

test('native glyph width constrains the draft independently of the quote and leaves no measurement node',()=>{
  let attached=0,removed=0,reads=0;
  const parent={append(node){node.parentElement=this;attached++;}};
  const face={tagName:'TEXTAREA',style:{fontSize:'48px'},clientHeight:200,parentElement:parent,
    selectionStart:1,selectionEnd:2,cloneNode(){return {
      tagName:'TEXTAREA',style:{},setAttribute(){},removeAttribute(){},
      get scrollHeight(){reads++;return 56;},
      get clientWidth(){return Math.round(parseFloat(this.style.width));},
      get scrollWidth(){return Math.max(this.clientWidth,48);},
      remove(){this.parentElement=null;removed++;}
    };}};
  const post={...textPost,content:{size:.06,font:'sans',text:'🙂'}};
  const guard=createTextResizeGuard(post,face,board);
  const bigger=bounds(post,.70,.45);
  assert.deepEqual(guard(bigger),bigger);
  assert.equal(attached,0);
  const target=bounds(post,.04,.4);
  const safe=guard(target);
  assert.ok(safe.w>target.w && safe.w<.07);
  assert.equal(removed,attached);
  assert.ok(reads>0);
  const measured=reads;
  assert.deepEqual(guard(target),safe);
  assert.equal(reads,measured);
  assert.deepEqual([face.selectionStart,face.selectionEnd],[1,2]);
  assert.equal(removed,attached);
});
