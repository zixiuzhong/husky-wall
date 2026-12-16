// A short, silent example beside the same hoodie Husky that lives on the wall.
// All artwork is decorative; the adjacent guide copy carries the instructions.
const bottle = `
  <path d="M-7 2 h14 v12 c0 4 3 6 7 10 c9 9 11 17 6 24 c-5 8-33 9-39 0 c-5-7-1-16 6-23 c4-4 6-7 6-11z" fill="white" fill-opacity=".16" stroke="currentColor" stroke-opacity=".78" stroke-width="1.6"/>
  <path d="M-15 31 q8-5 16-1 t14-1 q10 13 1 18 c-5 4-24 4-30 0 q-8-6-1-16z" fill="currentColor"/>
  <path d="M-12 32q-6 8-4 11" fill="none" stroke="white" stroke-opacity=".8" stroke-width="2.4"/>
  <path d="M-3.7 6v7q0 5-3 8" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>
  <ellipse cy="2" rx="8.6" ry="2.6" fill="white" fill-opacity=".22" stroke="currentColor" stroke-width="1.6"/>`;

function building(x, y, width, depth, height, color) {
  const half = width / 2;
  return `<g transform="translate(${x} ${y})" stroke="var(--tour-outline)" stroke-width="1.25" stroke-linejoin="round">
    <path d="M0 0l${half} ${-depth} ${half} ${depth} ${-half} ${depth}z" fill="${color}"/>
    <path d="M0 0v${height}l${half} ${depth}v${-height}z" fill="${color}"/>
    <path d="M${half} ${depth}l${half} ${-depth}v${height}l${-half} ${depth}z" fill="${color}" style="filter:brightness(.82)"/>
  </g>`;
}

const scenes = {
  map: `
    <path d="M25 65l52-26 60 25-53 26z" fill="#f6eddb" stroke="#b1ac95" stroke-width="1.5"/>
    <path d="M48 75l50-25m-39 0 58 25" fill="none" stroke="#fffdf5" stroke-width="3"/>
    ${building(50, 49, 31, 7, 10, '#c4caa9')}
    ${building(82, 47, 28, 6, 10, '#e1bba3')}
    ${building(69, 62, 37, 8, 9, '#e4c885')}
    <g class="tour-map-pin">
      <path d="M85 52s-9-10-9-16a9 9 0 0 1 18 0c0 6-9 16-9 16z" fill="var(--tour-red)" stroke="#fffbf0" stroke-width="1.8"/>
      <circle cx="85" cy="35" r="3" fill="#fffbf0"/>
    </g>`,
  create: `
    <g transform="rotate(-5 85 54)">
      <rect x="33" y="24" width="100" height="57" rx="3" fill="var(--tour-stock)" stroke="#c6b9a6" stroke-width="1.4"/>
      <path class="tour-tag" d="M48 65l10-28 7 26 12-31m5 8c-4 10-8 24 0 24 7 0 15-17 19-28l-3 22q-1 6 4 4m-48 9q33-8 62-7" pathLength="1" stroke="var(--tour-red)" stroke-width="4.9" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
    </g>`,
  comments: `
    <g transform="rotate(-6 70 48)">
      <rect x="40" y="19" width="57" height="58" rx="3" fill="var(--tour-stock)" stroke="#bdb3a6" stroke-width="1.5"/>
      <image href="/art/spark.svg" x="47" y="25" width="43" height="44"/>
    </g>
    <g class="tour-reply">
      <path d="M82 51h48a5 5 0 0 1 5 5v16a5 5 0 0 1-5 5h-27l-10 7v-7H82a5 5 0 0 1-5-5V56a5 5 0 0 1 5-5z" fill="var(--tour-glass)" stroke="var(--tour-outline)" stroke-width="1.7" stroke-linejoin="round"/>
      <path d="M88 61h34m-34 7h22" fill="none" stroke="var(--tour-outline)" stroke-width="2" stroke-linecap="round"/>
    </g>`,
  ink: `
    <g transform="translate(73 18) rotate(-16 0 42) scale(1.22)">
      ${bottle}
      <path class="tour-reserve" d="M-16 34q9-3 18 0t16 0l-3-5q-6 3-14 0t-16 2z" fill="#999b98"/>
    </g>
    <g class="tour-reply" fill="none" stroke="var(--tour-red)" stroke-width="2.4" stroke-linecap="round">
      <path d="M104 45l5-5m-4 13l9-1"/>
    </g>`,
  checkin: `
    <g transform="translate(39 46) rotate(-5)">
      <path d="M1 12h76" stroke="#b4a17a" stroke-width="2"/>
      <g fill="var(--tour-stock)" stroke="#a7936f" stroke-width="1.4">
        <rect y="5" width="15" height="15" rx="3"/><rect x="20" y="5" width="15" height="15" rx="3"/>
        <rect x="40" y="5" width="15" height="15" rx="3"/><rect x="60" y="5" width="15" height="15" rx="3"/>
      </g>
      <path class="tour-day-tick" d="M4 12l3 3 5-6" stroke="var(--tour-red)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    </g>
    <g class="tour-treat"><g transform="translate(114 43) rotate(-18)"><path d="M-10-4c-5-9-12-2-8 2-4 6 4 11 8 5H9c5 7 12 1 8-4 4-5-4-11-8-3z" fill="#e5b96f" stroke="#795332" stroke-width="1.6" stroke-linejoin="round"/></g></g>`,
  invite: `
    <g class="tour-ticket-arrival"><g transform="rotate(-9 87 51)">
      <path d="M38 32h89v12a7 7 0 0 0 0 14v12H38V58a7 7 0 0 0 0-14z" fill="#f5d580" stroke="#83663e" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M107 34v33" fill="none" stroke="#a78c57" stroke-width="1.5" stroke-dasharray="2 3"/>
      <text x="74" y="60" text-anchor="middle" font-family="var(--ui-font, sans-serif)" font-weight="700" font-size="25" letter-spacing="-1.4" fill="#423324">+50</text>
      <path d="M114 42v17m4-15v13" stroke="#957848" stroke-width="1.6"/>
    </g></g>`,
  team: `
    <g class="tour-bottle-far"><g transform="translate(103 42) rotate(11) scale(.61)">${bottle}</g></g>
    <g class="tour-bottle-near"><g transform="translate(54 48) rotate(-22) scale(.49)">${bottle}</g></g>
    <g transform="translate(70 22) rotate(-12 0 43) scale(1.12)">${bottle}</g>`
};

export function tourScene(key) {
  if (!Object.hasOwn(scenes, key)) return '';
  return `<div class="tour-vignette">
    <svg viewBox="0 0 248 100" fill="none" focusable="false" aria-hidden="true">${scenes[key]}</svg>
    <span class="tour-husky"><span class="hoodie-husky"></span></span>
  </div>`;
}
