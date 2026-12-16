import {BOTTLE_REQUIREMENTS} from './bottle-collection.js';
import {createBottlePreview, inkState} from './ink-vessel.js';

const names = {flask:'Studio Flask',well:'Inkwell',bulb:'Glass Orb',octopus:'Octopus',writing:'Typewriter',archive:'Book Spine'};
const uses = {draw:'drawings',text:'text posts',pdf:'uploads'};
const number = new Intl.NumberFormat('en-US');
const starter = {equipped:'flask',unlocked:['flask'],loginDays:1,usage:{}};
// Every piece is shown with the same sample, independently of the user's balance.
const sampleFill = inkState({remaining:45,capacity:100});

const icons = {
  lock:'<rect x="3.5" y="7.25" width="9" height="6.75" rx="1.5"/><path d="M5.4 7.25V5a2.6 2.6 0 0 1 5.2 0v2.25"/>',
  equipped:'<path d="m3.4 8 3.05 3.05 6.15-6.2"/>',
};
function icon(id) {
  return '<svg class="bottle-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">'+icons[id]+'</svg>';
}

function shelf(title, ids) {
  const choices=ids.map(id=>
    '<button type="button" class="bottle-choice" data-bottle="'+id+'" aria-pressed="false">'+
    '<span class="bottle-mini" aria-hidden="true"></span><span class="bottle-choice-label">'+names[id]+'</span>'+
    '<span class="bottle-choice-status" aria-hidden="true">'+icon('lock')+icon('equipped')+'</span></button>').join('');
  return '<fieldset class="bottle-shelf"><legend>'+title+'</legend><div class="bottle-choices">'+choices+'</div></fieldset>';
}

function unlockDetails(id, collection) {
  const {target,tool}=BOTTLE_REQUIREMENTS[id];
  if (!target) return {rule:''};
  if (tool) return {rule:'Spend '+number.format(target)+' Ink on '+uses[tool]+'.',
    value:Math.min(collection.usage[tool] || 0,target),target,unit:'Ink'};
  return {rule:'Visit the wall '+target+' days in a row.',
    value:Math.min(collection.loginDays,target),target,unit:'days'};
}

export function createBottleShelf({body,screen,getUser,request}) {
  let selected, owner, preview, choices=[];
  let thumbnails=[];
  const find=s=>body.querySelector(s);
  function dispose() {
    preview?.dispose();
    for (const thumbnail of thumbnails) thumbnail.dispose();
    thumbnails=[];
    choices=[];
    preview=null;
    owner=null;
  }
  function refresh() {
    const user=getUser();
    if (!user || user.id!==owner) return;
    const collection=user.bottles || starter;
    const unlocked=collection.unlocked.includes(selected), equipped=collection.equipped===selected;
    const details=unlockDetails(selected,collection);
    const status=equipped?'Equipped':unlocked?'Unlocked':'Locked';
    find('.bottle-hero').dataset.bottle=selected;
    find('.bottle-handle').setAttribute('aria-label','Tilt '+names[selected]+' preview');
    find('.bottle-detail-title').textContent=names[selected];
    const condition=find('.bottle-condition');
    condition.hidden=unlocked;
    condition.textContent=unlocked ? '' : details.rule;
    const progress=find('.bottle-progress');
    progress.hidden=unlocked;
    if (!unlocked) {
      const bar=find('.bottle-progress progress');
      bar.max=details.target;
      bar.value=details.value;
      const amount=number.format(details.value)+' / '+number.format(details.target)+' '+details.unit;
      bar.setAttribute('aria-valuetext',amount);
      find('.bottle-progress span').textContent=amount;
    }
    const use=find('[data-equip-bottle]');
    use.hidden=!unlocked || equipped;
    use.setAttribute('aria-label','Use '+names[selected]);
    const state=find('.bottle-state');
    state.textContent=status;
    state.dataset.state=status.toLowerCase();
    for (const choice of choices) {
      const id=choice.dataset.bottle;
      const availability=id===collection.equipped?'Equipped':collection.unlocked.includes(id)?'Unlocked':'Locked';
      choice.dataset.state=availability.toLowerCase();
      choice.tabIndex=id===selected?0:-1;
      choice.setAttribute('aria-pressed',String(id===selected));
      choice.setAttribute('aria-label',names[id]+', '+availability);
      if (id===selected && !unlocked) choice.setAttribute('aria-describedby','bottle-unlock-rule bottle-unlock-amount');
      else choice.removeAttribute('aria-describedby');
    }
    preview.setSkin(selected);
  }
  function select(choice, focus=false) {
    selected=choice.dataset.bottle;
    refresh();
    if (focus) choice.focus();
  }
  function navigate(event) {
    const index=choices.indexOf(event.target);
    if (index<0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const steps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-3,ArrowDown:3};
    let next;
    if (event.key==='Home') next=0;
    else if (event.key==='End') next=choices.length-1;
    else if (Object.hasOwn(steps,event.key)) next=(index+steps[event.key]+choices.length)%choices.length;
    else return;
    event.preventDefault();
    select(choices[next],true);
  }
  function show() {
    const user=getUser();
    if (!user) return;
    screen('bottles','Bottles',
      '<div class="bottle-collection"><figure class="bottle-hero"><div class="bottle-case">'+
      '<button type="button" class="bottle-handle"><span class="bottle-stage-preview" aria-hidden="true"></span></button></div></figure>'+
      '<div class="bottle-picker"><div class="bottle-details"><div class="bottle-identity">'+
      '<h3 class="bottle-detail-title"></h3><span class="bottle-state"></span></div><p class="bottle-condition" id="bottle-unlock-rule"></p>'+
      '<div class="bottle-progress" hidden><progress aria-label="Unlock progress"></progress><span id="bottle-unlock-amount"></span></div>'+
      '<button type="button" class="acct-btn acct-primary" data-equip-bottle hidden>Use bottle</button></div>'+
      '<div data-bottle-choice role="toolbar" aria-label="Preview a bottle">'+shelf('Everyday',['flask','well','bulb'])+
      shelf('Special editions',['octopus','writing','archive'])+'</div></div></div>');
    owner=user.id;
    selected=user.bottles?.equipped || 'flask';
    preview=createBottlePreview(find('.bottle-stage-preview'),selected,{interactive:true});
    preview(sampleFill);
    choices=Array.from(body.querySelectorAll('[data-bottle-choice] button'));
    for (const choice of choices) {
      const thumbnail=createBottlePreview(choice.querySelector('.bottle-mini'),choice.dataset.bottle,{interactive:false});
      thumbnail(sampleFill);
      thumbnails.push(thumbnail);
      choice.addEventListener('click',()=>select(choice));
    }
    find('[data-bottle-choice]').addEventListener('keydown',navigate);
    find('[data-equip-bottle]').addEventListener('click',()=>{
      if (getUser()?.id!==owner || !getUser()?.bottles?.unlocked.includes(selected)) return;
      void request('bottles/equip',{bottleId:selected,expectedMemberId:owner},()=>{
        refresh();
        // The account request releases its busy buttons after this callback.
        queueMicrotask(()=>find('[data-bottle-choice] [aria-pressed="true"]')?.focus({preventScroll:true}));
      });
    });
    refresh();
  }
  return {show,refresh,dispose};
}
