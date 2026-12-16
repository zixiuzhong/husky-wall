export const LEGACY_WALL_ASPECT = (441 * .796) / (289 * (1 - .0481 - .0706));
export const SPRAY = {
  'splatter-cap': {radius:3.3, minimum:8, spacing:.69, grains:12},
  'dry-pastel': {radius:1.15, minimum:3, spacing:.29, grains:85},
  'spray-fine': {radius:2.3, minimum:9, spacing:.35, grains:26},
  'spray-wide': {radius:5.9, minimum:14, spacing:.42, grains:40},
  'skinny-cap': {radius:1.65, minimum:4, spacing:.32, grains:42},
  'fat-cap': {radius:4.85, minimum:12, spacing:.37, grains:70}
};
// These stops determine both the visible paint and its billable coverage.
export const SPRAY_HAZE = {
  'skinny-cap': [[0,216],[.38,162],[.82,23],[1,0]],
  'fat-cap': [[0,144],[.52,106],[.82,23],[1,0]]
};

export function noise(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state,1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Sample along the physical path in the author's frame, independently of screen pixels.
export function forEachSprayDab(post, stroke, visit) {
  const preset = SPRAY[stroke.brush];
  const [first] = stroke.points;
  const random = noise(stroke.seed ?? (Math.imul(first[0],2654435761) ^ first[1]));
  const {w,h} = post.content.space || post;
  const aspect = (post.boardAspect ?? LEGACY_WALL_ASPECT)*w/h;
  const scaleX = Math.max(1,aspect), scaleY = Math.max(1,1/aspect);
  const radius = (preset.minimum + preset.radius*stroke.width)*(stroke.spread ?? 100)/100, spacing = radius*preset.spacing;
  const dab = (x,y) => visit(x,y,radius,Math.floor(random()*16));
  let remaining = spacing;
  dab(...first);
  for (let i = 1; i < stroke.points.length; i++) {
    const [x,y] = stroke.points[i-1], [x2,y2] = stroke.points[i];
    const dx = x2-x, dy = y2-y, distance = Math.hypot(dx*scaleX,dy*scaleY);
    if (!distance || !Number.isFinite(distance)) continue;
    const interval = Math.max(spacing,distance/160);
    let at = remaining;
    while (at <= distance) {
      dab(x+dx*at/distance,y+dy*at/distance);
      at += interval;
    }
    remaining = at-distance;
  }
}

const shapes=new Map();

// Geometry uses the same 80 × 80 tile coordinates on the canvas and in the
// billing mask. Random calls stay in historical order for permanent old marks.
export function sprayStamps(brush) {
  if (shapes.has(brush)) return shapes.get(brush);
  const fine=brush==='spray-fine' || brush==='skinny-cap';
  const haze=brush==='skinny-cap' || brush==='fat-cap';
  const random=noise(fine ? 9383 : 20948);
  const tiles=Array.from({length:16},()=>{
    const grains=[];
    for (let i=0;i<SPRAY[brush].grains;i++) {
      const angle=2*Math.PI*random(), reach=Math.sqrt(random())*(.22+.78*random());
      const r=(brush==='splatter-cap' ? .024+.14*random()**2 : haze ? .013+.03*random() : .027+.071*random())*40;
      const alpha=.37+.60*random();
      const span=brush==='dry-pastel' ? 37 : 39-r;
      const x=40+Math.cos(angle)*reach*span,y=40+Math.sin(angle)*reach*span;
      if (brush==='dry-pastel') grains.push({x,y,alpha,width:1+random()*3.8,height:.65+random()*1.2});
      else grains.push({x,y,r,alpha});
    }
    return {haze,grains};
  });
  shapes.set(brush,tiles);
  return tiles;
}
