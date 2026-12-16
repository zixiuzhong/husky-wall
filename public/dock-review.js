const byId = id => document.getElementById(id);
const frame = byId('stage');
const types = ['round','editorial','mono'];
const ratios = ['equal','lower'];
const layouts = [...document.querySelectorAll('[data-layout]')];
const wallLabels = ['居中并排','票根斜插','哈士奇探身'];
const teamLabels = ['弧形错落','前后叠放','高低斜排'];
const state = {layout:'tuck',size:5,type:'round',ratio:'equal'};
const select = (value, choices, fallback = choices[0]) => choices.includes(value) ? value : fallback;

function restore() {
  const query = new URLSearchParams(location.search);
  state.layout = select(query.get('dock'),layouts.map(button => button.dataset.layout),'tuck');
  state.size = select(Number(query.get('dockSample')),[1,2,3,4,5],5);
  state.type = select(query.get('inkType'),types);
  state.ratio = select(query.get('inkRatio'),ratios);
}
function update({historyEntry = false} = {}) {
  const query = new URLSearchParams({dock:state.layout,dockSample:state.size,inkType:state.type,inkRatio:state.ratio});
  byId('full').href = '/?'+query;
  byId('tanks').href = '/?'+query+'&teamView=tanks';
  if (historyEntry) history.replaceState(null,'',location.pathname+'?'+query);
  for (const [index,button] of layouts.entries()) {
    button.setAttribute('aria-pressed',String(button.dataset.layout === state.layout));
    button.querySelector('span').textContent = (state.size > 1 ? teamLabels : wallLabels)[index];
  }
  byId('size').value = state.size;
  byId('type').value = state.type;
  byId('ratio').value = state.ratio;
  frame.contentWindow?.postMessage({type:'husky-dock-preview',layout:state.layout,size:state.size,inkType:state.type,inkRatio:state.ratio},location.origin);
}
for (const button of layouts) button.addEventListener('click',() => {
  state.layout = button.dataset.layout;
  update({historyEntry:true});
});
for (const key of ['size','type','ratio']) byId(key).addEventListener('change',event => {
  state[key] = key === 'size' ? Number(event.target.value) : event.target.value;
  update({historyEntry:true});
});
window.addEventListener('message',event => {
  if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
  if (event.data?.type === 'husky-dock-ready') update();
  if (event.data?.type === 'husky-tank-layout' && layouts.some(button => button.dataset.layout === event.data.layout)) {
    state.layout = event.data.layout;
    update({historyEntry:true});
  }
});
window.addEventListener('popstate',() => {restore();update();});
restore();
update();
