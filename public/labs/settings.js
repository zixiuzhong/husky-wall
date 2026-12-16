const names = {brushes:'Brushes',limits:'Ink limits',bottle:'Ink bottle'};
let publicRequest;

async function request(url, body) {
  const response = await fetch('/api/'+url, {
    credentials:'same-origin',cache:'no-store',
    ...(body ? {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)} : {})
  });
  const result = await response.json();
  if (!response.ok) {
    const error=new Error(result.error || 'Could not load wall settings.');
    error.status=response.status;
    throw error;
  }
  return result;
}

export async function getPublishedSettings(key,{fresh=false}={}) {
  if (!publicRequest || fresh) {
    const pending=request('labs/published').catch(error=>{
      if (publicRequest===pending) publicRequest=undefined;
      throw error;
    });
    publicRequest=pending;
  }
  return (await publicRequest).settings[key] ?? null;
}

export function labNav(header,key) {
  if (!header) return;
  header.innerHTML='<a class="lab-home" href="/"><img src="/art/neu-monogram.svg" alt="">Husky Wall</a><nav aria-label="Tuning pages"></nav>';
  const nav=header.querySelector('nav');
  for (const [id,label] of Object.entries(names)) {
    const link=document.createElement('a');
    link.textContent=label;
    link.href='/labs/'+id+'.html';
    if (id===key) link.setAttribute('aria-current','page');
    nav.append(link);
  }
}

function localDraft(key) {
  try { return JSON.parse(localStorage.getItem('husky.wall.lab.'+key)); }
  catch { return null; }
}

export async function mountLabSettings({key,defaults,normalize,read,write,container}) {
  if (!Object.hasOwn(names,key) || !container) return;
  labNav(document.querySelector('[data-lab-nav]'),key);
  container.classList.add('lab-actions');
  container.innerHTML='<div class="lab-action-row"></div><p class="lab-notice" role="status"></p>';
  const row=container.querySelector('.lab-action-row'), notice=container.querySelector('[role=status]');
  let revision=0, owner=false, accountKnown=false, busy=false, live=null;
  function action(label,run,primary=false) {
    const btn=document.createElement('button');
    btn.type='button';btn.textContent=label;
    if (primary) btn.className='lab-primary';
    btn.addEventListener('click',()=>{if(!busy)run();});
    row.append(btn);
  }
  function buttons() {
    row.replaceChildren();
    action(owner?'Save draft':'Save on this device',()=>save('draft'),!owner);
    if (owner) action('Apply to wall',()=>ask(false),true);
    action('Reset preview',()=>{write(normalize(structuredClone(defaults)));notice.textContent='Preview reset.';});
    if (owner && live!==null) action('Restore original on wall',()=>ask(true));
    if (!owner) {
      const link=document.createElement('a');
      link.href='/?wallAccount=profile';link.target='_blank';link.rel='noopener';
      link.textContent='Owner sign-in';row.append(link);
    }
  }
  function ask(restore) {
    row.replaceChildren();
    notice.textContent=restore?'Restore the original production settings?':'Apply this preview to all walls?';
    action(restore?'Restore original':'Yes, apply',()=>save('apply',restore),true);
    action('Cancel',()=>{notice.textContent='';buttons();});
  }
  async function save(mode,restore=false) {
    let value;
    try { value=restore ? null : normalize(read()); }
    catch (error) {notice.textContent=error.message;buttons();return;}
    if (!owner) {
      try {
        localStorage.setItem('husky.wall.lab.'+key,JSON.stringify(value));
        notice.textContent='Draft saved on this device.';
      } catch { notice.textContent='This browser could not save your draft.'; }
      return;
    }
    busy=true;row.querySelectorAll('button').forEach(b=>b.disabled=true);
    try {
      const result=await request('owner/labs/'+key,{action:mode,revision,value});
      revision=result.revision;live=result.published;publicRequest=undefined;
      if (restore) write(normalize(structuredClone(defaults)));
      notice.textContent=mode==='draft'?'Draft saved.':restore?'Original settings restored on the wall.':'Applied. Open the wall to see your settings.';
    } catch(error) { notice.textContent=error.message; }
    finally {busy=false;buttons();}
  }
  const local=localDraft(key);
  if (local) write(normalize(local));
  let edited=false;
  const detect=()=>{edited=true;};
  document.addEventListener('input',detect);
  async function identify(initial) {
    try {
      const {user}=await request('me');
      const isOwner=user?.isAdmin===true;
      if (!initial && accountKnown && isOwner===owner) return;
      if (isOwner) {
        const state=await request('owner/labs/'+key);
        revision=state.revision;live=state.published;
        const startingValue=state.draft ?? (revision===0 ? local : null) ?? live ?? defaults;
        if (!edited) write(normalize(startingValue));
        notice.textContent='Save privately or apply to the wall.';
      } else {
        if (initial && !local && !edited) {
          const settings=await getPublishedSettings(key);
          if (settings && !edited) write(normalize(settings));
        }
        notice.textContent='Your preview is private to this device.';
      }
      owner=isOwner;accountKnown=true;
    } catch {owner=false;accountKnown=false;notice.textContent='The wall is offline. You can still save on this device.';}
    buttons();
  }
  buttons();
  await identify(true);
  window.addEventListener('focus',()=>{if(!busy) void identify(false);});
}
