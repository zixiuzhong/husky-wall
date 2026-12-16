import {createPublishedLayer} from '../editor.js';
import {WALLS} from '../map.js';

const titles = new Map(WALLS.map(wall => [wall.id, wall.title]));

export function createWallReplay(container) {
  const scene = document.createElement('div');
  scene.id = 'wall-app';
  scene.className = 'replay-scene';
  scene.innerHTML = `
    <div class="wall-canvas"><div class="wbe-permanent" inert></div></div>
    <div class="replay-sign"><span>Northeastern</span><strong></strong></div>
    <div class="replay-selection" hidden></div>`;
  const canvas = scene.querySelector('.wall-canvas');
  const heading = scene.querySelector('strong');
  const selection = scene.querySelector('.replay-selection');
  const layer = createPublishedLayer({
    board: canvas, permanent: canvas.querySelector('.wbe-permanent'), readOnly: true
  });
  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth && canvas.clientHeight) {
      layer.redraw();
      placeSelection();
    }
  });
  let selected = null;

  // Outline the selected post without lifting it above newer artwork.
  function placeSelection() {
    selection.hidden = !selected;
    if (!selected) return;
    const {left,top,width,height,transform} = selected.node.style;
    Object.assign(selection.style, {left,top,width,height,transform});
  }

  function fontsReady() { layer.redraw(true); }

  function render({board, posts, focusId}) {
    if (!scene.parentNode) {
      container.append(scene);
      observer.observe(canvas);
      document.fonts?.addEventListener('loadingdone', fontsReady);
    }
    if (scene.dataset.wall !== board) {
      scene.dataset.wall = board;
      heading.textContent = titles.get(board) || 'Main Board';
    }
    layer.setPosts(posts);
    selected = focusId ? layer.visiblePosts.get(String(focusId)) : null;
    placeSelection();
  }

  function clear() {
    observer.disconnect();
    document.fonts?.removeEventListener('loadingdone', fontsReady);
    selected = null;
    selection.hidden = true;
    layer.dispose();
    scene.remove();
  }

  return {render,clear};
}
