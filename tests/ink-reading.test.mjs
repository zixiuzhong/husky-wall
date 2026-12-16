import assert from 'node:assert/strict';
import test from 'node:test';
import {glassReadingBox, paintTeamReading, teamReadingMarkup} from '../public/ink-reading.js';

function readingParts() {
  return Object.fromEntries([...teamReadingMarkup.matchAll(/data-part="([\w-]+)"/g)].map(([,part]) =>
    [part,{setAttribute(key,value) {this[key]=value;}}]));
}

test('the projected label uses a rectangle inside both sloping sides of the glass',() => {
  const left = y => 20+y*.42, right = y => 146-y*.25;
  for (const ys of [[0,30,95,120],[120,95,30,0]]) {
    const contour = [...ys.map(y => [left(y),y]),...ys.toReversed().map(y => [right(y),y])];
    const box = glassReadingBox(contour);
    assert.ok(box.width>0 && box.height>0);
    assert.equal(box.top+box.height/2,120*.74);
    for (const y of [box.top,box.top+box.height/2,box.top+box.height]) {
      assert.ok(box.x-box.width/2>=left(y) && box.x+box.width/2<=right(y));
    }
  }
});

test('numerals form a staggered fraction with its own separator and room for the larger denominator',() => {
  const parts = readingParts();
  for (const box of [{x:40,top:14,width:46,height:34},{x:140,top:130,width:120,height:90}]) {
    for (const [left,capacity,cost,over] of [[160,280,0,0],[50,50,0,0],[1,280,0,0],[0,50,75,25],[123456,9007199254740991,5,0]]) {
      paintTeamReading(parts,{left,capacity,cost,over},box);
      const upper=parts['team-remaining'], lower=parts['team-capacity'], draft=parts['team-draft'];
      assert.ok(upper.x<lower.x && upper.y<lower.y);
      assert.ok(lower.x-upper.x >= 1.4*(lower.y-upper.y),'the numbers should be farther apart horizontally than vertically');
      assert.equal(upper['font-size'],lower['font-size']);
      assert.doesNotMatch(lower.textContent,/\//);
      const slash=parts['team-divider'];
      assert.equal(slash.textContent,'/');
      assert.ok(upper.x < slash.x && slash.x < lower.x);
      assert.ok(upper.y < slash.y && slash.y < lower.y);
      assert.equal(draft.textContent,over ? '!25' : cost ? '−5' : '');
      for (const [node,scale] of [[upper,1],[lower,1.1],[draft,1]]) {
        if (!node.textContent) continue;
        assert.ok(node.x-node.textLength*scale/2>=box.x-box.width/2);
        assert.ok(node.x+node.textLength*scale/2<=box.x+box.width/2);
        assert.ok(node.y-node['font-size']*.78*scale>=box.top);
        assert.ok(node.y<=box.top+box.height);
      }
      if (!cost) assert.ok(upper['font-size']>=14);
    }
  }
  paintTeamReading(parts,{unlimited:true,cost:10},{x:41,top:15,width:42,height:32});
  assert.equal(parts['team-remaining'].textContent,'∞');
  assert.equal(parts['team-remaining'].x,41);
  assert.equal(parts['team-capacity'].textContent,'');
  assert.equal(parts['team-divider'].textContent,'');
  assert.equal(parts['team-draft'].textContent,'−10');
});
