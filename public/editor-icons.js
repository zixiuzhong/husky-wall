const paths = {
  undo: 'M8.5 5 3 10.5 8.5 16M3.5 10.5h9.25A6.25 6.25 0 0 1 19 16.75V19',
  redo: 'm15.5 5 5.5 5.5-5.5 5.5m5-5.5h-9.25A6.25 6.25 0 0 0 5 16.75V19',
  left: 'M4 5h16M4 10h9M4 15h16M4 20h9',
  center: 'M4 5h16M7.5 10h9M4 15h16M7.5 20h9',
  right: 'M4 5h16M11 10h9M4 15h16M11 20h9'
};

export function editorIcon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
