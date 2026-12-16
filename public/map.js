import { lawns, plate, solids, streets } from './map-data.js';

function campusWall(id, building, short, family) {
  return { id, name: building, short, building, title: building + ' Board', family };
}

export const WALLS = [
  { id: 'main', name: 'NEU Board', short: 'NEU Board', title: 'Main Board', building: 'Northeastern University', family: 'main' },
  campusWall('snell', 'Snell Library', 'Snell', 'academic'),
  campusWall('exp', 'EXP', 'EXP', 'creative'),
  campusWall('isec', 'ISEC', 'ISEC', 'academic'),
  campusWall('ryder', 'Ryder Hall', 'Ryder', 'creative'),
  campusWall('iv', 'International Village', 'IV', 'residential'),
  campusWall('east-village', 'East Village', 'East Village', 'residential'),
  campusWall('west-village', 'West Village', 'West Village', 'residential'),
  campusWall('stetson-speare', 'Stetson & Speare', 'Stetson / Speare', 'residential'),
  campusWall('csc', 'Curry Student Center', 'Curry', 'community'),
  campusWall('engineering', 'Snell & Egan', 'Snell / Egan', 'academic'),
  campusWall('richards', 'Richards Hall', 'Richards', 'community'),
  campusWall('marino', 'Marino Center', 'Marino', 'community'),
  campusWall('ell', 'Ell Hall', 'Ell', 'community'),
  campusWall('shillman', 'Shillman Hall', 'Shillman', 'academic'),
  campusWall('dodge', 'Dodge Hall', 'Dodge', 'academic'),
];

const wallById = new Map(WALLS.map(wall => [wall.id, wall]));
const home = { azimuth: .24, elevation: .99 };
const restPitch = .53;
const openPitch = .72;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const xy = ([x, y]) => x.toFixed(1) + ',' + y.toFixed(1);

function makeSolid(id, key, height, x, z, rings) {
  const sides = rings.flatMap(ring => ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz) || 1;
    return { a, b, nx: dz / length, nz: -dx / length };
  }));
  return { id, key, height, x, z, rings, sides };
}
const buildings = solids.map(row => makeSolid(...row));
function wallLabel(wall) {
  return wall.title === wall.building + ' Board' ? wall.title : wall.title + ', ' + wall.building;
}
const ground = makeSolid('main', 'plate', 16, 0, 0, [plate]);

// A light screen of window bands stays on the projected facade as the atlas turns.
function facadeLines(a, b, height, point) {
  const length = Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (length < 11 || height < 12) return '';
  const bands = [];
  for (let h = 5; h < height - 3; h += 6) bands.push('M' + xy(point(a, h)) + 'L' + xy(point(b, h)));
  return bands.join('');
}

function mapAnnotation(id, target, labelPoint, rightAligned) {
  const text = wallById.get(id).building;
  const [x, y] = labelPoint;
  const end = rightAligned ? x - 6 : x + 6;
  const elbow = rightAligned ? end - 18 : end + 18;
  return '<g class="cm-annotation"><path d="M' + xy(target) + 'L' + xy([elbow,y + 5]) + 'H' + end.toFixed(1) +
    '"/><circle cx="' + target[0].toFixed(1) + '" cy="' + target[1].toFixed(1) + '" r="3"/><text x="' + x.toFixed(1) +
    '" y="' + y.toFixed(1) + '" text-anchor="' + (rightAligned ? 'end' : 'start') + '">' + text + '</text></g>';
}

