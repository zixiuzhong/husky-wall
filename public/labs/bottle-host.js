import {settingsForSkin} from './bottle-model.js';
import {createFluidBottle} from './bottle-view.js';
import {getPublishedSettings} from './settings.js';
import {updateTeamBottleRecipe} from './team-bottle.js';

// The wall and its modal share one live owner bottle. Each host retains
// its inexpensive resting picture while another surface owns the renderer.
const controllers=new WeakMap();

function bottleController(doc) {
  const win=doc.defaultView, entries=new Set(), listeners=new win.AbortController();
  const events={signal:listeners.signal};
  let active=null, fluid=null, recipe, generation=0;
  const resize=win.ResizeObserver ? new win.ResizeObserver(sync) : null;
  const dialogs=win.MutationObserver ? new win.MutationObserver(sync) : null;
  dialogs?.observe(doc.documentElement,{attributes:true,attributeFilter:['open'],subtree:true});
  doc.addEventListener('toggle',sync,{...events,capture:true});
  doc.addEventListener('visibilitychange',sync,events);
  if (!resize) win.addEventListener('resize',sync,events);
  win.addEventListener('focus',()=>void loadSettings(true),events);
  async function loadSettings(fresh) {
    const request=++generation;
    try {
      const next=await getPublishedSettings('bottle',{fresh});
      if (request!==generation || listeners.signal.aborted) return;
      recipe=next;if (active) fluid.settings(settingsForSkin(next,active.skin));updateTeamBottleRecipe(doc,next);
    } catch { /* Continue with the current recipe offline. */ }
  }
  void loadSettings(false);

  function rest() {
    if (!active) return;
    fluid.dispose();
    const entry=active;
    active=null;fluid=null;
    entry.host.dataset.vessel=entry.vessel;
    entry.host.replaceChildren(...entry.nodes);
    entry.nodes=null;
    if (entry.host.isConnected && entry.state) entry.paintStatic(entry.state);
  }
  function sync() {
    if (doc.hidden) {rest();return;}
    const modal=doc.activeElement?.closest('dialog[open]') || Array.from(doc.querySelectorAll('dialog[open]')).at(-1) || null;
    const next=Array.from(entries).reverse().find(entry=>entry.enabled && !entry.failed && entry.state &&
      entry.host.isConnected && entry.host.closest('dialog')===modal && entry.host.clientWidth && entry.host.clientHeight);
    if (next===active || (!next && !active)) return;
    rest();
    if (!next) return;
    const host=next.host;
    next.vessel=host.dataset.vessel;next.nodes=Array.from(host.childNodes);
    try {
      fluid=createFluidBottle(host,settingsForSkin(recipe,next.skin),{target:host.closest('button')||host,initialState:next.state,
        onFailure(){next.failed=true;sync();}});
    } catch {fluid=null;}
    if (fluid) {
      active=next;
      fluid.state(next.state);
    } else {
      next.failed=true;host.dataset.vessel=next.vessel;
      host.replaceChildren(...next.nodes);next.nodes=null;next.paintStatic(next.state);
    }
  }
  function mount(host,paintStatic,skin) {
    const entry={host,paintStatic,skin,enabled:true,state:null,failed:false};
    entries.add(entry);resize?.observe(host);
    function paint(state) {
      if (!entries.has(entry)) return;
      entry.state=state;
      if (active===entry) fluid.state(state);
      else {paintStatic(state);sync();}
    }
    paint.setActive=on=>{if(entry.enabled!==on){entry.enabled=on;sync();}};
    paint.dispose=()=>{
      if (!entries.delete(entry)) return;
      paintStatic.dispose?.();
      resize?.unobserve(host);sync();
      if (entries.size===0) {
        resize?.disconnect();dialogs?.disconnect();listeners.abort();controllers.delete(doc);
      }
    };
    return paint;
  }
  return {mount};
}

export function mountLiveBottle(host,paintStatic,skin=null) {
  const doc=host.ownerDocument;
  if (!doc?.defaultView?.requestAnimationFrame || !host.closest) return paintStatic;
  if (!controllers.has(doc)) controllers.set(doc,bottleController(doc));
  return controllers.get(doc).mount(host,paintStatic,skin);
}
