import { WALLS } from './map.js';

export function initMaterialReview({ selectBoard }) {
  const route = new URL(window.location.href);
  if (route.searchParams.get('review') !== 'material') return;
  const app = document.getElementById('wall-app');
  if (app.hasAttribute('data-material-review')) return;

  const buildings = WALLS.filter(wall => wall.id !== 'main');
  const first = buildings.find(wall => wall.id === 'ryder');
  const order = [first, ...buildings.filter(wall => wall !== first)];
  if (!order.some(wall => wall.id === app.dataset.wall) && !selectBoard(first.id)) return;

  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('./material-review.css', import.meta.url).href;
  document.head.append(style);

  const bar = document.createElement('nav');
  bar.className = 'material-review';
  bar.lang = 'zh-CN';
  bar.setAttribute('aria-label', '逐面审阅墙面材质');

  const status = document.createElement('span');
  status.className = 'material-review-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const count = document.createElement('span');
  count.className = 'material-review-count';
  status.append(count);

  const previous = document.createElement('button');
  previous.type = 'button';
  previous.textContent = '上一个';
  const next = document.createElement('button');
  next.type = 'button';
  next.textContent = '下一个';
  const steps = document.createElement('span');
  steps.className = 'material-review-steps';
  steps.append(previous, next);
  bar.append(status, steps);
  document.getElementById('board-meta').append(bar);
  app.dataset.materialReview = '';

  let position = -1;
  const home = document.getElementById('board-home');

  function sync() {
    // The normal board picker, the review buttons, and Main Board share one selection state.
    const index = order.findIndex(wall => wall.id === app.dataset.wall);
    if (index < 0) {
      const url = new URL(window.location.href);
      url.searchParams.delete('review');
      url.searchParams.delete('wall');
      history.replaceState(history.state, '', url);
      home.href = url.pathname + url.search + url.hash;
      observer.disconnect();
      bar.remove();
      style.remove();
      delete app.dataset.materialReview;
      return;
    }
    const homeUrl = new URL(home.href);
    homeUrl.searchParams.delete('review');
    homeUrl.searchParams.delete('wall');
    home.href = homeUrl.pathname + homeUrl.search + homeUrl.hash;
    if (position === index) return;
    const active = document.activeElement;
    position = index;
    status.setAttribute('aria-label', order[index].title);
    count.textContent = (index + 1) + ' / ' + order.length;
    previous.disabled = index === 0;
    next.disabled = index === order.length - 1;
    if (active === previous && previous.disabled) next.focus({preventScroll:true});
    if (active === next && next.disabled) previous.focus({preventScroll:true});
  }

  function step(delta) {
    const destination = order[position + delta];
    if (destination && selectBoard(destination.id)) sync();
  }
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  bar.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    }
  });
  const observer = new MutationObserver(sync);
  observer.observe(app, {attributes:true, attributeFilter:['data-wall']});
  sync();
}