function projectCampus({ azimuth, elevation }, printId) {
  const sa = Math.sin(azimuth), ca = Math.cos(azimuth);
  const se = Math.sin(elevation), ce = Math.cos(elevation);
  // Right and screen-down are the two orthogonal axes of the reference's camera.
  const point = ([x, z], h = 0) => [ca * x - sa * z, (sa * x + ca * z) * se - h * ce];
  const distance = (x, z) => sa * x + ca * z;
  const outline = (ring, h = 0) => 'M' + ring.map(p => xy(point(p, h))).join(' ') + 'Z';
  function walls(solid, bottom, top) {
    return solid.sides.filter(side => side.nx * sa + side.nz * ca > .004)
      .sort((s, t) => distance(s.a[0] + s.b[0] - t.a[0] - t.b[0], s.a[1] + s.b[1] - t.a[1] - t.b[1]))
      .map(({ a, b, nx, nz }) => {
        const shade = nx * -.65 + nz * .5 > .06 ? 'light' : 'dark';
        const windows = printId && solid.id ? facadeLines(a, b, top, point) : '';
        return '<path class="cm-side cm-side-' + shade + '" d="M' +
          [point(a, top), point(b, top), point(b, bottom), point(a, bottom)].map(xy).join(' ') + 'Z"/>' +
          (windows ? '<path class="cm-windows" d="' + windows + '"/>' : '');
      }).join('');
  }
  const projectedPlate = plate.flatMap(p => [point(p, -16), point(p)]);
  const groupBounds = new Map();
  const ordered = buildings.slice().sort((a, b) => distance(a.x - b.x, a.z - b.z));
  const pieces = ordered.map(solid => {
    const d = solid.rings.map(ring => outline(ring, solid.height)).join('');
    if (solid.id) {
      // One projected anchor for the whole wall, including schools or residences spread across buildings.
      const bounds = groupBounds.get(solid.id) || { left: Infinity, right: -Infinity, top: Infinity };
      for (const vertex of solid.rings[0]) {
        const [x, y] = point(vertex, solid.height);
        bounds.left = Math.min(bounds.left, x);
        bounds.right = Math.max(bounds.right, x);
        bounds.top = Math.min(bounds.top, y);
      }
      groupBounds.set(solid.id, bounds);
    }
    const tag = solid.id
      ? 'class="cm-building" data-family="' + wallById.get(solid.id).family + '" data-campus-wall="' + solid.id +
        '" data-facility="' + solid.key + '"'
      : 'class="cm-context-building"';
    return '<g ' + tag + '>' + walls(solid, 0, solid.height) +
      '<path class="cm-roof" fill-rule="evenodd" d="' + d + '"/></g>';
  }).join('');
  const xs = projectedPlate.map(p => p[0]), ys = projectedPlate.map(p => p[1]);
  const left = Math.min(...xs) - 16, top = Math.min(...ys) - 39;
  const width = Math.max(...xs) - left + 16, height = Math.max(...ys) - top + 14;
  const labelPoints = new Map([...groupBounds].map(([id, bounds]) =>
    [id, [(bounds.left + bounds.right) / 2, bounds.top - 7]]));
  labelPoints.set('main', [left + width / 2, top + 26]);
  const perimeter = outline(plate);
  const streetPaths = streets.map(line => 'M' + line.map(p => xy(point(p))).join(' ')).join('');
  const screen = printId ? '<defs><pattern id="' + printId + '" width="4.8" height="4.8" patternUnits="userSpaceOnUse">' +
    '<circle class="cm-screen-dot" cx="1.3" cy="1.3" r=".95"/></pattern></defs>' : '';
  const lawnPath = lawns.map(ring => outline(ring)).join('');
  const annotations = printId ? [
    mapAnnotation('west-village', labelPoints.get('west-village'), [left + width * .023, top + height * .2], false),
    mapAnnotation('snell', labelPoints.get('snell'), [left + width * .974, top + height * .73], true),
  ].join('') : '';
  const scene = screen + '<g class="cm-plinth" data-campus-wall="main">' + walls(ground, -16, 0) +
    '<path class="cm-ground" d="' + perimeter + '"/><path class="cm-perimeter" d="' + perimeter +
    '"/><path class="cm-perimeter-hit" d="' + perimeter + '"/></g>' +
    '<path class="cm-lawns" d="' + lawnPath + '"/>' +
    (printId ? '<path class="cm-screen" fill="url(#' + printId + ')" d="' + lawnPath + '"/>' : '') +
    '<path class="cm-streets" d="' + streetPaths + '"/>' + pieces + annotations;
  return { scene, labelPoints, left, top, width, height };
}

