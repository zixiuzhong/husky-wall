const frames = [...document.querySelectorAll('iframe')];
let state = 'wall';
function send(frame) {
  frame.contentWindow.postMessage({type:'neu-board-preview',state},location.origin);
}
const observer = new ResizeObserver(entries => {
  for (const {target,contentRect} of entries) target.style.setProperty('--preview-scale',contentRect.width/1100);
});
for (const frame of frames) observer.observe(frame.parentElement);
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.data?.type !== 'neu-board-ready') return;
  const frame = frames.find(item => item.contentWindow === event.source);
  if (frame) send(frame);
});
document.querySelectorAll('[data-state]').forEach(button => {
  button.onclick = () => {
    state=button.dataset.state;
    for (const other of document.querySelectorAll('[data-state]')) other.setAttribute('aria-pressed',String(other===button));
    frames.forEach(send);
  };
});
