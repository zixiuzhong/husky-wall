export const PAINT_TOOLS=Object.freeze({
  'skinny-cap':'Skinny cap', 'fat-cap':'Fat cap', chisel:'Chisel marker', mop:'Drip mop',
  'dry-pastel':'Dry pastel', marker:'Wash marker', 'paint-roller':'Paint roller',
  'twin-tip':'Twin tip', 'splatter-cap':'Splatter cap'
});
export const BRUSH_TOOLS=Object.freeze({...PAINT_TOOLS,fill:'Fill area',eraser:'Spot eraser','stroke-eraser':'Stroke eraser'});
export const BASIC_TOOLS=Object.freeze(['skinny-cap','fat-cap','chisel','fill','eraser','stroke-eraser']);
export const BRUSH_DEFAULTS=Object.freeze({flow:75,spread:100,smoothing:36,defaultBrush:'skinny-cap',defaultWidth:6});
export const BRUSH_RANGES=Object.freeze({flow:[20,100],spread:[50,150],smoothing:[0,90]});

export function normalizeBrushSettings(input={}) {
  const value={};
  for (const [key,[low,high]] of Object.entries(BRUSH_RANGES)) {
    const raw=input?.[key];
    value[key]=Number.isFinite(raw) ? Math.round(Math.max(low,Math.min(high,raw))) : BRUSH_DEFAULTS[key];
  }
  value.defaultBrush=Object.hasOwn(PAINT_TOOLS,input?.defaultBrush) ? input.defaultBrush : BRUSH_DEFAULTS.defaultBrush;
  value.defaultWidth=Number.isFinite(input?.defaultWidth) ? Math.max(1,Math.min(36,Math.round(input.defaultWidth))) : BRUSH_DEFAULTS.defaultWidth;
  return value;
}

export function normalizeBrushPreferences(input={},siteDefaults=BRUSH_DEFAULTS) {
  const base=normalizeBrushSettings(siteDefaults);
  const tuned=normalizeBrushSettings({...base,...input});
  const brush=Object.hasOwn(BRUSH_TOOLS,input?.brush) ? input.brush : base.defaultBrush;
  const width=Number.isFinite(input?.width) ? Math.min(36,Math.max(1,Math.round(input.width))) : base.defaultWidth;
  const color=/^#[a-fA-F0-9]{6}$/.test(input?.color) ? input.color.toLowerCase() : '#2048a8';
  return {brush,width,color,flow:tuned.flow,spread:tuned.spread,smoothing:tuned.smoothing};
}

// Adaptive stabilisation is strongest over tiny device jitters. Big, deliberate
// movements catch up without making the nib feel disconnected from the pointer.
export function appendPaintPoint(points,point,smoothing,final=false) {
  const prev=points.at(-1);
  const dx=point[0]-prev[0], dy=point[1]-prev[1], distance=Math.hypot(dx,dy);
  if (distance<(final ? 1 : 3)) return false;
  const weight=final ? 1 : 1-(smoothing/100)*Math.exp(-distance/36);
  const next=[Math.round(prev[0]+weight*dx),Math.round(prev[1]+weight*dy)];
  if (next[0]===prev[0] && next[1]===prev[1]) return false;
  points.push(next);
  return true;
}
