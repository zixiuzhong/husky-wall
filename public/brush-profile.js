import {normalizeBrushPreferences} from './brush-settings.js';

async function preferencesRequest(body) {
  const options={cache:'no-store',credentials:'same-origin'};
  if (body) Object.assign(options,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),keepalive:true});
  const response=await fetch('/api/me/brushes',options);
  if (!response.ok) throw Object.assign(new Error('Brush preferences unavailable'),{status:response.status});
  return response.json();
}
function storageGet(storage,key) {
  try { return JSON.parse(storage?.getItem(key)) || {}; } catch { return {}; }
}
function storageSet(storage,key,value) {
  try {
    if (Object.keys(value).length) storage?.setItem(key,JSON.stringify(value));
    else storage?.removeItem(key);
  } catch { /* Browsers can disable local storage. Signed-in saves still work. */ }
}

export function createBrushProfile({apply,status=()=>{},request=preferencesRequest,
  local=globalThis.localStorage,session=globalThis.sessionStorage,delay=220}={}) {
  const key=id=>'husky.wall.brush.'+(id ? 'pending.'+id : 'guest');
  let defaults, owner, timer, sequence=0, active=null;
  function publish(s) {
    if (s===active) apply(normalizeBrushPreferences({...s.saved,...s.pending},defaults));
  }
  function later(s,ms=delay) {
    if(s!==active) return;
    clearTimeout(timer);
    timer=setTimeout(()=>void sync(s),ms);
  }
  async function sync(s=active,refresh=false) {
    if (!s?.id || s!==active || s.busy) return;
    s.busy=true;
    try {
      if (refresh || s.revision===null) {
        const result=await request();
        if(s!==active || result.memberId!==s.id) return;
        s.saved=result.settings;
        s.revision=result.revision;
        publish(s);
      }
      if(!Object.keys(s.pending).length) { status(''); return; }
      const patch={...s.pending}, version=s.version;
      const settings=normalizeBrushPreferences({...s.saved,...patch},defaults);
      const result=await request({expectedMemberId:s.id,revision:s.revision,settings});
      if(s!==active || result.memberId!==s.id) return;
      s.saved=result.settings; s.revision=result.revision; s.failures=0;
      // A control may move again while its preceding value is being committed.
      for(const [k,v] of Object.entries(patch)) if(s.pending[k]===v) delete s.pending[k];
      storageSet(session,key(s.id),s.pending);
      publish(s);
      status('Saved to your account.');
      if(version!==s.version && Object.keys(s.pending).length) later(s,0);
    } catch(error) {
      if(s!==active) return;
      s.revision=null;
      if (error.status===401) { status('Sign in again to save your brushes.'); return; }
      if (!Object.keys(s.pending).length) { status('Could not load your brushes.'); return; }
      status(error.status===409 ? 'Syncing brush settings…' : 'Brush changes are waiting to sync.');
      later(s,Math.min(30000,(error.status===409 ? 180 : 1000)*2**Math.min(6,s.failures++)));
    } finally { s.busy=false; }
  }
  function setMember(id) {
    id=id || null;
    if(active && owner===id) return;
    clearTimeout(timer);
    owner=id;
    active={id,saved:id ? null : storageGet(local,key(null)),pending:id ? storageGet(session,key(id)) : {},
      revision:null,version:0,failures:0,busy:false};
    publish(active); status('');
    if(id) void sync(active);
  }
  function edit(patch) {
    const s=active;
    if (!s) return;
    if(s.id) {
      Object.assign(s.pending,patch);s.version=++sequence;
      storageSet(session,key(s.id),s.pending);
      status('Saving…'); later(s);
    } else {
      s.saved={...s.saved,...patch};storageSet(local,key(null),s.saved);
      status('Saved on this device.');
    }
    publish(s);
  }
  setMember(null);
  return {setMember,edit,setDefaults(value){defaults=value;publish(active);},
    refresh(){if(active.id)return sync(active,true);active.saved=storageGet(local,key(null));publish(active);},
    flush(){clearTimeout(timer);return sync(active);},
    destroy(){clearTimeout(timer);active=null;}};
}
