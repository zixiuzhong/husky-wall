import test from 'node:test';
import assert from 'node:assert/strict';
import {createToolMotion} from '../public/tool-motion.js';

test('each tool expands from its own button and an interrupted close releases the old sheet',t=>{
  const panelBox={left:750,top:60,width:220,height:480};
  const buttonBox={...panelBox,height:150};
  const commands=[];
  const element=()=>({
    children:[],style:{},dataset:{},getBoundingClientRect:()=>panelBox,
    setAttribute(){},append(...nodes){this.children.push(...nodes);},
    remove(){this.removed=true;},
    animate(frames,options){
      const animation={frames,options,cancel(){this.cancelled=true;}};
      commands.push(animation);
      return animation;
    }
  });
  const workspace=element(), panel=element(), trigger={getBoundingClientRect:()=>buttonBox};
  panel.closest=()=>workspace;
  globalThis.matchMedia=()=>({matches:false});
  globalThis.document={createElement:element};
  t.after(()=>{delete globalThis.matchMedia;delete globalThis.document;});
  const motion=createToolMotion(panel);
  motion.open('text',trigger,buttonBox);
  assert.match(commands.at(-1).frames[0].transform,/translate\(0px,0px\) scale\(1,0.3125\)/);
  motion.stop();
  buttonBox.top=225;
  motion.open('draw',trigger,buttonBox);
  assert.equal(commands.at(-1).frames[0].transform,'translate(0px,165px) scale(1,0.3125)');
  motion.close('draw',trigger);
  assert.equal(commands.at(-1).frames.at(-1).transform,'translate(0px,165px) scale(1,0.3125)');
  motion.stop();
  assert.equal(workspace.children.at(-1).removed,true);
  buttonBox.top=390;
  motion.open('pdf',trigger,buttonBox);
  assert.match(commands.at(-1).frames[0].transform,/translate\(0px,330px\)/);
  motion.close('pdf',trigger);
  assert.equal(workspace.children.at(-1).inert,true);
  assert.match(commands.at(-1).frames.at(-1).transform,/translate\(0px,330px\)/);
  motion.stop();
  assert.equal(workspace.children.at(-1).removed,true);
  assert.equal(commands.at(-1).cancelled,true);

  Object.assign(panelBox,{left:0,top:440,width:390,height:240});
  Object.assign(buttonBox,{left:12,top:720,width:195,height:40});
  motion.open('draw',trigger,buttonBox);
  assert.equal(commands.at(-1).frames[0].transform,'translate(12px,280px) scale(0.5,'+(40/240)+')');
  motion.stop();
  globalThis.matchMedia=()=>({matches:true});
  const count=commands.length;
  motion.open('draw',trigger,buttonBox);
  motion.close('draw',trigger);
  assert.equal(commands.length,count);
});
