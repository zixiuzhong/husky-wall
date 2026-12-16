export function shortNumber(value) {
  if (value<10000) return String(value);
  const exponent=Math.floor(Math.log10(value)/3);
  const units=['','k','M','B','T','e15'];
  const scaled=value/1000**exponent, precision=scaled<10?10:1;
  return String(Math.floor(scaled*precision)/precision)+units[exponent];
}

export const teamReadingMarkup = '<g class="team-glass-reading" text-anchor="middle">'+
  '<text data-part="team-remaining" lengthAdjust="spacingAndGlyphs"></text>'+
  '<text data-part="team-capacity" lengthAdjust="spacingAndGlyphs"></text>'+
  '<text data-part="team-divider" lengthAdjust="spacingAndGlyphs"></text>'+
  '<text data-part="team-draft" class="ink-draft-note" lengthAdjust="spacingAndGlyphs"></text></g>';

// Both projections trace the cavity as pairs of left/right points per scanline.
// Use the common width across the belly so type stays inside either tilted wall.
export function glassReadingBox(contour) {
  const rows = contour.length / 2;
  if (rows < 2) return {x:0,top:0,width:0,height:0};
  const first = contour[0][1], last = contour[rows-1][1];
  const top = Math.min(first,last), height = Math.abs(last-first);
  const center = top+height*.74;
  let bandHeight = height*.35;
  for (let pass=0;pass<4;pass++) {
    const y0 = center-bandHeight/2, y1 = center+bandHeight/2;
    let left=-Infinity,right=Infinity;
    for (let i=1;i<rows;i++) {
      const [xA,yA] = contour[i-1], [xB,yB] = contour[i];
      const lo = Math.max(y0,Math.min(yA,yB)), hi = Math.min(y1,Math.max(yA,yB));
      if (lo > hi || yA === yB) continue;
      const rA = contour[contour.length-i][0], rB = contour[contour.length-1-i][0];
      const a = (lo-yA)/(yB-yA), b = (hi-yA)/(yB-yA);
      left = Math.max(left,xA+(xB-xA)*a,xA+(xB-xA)*b);
      right = Math.min(right,rA+(rB-rA)*a,rA+(rB-rA)*b);
    }
    if (!Number.isFinite(right-left)) break;
    const width = Math.max(0,right-left)*.96;
    // A steeper pose can narrow the intersection of the walls across a tall band.
    // Trim that band toward the belly until three digits fit comfortably in both directions.
    if (pass === 3 || width >= bandHeight*1.38) return {x:(left+right)/2,top:y0,width,height:bandHeight};
    bandHeight = (bandHeight+width/1.38)/2;
  }
  return {x:0,top:center,width:0,height:0};
}

// The tabular digit width stays constant as a wallet counts down. SVG textLength
// also keeps the fitted bounds when the selected or fallback font changes.
const textEm = str => [...str].reduce((width,ch) => width+(ch==='.' ? .29 : ch==='∞' ? .94 : .55),0);

// Place the typeface's slash by its optical center rather than by its baseline.
export function paintInkSlash(node,x,centerY,em,visible) {
  const glyph = visible ? '/' : '';
  if (node.textContent !== glyph) node.textContent = glyph;
  if (!visible) return;
  node.setAttribute('x',x);
  node.setAttribute('y',centerY+.25*em);
  node.setAttribute('font-size',.82*em);
  node.setAttribute('textLength',.48*em);
}

export function paintTeamReading(parts,state,box) {
  const available = state.unlimited ? '∞' : shortNumber(state.left);
  const capacity = state.unlimited ? '' : shortNumber(state.capacity);
  const draft = state.over ? '!'+shortNumber(state.over) : state.cost ? '−'+shortNumber(state.cost) : '';
  const upperWidth = textEm(available), lowerWidth = textEm(capacity);
  const centerDistance = capacity ? Math.max(1.46,(upperWidth+lowerWidth*1.1)/2-.24) : 0;
  const offset = centerDistance/2;
  // Reserve the enlarged denominator's footprint even when that preference is
  // toggled on a sleeping renderer. The ordinary and enlarged layouts share an anchor.
  const left = Math.min(-offset-upperWidth/2,offset-lowerWidth*.55);
  const right = Math.max(-offset+upperWidth/2,offset+lowerWidth*.55);
  const rowHeight = capacity ? 1.89 : .91, draftScale = .55;
  const height = rowHeight+(draft ? .64 : 0);
  const size = Math.min(box.width/(Math.max(right-left,textEm(draft)*draftScale)+.05),box.height/height);
  const top = box.top+(box.height-height*size)/2;
  const mid = box.x-(left+right)*size/2;

  function line(node,text,x,y,font) {
    if (node.textContent !== text) node.textContent = text;
    if (!text) return;
    node.setAttribute('x',x);
    node.setAttribute('y',y);
    node.setAttribute('font-size',font);
    node.setAttribute('textLength',textEm(text)*font);
  }
  line(parts['team-remaining'],available,mid-offset*size,top+.79*size,size);
  line(parts['team-capacity'],capacity,mid+offset*size,top+1.83*size,size);
  // Center in the gap between facing edges, including for 1 / 280.
  const slashX = mid+((upperWidth-lowerWidth*1.1)/4+.045)*size;
  paintInkSlash(parts['team-divider'],slashX,top+1.035*size,size,Boolean(capacity));
  line(parts['team-draft'],draft,box.x,top+(rowHeight+.53)*size,size*draftScale);
}
