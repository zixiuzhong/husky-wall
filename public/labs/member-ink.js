const format=new Intl.NumberFormat('en-US');
const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
const exact=n=>format.format(n);
const short=n=>n>=10000 ? compact.format(n) : exact(n);

// Keep ordinary allowances proportional. Reserve the last 40% of the scale
// for larger limits; the same capacity always has the same width on every page.
export function inkLength(capacity) {
  if (capacity<=100) return .6*capacity;
  return 100-40*(100/capacity)**.6;
}
function node(tag,cls,text) {
  const item=document.createElement(tag);
  if(cls)item.className=cls;
  if(text!==undefined)item.textContent=text;
  return item;
}
function isUnlimited(m) {return m.unlimited || m.mode==='unlimited';}
function meter(m) {
  const bar=node('span','ink-track');
  bar.setAttribute('aria-hidden','true');
  if(isUnlimited(m)) {
    bar.classList.add('is-unlimited');bar.textContent='∞';
    return bar;
  }
  if(m.capacity===0)bar.classList.add('is-empty');
  bar.style.setProperty('--length',inkLength(m.capacity)+'%');
  const fill=node('span','ink-fill');
  fill.style.width=(m.capacity ? Math.min(1,Math.max(0,m.remaining/m.capacity))*100 : 0)+'%';
  bar.append(fill);
  return bar;
}
function scope(m,adminId) {
  return [m.id===adminId?'Administrator':'',m.sharing==='team'?'Team member':m.sharing==='pair'?'Shared pair':''].filter(Boolean).join(' · ');
}
export function inkCapsule(m,adminId,onOpen) {
  const button=node('button','member-ink-button'),unlimited=isUnlimited(m);
  button.type='button';button.dataset.inkMember=m.id;button.setAttribute('aria-haspopup','dialog');
  const label=unlimited?'Unlimited Ink':exact(m.remaining)+' of '+exact(m.capacity)+' Ink available';
  const description=label+' · '+exact(m.used)+' spent today';
  button.setAttribute('aria-label','Manage personal Ink for '+m.name+'. '+description);
  button.title=description;
  const summary=node('span','ink-values');
  summary.append(node('strong','',unlimited?'Unlimited':short(m.remaining)),node('span','',unlimited?'': ' / '+short(m.capacity)));
  // Pencil remains visible on touch devices so the meter reads as a control.
  const pencil=document.createElementNS('http://www.w3.org/2000/svg','svg');
  pencil.setAttribute('viewBox','0 0 20 20');pencil.setAttribute('aria-hidden','true');pencil.setAttribute('class','ink-pencil');
  const path=document.createElementNS('http://www.w3.org/2000/svg','path');
  path.setAttribute('d','m4 13 8.8-8.8a1.6 1.6 0 0 1 2.3 0l.7.7a1.6 1.6 0 0 1 0 2.3L7 16l-3.8.8zM11.5 5.5l3 3');
  pencil.append(path);summary.append(pencil);
  const kind=scope(m,adminId);
  button.append(summary,meter(m),node('small','ink-cell-note',short(m.used)+' spent today'+(kind?' · '+kind:'')));
  button.onclick=()=>onOpen(m.id);
  return button;
}

function whole(value,min) {
  const raw=String(value??'').trim();
  if(!/^\d+$/.test(raw))return null;
  const number=Number(raw);
  return Number.isSafeInteger(number)&&number>=min ? number : null;
}