// The viewport moves over one sheet. Marks stay in their original board units,
// including parts of rotated PDFs that cross the closed view's cropping edges.
export function wallOverview(viewport, wall, marks) {
  const cx=wall.width/2,cy=wall.height/2;
  let halfWidth=cx+wall.width*.045,halfHeight=cy;
  for(const mark of marks){
    halfWidth=Math.max(halfWidth,cx-mark.left+8,mark.right-cx+8);
    if(mark.top<0 || mark.bottom>wall.height){
      halfHeight=Math.max(halfHeight,cy-mark.top+8,mark.bottom-cy+8);
    }
  }
  const scale=Math.min(1,viewport.width/(2*halfWidth),viewport.height/(2*halfHeight));
  return {
    x:viewport.left+viewport.width/2-wall.left-cx,
    y:viewport.top+viewport.height/2-wall.top-cy,
    scale,
    bleedX:Math.ceil(Math.max(viewport.width/2,viewport.width/(2*scale)-cx+4)),
    bleedY:Math.ceil(Math.max(viewport.height/2,viewport.height/(2*scale)-cy+4))
  };
}

let instance = 0;
export function createCampusMap({ trigger, onSelect, onToggle = () => {}, current = 'main' }) {
  const print = document.documentElement.dataset.design === 'press';
  const anchor = document.createElement('div');
  anchor.className = 'cm-anchor';
  const originalParent = trigger.parentElement;
  const originalNext = trigger.nextSibling;
  const canvas = print ? originalParent.querySelector('#wall-canvas') : null;
  const workspace = originalParent.closest('#wall-app');
  const side=workspace.querySelector('.wall-side'), plane=side.querySelector('.wall-plane');
  const sheetTitle=plane.querySelector('[data-sheet-title]');
  if (canvas) canvas.append(anchor); else trigger.before(anchor);
  anchor.append(trigger);
  trigger.classList.add('map-dock');
  const selector = document.createElement('div');
  selector.id = 'campus-map-' + (++instance);
  selector.className = 'cm-selector';
  selector.tabIndex = -1;
  selector.setAttribute('role', 'listbox');
  selector.setAttribute('aria-label', 'Campus map. Select a building with arrow keys and Enter. Use Shift and arrows to rotate. Escape to close.');
  const pickerTrigger = print ? document.getElementById('browse-walls') : null;
  pickerTrigger?.setAttribute('aria-controls', selector.id);
  trigger.setAttribute('aria-controls', selector.id);
  trigger.setAttribute('aria-haspopup', 'listbox');
  pickerTrigger?.setAttribute('aria-haspopup','listbox');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('cm-figure');
  svg.setAttribute('preserveAspectRatio', print ? 'xMidYMid meet' : 'xMidYMax meet');
  svg.setAttribute('aria-hidden', 'true');
  const label = document.createElement('div');
  label.className = 'cm-label';
  label.hidden = true;
  label.setAttribute('aria-hidden', 'true');
  const labelTitle = document.createElement('strong');
  const labelBuilding = document.createElement('span');
  label.append(labelTitle, labelBuilding);
  const options = document.createElement('div');
  options.className = 'cm-accessible-options';
  for (const wall of WALLS) {
    const option = document.createElement('span');
    option.id = selector.id + '-' + wall.id;
    option.setAttribute('role','option');
    option.dataset.campusWall=wall.id;
    option.textContent = wallLabel(wall);
    options.append(option);
  }
  selector.append(svg, label, options);
  anchor.append(selector);
  let keyboardWall = null;
  const camera = { azimuth: home.azimuth, elevation: print ? .66 : restPitch };
  let selected = wallById.has(current) ? current : 'main';
  let expanded = false, busy = false, frame = 0, model, gesture = null;
  let cameraMoved = false;
  let hovered = null, shown = null, ignoreClickBefore = 0, returnFocus = trigger;
  const listeners = new AbortController();
  const events = { signal: listeners.signal };

  function frameWall() {
    const viewport=workspace.getBoundingClientRect(),wall=side.getBoundingClientRect();
    if(!wall.width || !wall.height || !viewport.width || !viewport.height)return;
    // Use local coordinates even when resizing or reopening during an animation.
    const projected=plane.getBoundingClientRect(),screenScale=projected.width/wall.width;
    if(!screenScale)return;
    const marks=Array.from(plane.querySelectorAll('.wbe-post,.wbe-draft:not([hidden])'),node=>{
      const b=node.getBoundingClientRect();
      return {left:(b.left-projected.left)/screenScale,right:(b.right-projected.left)/screenScale,
        top:(b.top-projected.top)/screenScale,bottom:(b.bottom-projected.top)/screenScale};
    });
    const view=wallOverview(viewport,wall,marks);
    plane.style.setProperty('--sheet-x',view.x+'px');
    plane.style.setProperty('--sheet-y',view.y+'px');
    plane.style.setProperty('--sheet-fit',String(view.scale));
    plane.style.setProperty('--sheet-bleed-x',view.bleedX+'px');
    plane.style.setProperty('--sheet-bleed-y',view.bleedY+'px');
  }
  let mapMotion=null;
  function mapBounds() {
    return svg.querySelector('.cm-ground')?.getBoundingClientRect();
  }
  function animateMap(from) {
    mapMotion?.cancel();
    if(!from?.width || !svg.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const to=mapBounds();
    if(!to?.width)return;
    const bounds=svg.getBoundingClientRect(), scale=from.width/to.width;
    const x=from.left-bounds.left-scale*(to.left-bounds.left);
    const y=from.top-bounds.top-scale*(to.top-bounds.top);
    mapMotion=svg.animate([
      {transform:'translate('+x+'px,'+y+'px) scale('+scale+')'},
      {transform:'none'}
    ],{duration:330,easing:'cubic-bezier(.22,.76,.22,1)'});
  }
  function fitCamera() {
    const width = svg.clientWidth, height = svg.clientHeight;
    if (!print || !width || !height) return;
    const ratio = width / height;
    // In a tall frame, look along the longer campus axis from higher up.
    const portrait = ratio < 1;
    camera.azimuth = portrait ? -.55 : home.azimuth;
    const footprint = portrait ? .86 : 1.03;
    camera.elevation = clamp(Math.asin(Math.min(.95, footprint / ratio)) - .045, .45, 1.2);
  }
  function placeLabel() {
    if (!shown || label.hidden) return;
    const [x, y] = model.labelPoints.get(shown);
    const width = svg.clientWidth, height = svg.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(width / model.width, height / model.height);
    const px = (width - model.width * scale) / 2 + (x - model.left) * scale;
    const py = (height - model.height * scale) * (expanded || print ? .5 : 1) + (y - model.top) * scale;
    const half = Math.min(width / 2, label.offsetWidth / 2);
    const offset = print ? svg.getBoundingClientRect() : null;
    const parent = print ? selector.getBoundingClientRect() : null;
    label.style.left = (clamp(px, half, width - half) + (offset ? offset.left - parent.left : 0)) + 'px';
    label.style.top = (Math.max(0, py - label.offsetHeight - 5) + (offset ? offset.top - parent.top : 0)) + 'px';
  }
  function highlight(id = null) {
    hovered = id;
    const show = id || keyboardWall || (selected !== 'main' ? selected : null);
    selector.setAttribute('aria-activedescendant',selector.id+'-'+(show || selected));
    for (const el of svg.querySelectorAll('[data-campus-wall]')) {
      el.classList.toggle('is-current', el.dataset.campusWall === selected);
      el.classList.toggle('is-highlighted', el.dataset.campusWall === show);
    }
    if (shown !== show) {
      shown = show;
      label.hidden = !show;
      if (show) label.dataset.campusWall = show; else delete label.dataset.campusWall;
      if (show) {
        const wall = wallById.get(show);
        labelTitle.textContent = print ? (wall.id === 'main' ? 'Main board' : wall.building) : wall.title;
        labelBuilding.textContent = wall.building;
        labelBuilding.hidden = print || wall.title === wall.building + ' Board';
      }
    }
    placeLabel();
  }
  function draw() {
    frame = 0;
    model = projectCampus(camera, print ? selector.id + '-screen' : null);
    svg.setAttribute('viewBox', [model.left, model.top, model.width, model.height].map(n => n.toFixed(2)).join(' '));
    svg.innerHTML = model.scene;
    highlight(hovered);
  }
  function queueDraw() { if (!frame) frame = requestAnimationFrame(draw); }
  function update() {
    anchor.classList.toggle('cm-open', expanded);
    if(sheetTitle)sheetTitle.textContent=wallById.get(selected).title;
    svg.setAttribute('preserveAspectRatio',expanded || print ? 'xMidYMid meet' : 'xMidYMax meet');
    anchor.classList.toggle('cm-building-wall', selected !== 'main');
    selector.setAttribute('aria-hidden',String(!expanded));
    selector.inert = !expanded;
    trigger.setAttribute('aria-expanded',String(expanded));
    trigger.setAttribute('aria-label','Open campus map. Current wall: '+wallLabel(wallById.get(selected)));
    for (const option of options.children) option.setAttribute('aria-selected',String(option.id===selector.id+'-'+selected));
    if (model) highlight(hovered);
  }
  function finishGesture() {
    const previous = gesture;
    gesture = null;
    if (previous?.surface.hasPointerCapture(previous.id)) previous.surface.releasePointerCapture(previous.id);
    anchor.classList.remove('cm-turning');
  }
  function close() {
    if (!expanded) return;
    const from=mapBounds();
    finishGesture();
    expanded = false;
    plane.inert=false;
    if (!print && !cameraMoved) camera.elevation = restPitch;
    keyboardWall = null;
    if (canvas) canvas.append(anchor); else originalParent.insertBefore(anchor,originalNext);
    hovered = null;
    draw();
    update();
    onToggle(false);
    animateMap(from);
    (returnFocus?.isConnected && !returnFocus.closest('[inert]') ? returnFocus : trigger).focus({ preventScroll: true });
  }
  function open(opener) {
    if (expanded) return;
    returnFocus = opener instanceof HTMLElement ? opener : (pickerTrigger || trigger);
    const from=mapBounds();
    workspace.append(anchor);
    frameWall();
    plane.inert=true;
    expanded = true;
    if (!print && !cameraMoved) camera.elevation = openPitch;
    hovered = null;
    draw();
    update();
    onToggle(true);
    animateMap(from);
    selector.focus({preventScroll:true});
  }
  function setCurrent(id) {
    if (!wallById.has(id)) return;
    selected = id;
    update();
  }
  async function choose(id) {
    if (busy || !wallById.has(id)) return;
    if (id === selected) { close(); return; }
    busy = true;
    try {
      if (await onSelect(id) !== false) {
        setCurrent(id);
        close();
      }
    } finally {
      busy = false;
    }
  }
  function startGesture(event) {
    if (gesture || !event.isPrimary || event.button !== 0) return;
    gesture = {
      id: event.pointerId, surface: event.currentTarget, x: event.clientX, y: event.clientY,
      wall: selector.contains(event.target) ? event.target.closest('[data-campus-wall]')?.dataset.campusWall : null,
      azimuth: camera.azimuth, elevation: camera.elevation, moved: false,
    };
  }
  document.addEventListener('pointerdown', () => { ignoreClickBefore = 0; }, { capture: true, ...events });
  trigger.addEventListener('pointerdown', startGesture, events);
  selector.addEventListener('pointerdown', startGesture, events);
  window.addEventListener('pointermove', event => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 5) return;
    if (!gesture.moved) {
      gesture.moved = true;
      gesture.surface.setPointerCapture(gesture.id);
      anchor.classList.add('cm-turning');
      hovered = null;
      cameraMoved = true;
    }
    // The reference uses the same drag directions and elevation limits.
    camera.azimuth = gesture.azimuth - dx * .009;
    camera.elevation = clamp(gesture.elevation + dy * .006, .45, 1.48);
    queueDraw();
  }, events);
  window.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const { wall, moved, x, y } = gesture;
    const dragged = moved || Math.hypot(event.clientX - x, event.clientY - y) >= 5;
    if (dragged || wall) ignoreClickBefore = performance.now() + 450;
    finishGesture();
    // A reprojected SVG replaces its paths. Keep the roof or label touched at
    // pointerdown even if pointerup has been retargeted to a neighbouring roof.
    if (wall && !dragged) void choose(wall);
  }, events);
  const cancelGesture = event => {
    if (gesture?.id !== event.pointerId) return;
    if (gesture.moved) ignoreClickBefore = performance.now() + 450;
    finishGesture();
  };
  window.addEventListener('pointercancel', cancelGesture, events);
  anchor.addEventListener('lostpointercapture', event => {
    // A touch target can lose implicit capture when the rotating surface takes over.
    if (event.target === gesture?.surface) cancelGesture(event);
  }, events);
  window.addEventListener('blur', finishGesture, events);
  selector.addEventListener('pointerover', event => {
    if (!expanded || gesture?.moved || event.pointerType === 'touch') return;
    keyboardWall = null;
    const item = event.target.closest('[data-campus-wall]');
    highlight(item?.dataset.campusWall);
  }, events);
  selector.addEventListener('pointerleave', () => highlight(), events);
  document.addEventListener('click', event => {
    if (event.detail !== 0 && performance.now() < ignoreClickBefore) {
      ignoreClickBefore = 0;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.target.closest('dialog[open]')) return;
    const hit = selector.contains(event.target) ? event.target.closest('[data-campus-wall]') : null;
    if (!expanded) return;
    event.preventDefault();
    event.stopPropagation();
    if (hit) void choose(hit.dataset.campusWall);
    else close();
  }, { capture: true, ...events });
  document.addEventListener('keydown', event => {
    if (document.querySelector('dialog[open]')) return;
    if (!expanded) return;
    const key = event.key;
    if (key === 'Tab') {
      close();
      return; // Continue normal tab navigation from the map opener.
    }
    if (key === 'Escape') close();
    else if (document.activeElement !== selector) return;
    else if (key === 'Enter' || key === ' ') void choose(keyboardWall || hovered || selected);
    else if (key === '0') {
      cameraMoved=false;
      if (print) fitCamera(); else Object.assign(camera,home);
      queueDraw();
    } else if (key.startsWith('Arrow') && event.shiftKey) {
      cameraMoved=true;
      if (key==='ArrowLeft') camera.azimuth-=.1;
      if (key==='ArrowRight') camera.azimuth+=.1;
      if (key==='ArrowUp') camera.elevation=clamp(camera.elevation+.08,.45,1.48);
      if (key==='ArrowDown') camera.elevation=clamp(camera.elevation-.08,.45,1.48);
      queueDraw();
    } else if (key.startsWith('Arrow') || key==='Home' || key==='End') {
      const index=WALLS.findIndex(wall=>wall.id===(keyboardWall || hovered || selected));
      const direction=key==='ArrowRight'||key==='ArrowDown' ? 1 : -1;
      keyboardWall=key==='Home' ? WALLS[0].id : key==='End' ? WALLS.at(-1).id : WALLS[(index+direction+WALLS.length)%WALLS.length].id;
      highlight();
    } else return;
    event.preventDefault();
  }, events);
  const resize = new ResizeObserver(() => {
    if(expanded)frameWall();
    if (print && !cameraMoved) {
      fitCamera();
      queueDraw();
    } else placeLabel();
  });
  resize.observe(svg);
  resize.observe(side);
  resize.observe(workspace);
  const permanent=plane.querySelector('.wbe-permanent');
  const changes=new MutationObserver(()=>{if(expanded)frameWall();});
  if(permanent)changes.observe(permanent,{childList:true});
  fitCamera();
  draw();
  update();
  return { open, close, setCurrent, destroy() { close(); mapMotion?.cancel();changes.disconnect();resize.disconnect(); listeners.abort(); cancelAnimationFrame(frame); originalParent.insertBefore(trigger, originalNext); anchor.remove(); } };
}
