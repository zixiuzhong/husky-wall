const metricNames = {
  newMembers: 'New members per day',
  active: 'Daily active members',
  posts: 'Posts per day',
  ink: 'Ink spent per day'
};
const number = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1});
const shortDate = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric'});
const fullDate = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'});
const dayMs = 86400000;

function svgNode(tag, attrs, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

function scale(max) {
  const target = Math.max(1, max / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].find(unit => unit * magnitude >= target) * magnitude;
  return {step, top: Math.max(1, Math.ceil(max / step)) * step};
}

export function createActivityTrend(container) {
  let rows = [], metric = 'active', index = 0;
  let graphic, slider, heading, date, value, guide, marker, points;

  function select(next) {
    index = next;
    const current = rows[next], label = metricNames[metric];
    const day = current.day * dayMs;
    const amount = number.format(current[metric]);
    date.textContent = fullDate.format(day) + (next === rows.length - 1 ? ' · Today so far' : '');
    date.dateTime = new Date(day).toISOString().slice(0, 10);
    value.textContent = amount;
    slider.value = next;
    slider.setAttribute('aria-valuetext', date.textContent + ', ' + label + ', ' + amount);
    if (!points) return;
    const {x, y} = points[next];
    guide.setAttribute('x1', x);
    guide.setAttribute('x2', x);
    marker.setAttribute('cx', x);
    marker.setAttribute('cy', y);
  }

  function mount() {
    container.innerHTML = `<figure class="activity-trend">
      <figcaption class="trend-summary">
        <h3></h3><div class="trend-reading"><time></time><strong></strong></div>
      </figcaption>
      <div class="trend-plot">
        <svg aria-hidden="true" focusable="false"></svg>
        <input type="range" min="0" step="1">
      </div>
    </figure>`;
    heading = container.querySelector('h3');
    date = container.querySelector('time');
    value = container.querySelector('strong');
    graphic = container.querySelector('svg');
    slider = container.querySelector('input');
    slider.addEventListener('input', () => select(slider.valueAsNumber));
    slider.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch' || event.buttons) return;
      const box = slider.getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      const hovered = Math.round(fraction * (rows.length - 1));
      if (hovered !== index) select(hovered);
    });
  }

  function draw() {
    if (!rows.length) return;
    const width = graphic.clientWidth, height = graphic.clientHeight;
    if (!width || !height) return;
    const {step, top} = scale(Math.max(...rows.map(row => row[metric])));
    const tickLabel = n => n >= 10000 ? compact.format(n) : number.format(n);
    const left = Math.max(32, tickLabel(top).length * 8 + 13), right = width - 28;
    const base = height - 32, y = value => base - value / top * (base - 12);
    const x = i => rows.length === 1 ? (left + right) / 2 : left + i / (rows.length - 1) * (right - left);
    graphic.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    const drawing = document.createDocumentFragment();
    for (let tick = 0; tick <= top; tick += step) {
      const at = y(tick);
      drawing.append(
        svgNode('line', {class: 'trend-grid', x1: left, x2: right, y1: at, y2: at}),
        svgNode('text', {class: 'trend-axis', x: left - 9, y: at + 4, 'text-anchor': 'end'}, tickLabel(tick))
      );
    }
    const labels = Math.min(rows.length, 7, Math.max(2, 1 + Math.floor((right - left) / 78)));
    for (let i = 0; i < labels; i++) {
      const tick = labels === 1 ? 0 : Math.round(i * (rows.length - 1) / (labels - 1));
      drawing.append(svgNode('text', {class: 'trend-axis', x: x(tick), y: height - 8, 'text-anchor': 'middle'},
        shortDate.format(rows[tick].day * dayMs)));
    }

    points = rows.map((row, i) => ({x: x(i), y: y(row[metric])}));
    if (points.length > 1) {
      const line = points.map(point => point.x + ',' + point.y).join(' ');
      drawing.append(
        svgNode('polygon', {class: 'trend-area', points: left + ',' + base + ' ' + line + ' ' + right + ',' + base}),
        svgNode('polyline', {class: 'trend-line', points: line})
      );
    }
    for (const point of points) {
      drawing.append(svgNode('circle', {class: 'trend-dot', cx: point.x, cy: point.y, r: rows.length <= 7 ? 3 : 1.8}));
    }
    guide = svgNode('line', {class: 'trend-guide', y1: 12, y2: base});
    marker = svgNode('circle', {class: 'trend-marker', r: 4.8});
    if (rows.length > 1) drawing.append(guide);
    drawing.append(marker);
    graphic.replaceChildren(drawing);
    slider.style.left = left + 'px';
    slider.style.width = (right - left) + 'px';
    select(index);
  }

  function clear() {
    rows = [];
    points = graphic = slider = heading = date = value = guide = marker = null;
    container.replaceChildren();
  }

  const observer = new ResizeObserver(draw);
  observer.observe(container);
  return {
    render(nextRows, nextMetric = 'active') {
      if (!nextRows.length) {
        clear();
        return;
      }
      const samePeriod = rows[0]?.day === nextRows[0].day && rows.at(-1)?.day === nextRows.at(-1).day;
      rows = nextRows;
      metric = nextMetric;
      if (!samePeriod) index = rows.length - 1;
      if (!graphic) mount();
      heading.textContent = metricNames[metric];
      slider.setAttribute('aria-label', metricNames[metric] + ', choose a date');
      slider.max = rows.length - 1;
      slider.hidden = rows.length === 1;
      points = null;
      select(index);
      draw();
    },
    clear
  };
}