export function createMemberInkDialog({api,owner,onChanged=()=>{},onReturn=()=>{}}) {
  const el=id=>document.getElementById(id);
  const dialog=el('member-ink'),cap=el('ink-cap'),amount=el('ink-amount');
  let view=null;
  const visible=v=>Boolean(v && view===v && dialog.open && v.admin===owner());
  function controls(v) {
    const m=v.member,locked=!m || v.busy || v.stale || Boolean(v.attempt);
    const unlimited=m && isUnlimited(m),full=m && m.remaining===m.capacity;
    const target=whole(cap.value,0),delta=whole(amount.value,1);
    cap.disabled=locked;amount.disabled=locked || unlimited;
    el('ink-reset').disabled=locked || unlimited || full;
    el('ink-save-cap').disabled=locked || target===null || (m.recurringCap===target && !unlimited);
    el('ink-default-cap').disabled=locked || (m.recurringCap==null && !unlimited);
    el('ink-add').disabled=locked || unlimited || delta===null || !Number.isSafeInteger(m.capacity+delta);
    el('ink-deduct').disabled=locked || unlimited || delta===null || delta>m.remaining;
    const invalid=amount.value!=='' && delta===null;
    el('ink-amount-help').textContent=invalid?'Enter a positive whole number.':
      !locked && !unlimited && delta!==null && delta>m.remaining?'Available to deduct: '+exact(m.remaining)+' Ink.':
      'Adding raises today’s capacity. Deducting lowers today’s balance.';
    el('ink-retry').hidden=!v.stale;
    el('ink-repeat').hidden=!v.attempt || v.busy || v.stale;
  }
  function paint(v) {
    const m=v.member,unlimited=isUnlimited(m);
    el('ink-member').textContent=m.name;
    el('ink-member-id').textContent=[m.id.slice(0,8).toUpperCase(),scope(m,v.admin)].filter(Boolean).join(' · ');
    el('ink-available').textContent=unlimited?'Unlimited':exact(m.remaining);
    el('ink-capacity').textContent=unlimited?'Unlimited':exact(m.capacity);
    el('ink-used').textContent=exact(m.used);
    el('ink-balance').replaceChildren(meter(m));
    el('ink-key').hidden=unlimited;
    el('ink-unavailable').textContent=unlimited?'':exact(m.capacity-m.remaining)+' used or deducted';
    const privateOwner=m.id===v.admin && m.mode!=='standard';
    el('ink-effect').textContent=privateOwner?(m.sharing==='team'?'Administrator Ink uses a private allowance. The Ink Team spends from its shared tank.':'Private administrator allowance.') :
      m.sharing==='team'?'Changes apply to the personal balance this member uses outside the Ink Team.':
      m.sharing==='pair'?'Both members of the shared pair can spend this personal balance.':
      '';
    cap.value=m.recurringCap==null?'':String(m.recurringCap);
    cap.placeholder=unlimited?'Unlimited':m.recurringCap==null?'Campus default':'Enter a limit';
    el('ink-cap-help').textContent=m.id===v.admin
      ? 'A saved limit sets a private administrator allowance. Use campus default for the standard member rules.'
      : m.sharing==='team'?'Check-ins and tickets add to this base. The current team uses the new base next Boston day.':
        'Repeats each Boston day. Check-ins and tickets add to this base.';
    el('ink-default-cap').hidden=m.recurringCap==null && !unlimited;
    el('ink-refresh-help').textContent=unlimited?'Unlimited balance.':m.remaining===m.capacity?'Already full.':
      'Restore '+exact(m.capacity-m.remaining)+' Ink, up to '+exact(m.capacity)+'.';
    amount.value='';
    el('ink-content').hidden=false;controls(v);
  }
  function close() {
    view=null;
    if(dialog.open)dialog.close();
    cap.value=amount.value='';
    el('ink-content').hidden=true;
    for(const key of ['ink-member','ink-member-id','ink-available','ink-capacity','ink-used','ink-balance','ink-unavailable','ink-status','ink-effect'])
      el(key).replaceChildren();
  }
  async function show(id) {
    const v=view={admin:owner(),id,member:null,attempt:null,busy:false,stale:false};
    if(!v.admin)return;
    el('ink-content').hidden=true;
    el('ink-retry').hidden=el('ink-repeat').hidden=true;
    el('ink-member').textContent='Personal Ink';el('ink-member-id').textContent='';
    el('ink-status').textContent='Loading balance…';
    if(!dialog.open)dialog.showModal();
    try {
      const {member}=await api('owner/member-ink?member='+encodeURIComponent(id));
      if(!visible(v))return;
      if(member?.id!==id)throw new Error('Reload to verify this member’s balance.');
      v.member=member;el('ink-status').textContent='';paint(v);
    } catch(error) {
      if(!visible(v))return;
      v.stale=true;el('ink-status').textContent=error.message;el('ink-retry').hidden=false;
    }
  }
  async function submit(v) {
    if(!visible(v) || v.busy || !v.attempt || v.stale)return;
    const request=v.attempt;
    v.busy=true;el('ink-status').textContent='Saving…';controls(v);
    try {
      const {member}=await api('owner/member-ink',request);
      if(member?.id!==v.id)throw new Error('Could not verify the saved balance.');
      if(v.admin===owner())onChanged(member);
      if(!visible(v))return;
      v.attempt=null;v.member=member;paint(v);
      const messages={'set-cap':request.cap===null?'Campus default restored.':'Daily base limit saved.',
        refill:'Ink refreshed.',add:exact(request.amount??0)+' Ink added.',deduct:exact(request.amount??0)+' Ink deducted.'};
      const total=request.action==='set-cap' && !isUnlimited(member) ? ' Today’s capacity is '+exact(member.capacity)+' Ink.' : '';
      el('ink-status').textContent=messages[request.action]+total;
    } catch(error) {
      if(!visible(v))return;
      el('ink-status').textContent=error.message || 'Could not save the change.';
      if(error.status===409){v.stale=true;v.attempt=null;}
      else if(error.status>=400 && error.status<500)v.attempt=null;
      // An uncertain network response can only retry the identical request ID.
    } finally {v.busy=false;if(visible(v))controls(v);}
  }
  function change(action,extra={}) {
    const v=view;
    if(!visible(v) || !v.member || v.busy || v.stale || v.attempt)return;
    v.attempt={action,...extra,expectedMemberId:v.admin,memberId:v.id,revision:v.member.revision,day:v.member.day,requestId:crypto.randomUUID()};
    return submit(v);
  }
  function run(button,action,values) {
    return event=>{event?.preventDefault();if(!el(button).disabled)return change(action,values?.());};
  }
  cap.oninput=amount.oninput=()=>{if(visible(view))controls(view);};
  el('ink-cap-form').onsubmit=run('ink-save-cap','set-cap',()=>({cap:whole(cap.value,0)}));
  el('ink-default-cap').onclick=run('ink-default-cap','set-cap',()=>({cap:null}));
  el('ink-reset').onclick=run('ink-reset','refill');
  el('ink-add').onclick=run('ink-add','add',()=>({amount:whole(amount.value,1)}));
  el('ink-deduct').onclick=run('ink-deduct','deduct',()=>({amount:whole(amount.value,1)}));
  el('ink-repeat').onclick=()=>{if(view)return submit(view);};
  el('ink-retry').onclick=()=>{if(view)return show(view.id);};
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if(dialog.open || !view)return;
    const {id,admin}=view;
    close();
    if(admin===owner())onReturn(id);
  };
  return {show,close};
}
