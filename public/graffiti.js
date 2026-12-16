export function paintOpacity(brush,flow=100) {
  return (brush==='marker' ? .62 : brush==='chalk' ? .8 : 1)*flow/100;
}

export const rollerAlphaStop = index => index%4===1 ? 172 : 236;

// Each mark is drawn in the author's canvas coordinates, including the nib and the drips.
export function paintChisel(ctx, points, width, height, size, pixelScale=1) {
  const half = size * 1.12, dx = half * .82, dy = -half * .57;
  const x = n => n * width / 1000, y = n => n * height / 1000;
  const [first] = points;
  ctx.lineWidth = Math.max(.6*pixelScale,size * .42);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x(first[0])-dx, y(first[1])-dy);
  ctx.lineTo(x(first[0])+dx, y(first[1])+dy);
  ctx.stroke();
  // Sweep an angled nib along the polyline. Its broad and narrow sides write different widths.
  for (let i = 1; i < points.length; i++) {
    const [px,py] = points[i-1], [qx,qy] = points[i];
    ctx.beginPath();
    ctx.moveTo(x(px)-dx,y(py)-dy);
    ctx.lineTo(x(px)+dx,y(py)+dy);
    ctx.lineTo(x(qx)+dx,y(qy)+dy);
    ctx.lineTo(x(qx)-dx,y(qy)-dy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

// A split nib keeps the two rails a fixed physical distance apart even on a trackpad.
export function paintTwinTip(ctx,points,w,h,size) {
  ctx.lineWidth=size*.43;ctx.lineCap='round';
  for (const side of [-1,1]) {
    const dx=side*.56*size*.58, dy=-side*.56*size*.82;
    ctx.beginPath();
    const [startX,startY]=points[0];
    ctx.arc(startX*w/1000+dx,startY*h/1000+dy,ctx.lineWidth/2,0,Math.PI*2);
    ctx.fill();
    ctx.beginPath();ctx.moveTo(startX*w/1000+dx,startY*h/1000+dy);
    for(const [x,y] of points.slice(1)) ctx.lineTo(x*w/1000+dx,y*h/1000+dy);
    ctx.stroke();
  }
}

const rollerTiles=new Map();
export function paintRoller(ctx,points,w,h,size) {
  ctx.lineWidth=size*2.8;ctx.lineCap='square';ctx.lineJoin='bevel';
  const [x,y]=points[0], half=ctx.lineWidth/2;
  // Fine ridges along the roller leave small variations in the deposited paint.
  const period=Math.max(3,Math.round(size*2.8)),color=ctx.fillStyle,key=color+'/'+period;
  let tile=rollerTiles.get(key);
  if(!tile) {
    tile=document.createElement('canvas');tile.width=1;tile.height=period;
    const strip=tile.getContext('2d'),pattern=strip.createLinearGradient(0,0,0,period);
    for(let i=0;i<=16;i++) pattern.addColorStop(i/16,color+rollerAlphaStop(i).toString(16));
    strip.fillStyle=pattern;strip.fillRect(0,0,1,period);
    if(rollerTiles.size>=32) rollerTiles.delete(rollerTiles.keys().next().value);
    rollerTiles.set(key,tile);
  }
  ctx.fillStyle=ctx.strokeStyle=ctx.createPattern(tile,'repeat');
  if(points.length===1) {ctx.fillRect(x*w/1000-half,y*h/1000-half,half*2,half*2);return;}
  ctx.beginPath();ctx.moveTo(x*w/1000,y*h/1000);
  for(const [px,py] of points.slice(1))ctx.lineTo(px*w/1000,py*h/1000);
  ctx.stroke();
}

export function paintMop(ctx, points, w, h, size, random) {
  const xy = points.map(([x,y]) => [x*w/1000,y*h/1000]);
  const [first] = xy;
  ctx.lineCap = 'round';
  ctx.lineWidth = size * 1.8;
  ctx.beginPath();
  ctx.arc(...first,size*.9,0,2*Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(...first);
  for (let i=1; i<xy.length; i++) ctx.lineTo(...xy[i]);
  ctx.stroke();

  // Deposit runs at seeded physical distances, independently of pointer-event frequency.
  function run(x,y) {
    const radius = size * (.11+.11*random()), length = size * (1.2+3.5*random());
    const lean = size * (random()-.5)*.25;
    ctx.beginPath();
    ctx.moveTo(x-radius,y);
    ctx.quadraticCurveTo(x-radius*.45,y+length*.56,x+lean-radius*.55,y+length);
    ctx.quadraticCurveTo(x+lean,y+length+radius*1.9,x+lean+radius*.55,y+length);
    ctx.quadraticCurveTo(x+radius*.55,y+length*.56,x+radius,y);
    ctx.closePath(); ctx.fill();
  }
  let next = size * (1+2*random());
  for (let i=1; i<xy.length; i++) {
    const [x,y] = xy[i-1], dx = xy[i][0]-x, dy = xy[i][1]-y, length = Math.hypot(dx,dy);
    const minimumInterval=length/64;
    for (; next <= length && length > 0; next += Math.max(minimumInterval,size*(5+9*random()))) {
      run(x+dx*next/length,y+dy*next/length);
    }
    next -= length;
  }
}

export function restoreErasedStrokes(strokes, removed) {
  const restored = [];
  let current = 0, erased = 0;
  for (let i=0; i<strokes.length+removed.length; i++) {
    if (erased<removed.length && removed[erased].index===i) restored.push(removed[erased++].stroke);
    else restored.push(strokes[current++]);
  }
  return restored;
}

// Compare only pixels covered by this gesture with the actual pigment of each candidate.
// This also hits overspray and drips and respects holes previously made by the spot eraser.
export function createStrokeHitTest(canvas, post, units, paintStroke, marginFor) {
  const {width:w,height:h} = units;
  const mask = document.createElement('canvas'), layer = document.createElement('canvas');
  const maskCtx = mask.getContext('2d'), ctx = layer.getContext('2d',{willReadFrequently:true});
  const bounds = new Map();
  for (const stroke of post.content.strokes) {
    let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
    for (const point of stroke.points) {
      const x=point[0]*w/1000, y=point[1]*h/1000;
      left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
    const pad=marginFor(stroke);
    bounds.set(stroke,{left:left-pad, right:right+pad, top:top-pad, bottom:bottom+pad});
  }
  return (from,to,size) => {
    const radius=Math.max(1,size*.5);
    const x1=from[0]*w/1000, y1=from[1]*h/1000, x2=to[0]*w/1000, y2=to[1]*h/1000;
    const left=Math.max(0,Math.floor(Math.min(x1,x2)-radius-1));
    const top=Math.max(0,Math.floor(Math.min(y1,y2)-radius-1));
    const right=Math.min(canvas.width,Math.ceil(Math.max(x1,x2)+radius+1));
    const bottom=Math.min(canvas.height,Math.ceil(Math.max(y1,y2)+radius+1));
    const width=right-left, height=bottom-top, hits=[];
    if (width<=0 || height<=0) return hits;
    mask.width=layer.width=width;
    mask.height=layer.height=height;
    maskCtx.translate(-left,-top);
    maskCtx.lineWidth=2*radius;
    maskCtx.lineCap='round';
    maskCtx.beginPath(); maskCtx.arc(x1,y1,radius,0,Math.PI*2); maskCtx.fill();
    maskCtx.beginPath(); maskCtx.moveTo(x1,y1); maskCtx.lineTo(x2,y2); maskCtx.stroke();
    for (let i=post.content.strokes.length-1; i>=0; i--) {
      const stroke=post.content.strokes[i], box=bounds.get(stroke);
      if (box.right<left || box.left>right || box.bottom<top || box.top>bottom) continue;
      if (stroke.brush==='eraser') {
        paintStroke(maskCtx,post,stroke,w,h); // Removes pixels from the pointer mask for older layers.
        continue;
      }
      ctx.clearRect(0,0,width,height);
      ctx.save(); ctx.translate(-left,-top); paintStroke(ctx,post,stroke,w,h); ctx.restore();
      ctx.save(); ctx.globalCompositeOperation='destination-in'; ctx.drawImage(mask,0,0); ctx.restore();
      const data=ctx.getImageData(0,0,width,height).data;
      for (let a=3; a<data.length; a+=4) if (data[a]>8) { hits.push(stroke); break; }
    }
    return hits;
  };
}
