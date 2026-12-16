import {inkState,describeInk,createInkVessel} from '../ink-vessel.js';
import {bottleDefaults,normalizeBottleSettings} from './bottle-model.js';
import {createFluidBottle} from './bottle-view.js';
import {mountLabSettings} from './settings.js';

const byId=id=>document.getElementById(id);
const host=byId('bottle-model'),target=byId('bottle-touch');
let current=normalizeBottleSettings(bottleDefaults);
const view=createFluidBottle(host,current,{target});
const fallback=view?null:createInkVessel(host,'round');
const actions=byId('lab-actions');
const scenarios={
  available:[{capacity:50,remaining:38},0],
  draft:[{capacity:50,remaining:40},12],
  over:[{capacity:50,remaining:16},24],
  empty:[{capacity:50,remaining:0},0],
  unlimited:[{unlimited:true},0]
};
function wallet(){
  const state=inkState(...scenarios[byId('scenario').value]);
  if(view)view.state(state);else fallback(state);
  byId('wallet-reading').textContent=describeInk(state).replace(/^Ink tank\. /,'');
}
function set(value){
  current=normalizeBottleSettings(value);
  for(const key of ['scale','tilt','glass','viscosity','bubbles','pigment']) {
    byId(key).value=current[key];
    byId(key+'-reading').textContent=key==='tilt'?Math.round(current[key])+'°':
      key==='pigment'?current[key].toUpperCase():Math.round(current[key]*100)+'%';
  }
  byId('shapes').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.value===current.shape)));
  view?.settings(current);
}
for(const [id,label] of [['flask','Flask'],['well','Inkwell'],['bulb','Ball']]) {
  const button=document.createElement('button');
  button.type='button';button.value=id;button.textContent=label;
  button.onclick=()=>{set({...current,shape:id});button.dispatchEvent(new Event('input',{bubbles:true}));};
  byId('shapes').append(button);
}
for(const key of ['scale','tilt','glass','viscosity','bubbles','pigment']){
  byId(key).addEventListener('input',e=>{set({...current,[key]:key==='pigment'?e.target.value:e.target.valueAsNumber});});
  if(key==='viscosity'||key==='bubbles')byId(key).addEventListener('change',()=>view?.shake());
}
target.addEventListener('keydown',e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    e.preventDefault();set({...current,tilt:current.tilt+(e.key==='ArrowLeft'?1:-1)});
    target.dispatchEvent(new Event('input',{bubbles:true}));
  }
});
byId('shake').addEventListener('click',()=>view?.shake());
byId('scenario').addEventListener('change',wallet);
set(current);wallet();
await mountLabSettings({key:'bottle',defaults:bottleDefaults,normalize:normalizeBottleSettings,read:()=>current,write:set,container:actions});
