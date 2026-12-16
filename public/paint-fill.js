// Runs are kept in the same author-space coordinates as the outline. A later
// erase, crop, zoom or change of pixel density never recomputes the region.
export function fillDistance({points,rowHeight}) {
  let area=0;
  for (let i=0;i<points.length;i+=2) area+=(points[i+1][0]-points[i][0])*rowHeight;
  return area/32;
}

export function floodRegion(rgba,width,height,sx,sy,extentX,extentY,color,pointBudget=12000,edge=null) {
  const first=sy*width+sx, start=first*4;
  const r=rgba[start], g=rgba[start+1], b=rgba[start+2], alpha=rgba[start+3];
  const transparent=alpha<42, target=parseInt(color.slice(1),16);
  if (alpha>235 && Math.max(Math.abs(r-(target>>16)),Math.abs(g-(target>>8&255)),Math.abs(b-(target&255)))<8) {
    return {error:'That area is already this color.'};
  }
  const visited=new Uint8Array(width*height), queue=new Int32Array(width*height);
  let used=1;
  queue[0]=first;
  visited[first]=1;
  function enqueue(index) {
    if (visited[index]) return;
    const k=index*4, a=rgba[k+3];
    if (transparent ? a>=55 : Math.abs(a-alpha)>45 || Math.max(Math.abs(rgba[k]-r),Math.abs(rgba[k+1]-g),Math.abs(rgba[k+2]-b))>42) return;
    visited[index]=1;
    queue[used++]=index;
  }
  for (let i=0;i<used;i++) {
    const index=queue[i], x=index%width, y=Math.floor(index/width);
    if (transparent && (x===0 || x===width-1 || y===0 || y===height-1)) return {error:'Close the outline, then tap inside to fill it.'};
    if (x>0) enqueue(index-1);
    if (x+1<width) enqueue(index+1);
    if (y>0) enqueue(index-width);
    if (y+1<height) enqueue(index+width);
  }
  if (edge?.underpaint) {
    // Grow into the painted side of the antialiased boundary. Stop as soon as
    // its coverage drops again, so a thin outline never grows into open space.
    let start=0, end=used;
    function extend(from,to) {
      if(visited[to]) return;
      const pigment=edge.pigments || rgba;
      const a=pigment[to*4+3];
      if(a<32 || a+12<pigment[from*4+3]) return;
      visited[to]=1;queue[used++]=to;
    }
    const overlap=Math.min(4,Math.max(1,Math.ceil(Math.max(width,height)/300)));
    for(let step=0;step<overlap && start<end;step++) {
      for(let i=start;i<end;i++) {
        const from=queue[i],x=from%width,y=Math.floor(from/width);
        if(x>0) extend(from,from-1);
        if(x+1<width) extend(from,from+1);
        if(y>0) extend(from,from-width);
        if(y+1<height) extend(from,from+width);
      }
      start=end;end=used;
    }
  }
  const points=[], rowHeight=extentY/height;
  for (let y=0;y<height;y++) {
    for (let x=0;x<width;) {
      if (!visited[y*width+x]) { x++; continue; }
      const from=x++;
      while (x<width && visited[y*width+x]) x++;
      if (points.length+2>pointBudget) return {error:'This area is too detailed to fill. Try a smaller shape.'};
      points.push([extentX*from/width,y*rowHeight],[extentX*x/width,y*rowHeight]);
    }
  }
  return {stroke:{brush:'fill',width:1,color,points,rowHeight,...(edge?.underpaint ? {underpaint:true} : {})}};
}

export function fillCanvasRegion(canvas,units,point,color,pointBudget,foreground=null) {
  const extentX=Math.min(25000,1000*canvas.width/units.width);
  const extentY=Math.min(25000,1000*canvas.height/units.height);
  const px=Math.min(canvas.width-1,Math.max(0,Math.floor(point[0]*canvas.width/extentX)));
  const py=Math.min(canvas.height-1,Math.max(0,Math.floor(point[1]*canvas.height/extentY)));
  const pigments=(foreground || canvas).getContext('2d');
  const underpaint=pigments.getImageData(px,py,1,1).data[3]<42;
  const sample=document.createElement('canvas');
  // Keep diagonals smooth at wall scale. If the drawing is nearly full, retry
  // at a coarser analysis resolution before rejecting the stored span budget.
  for(const maxDimension of [896,448,224]) {
    const scale=Math.min(1,maxDimension/Math.max(canvas.width,canvas.height));
    const width=sample.width=Math.max(1,Math.round(canvas.width*scale));
    const height=sample.height=Math.max(1,Math.round(canvas.height*scale));
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(canvas,0,0,width,height);
    const x=Math.min(width-1,Math.floor(px*scale)), y=Math.min(height-1,Math.floor(py*scale));
    const rgba=ctx.getImageData(0,0,width,height).data;
    let pigments=rgba;
    if(underpaint && foreground) {
      ctx.clearRect(0,0,width,height);ctx.drawImage(foreground,0,0,width,height);
      pigments=ctx.getImageData(0,0,width,height).data;
    }
    const result=floodRegion(rgba,width,height,x,y,extentX,extentY,color,pointBudget,{underpaint,pigments});
    if (!result.error?.includes('too detailed') || maxDimension===224) return result;
  }
}

// Connect consecutive runs at their shared midpoint. The outer contour then
// follows the sampled diagonal instead of exposing a staircase at larger zoom.
function underpaintPath(ctx,stroke,w,h) {
  const row=stroke.rowHeight*h/1000, rows=[];
  for(let i=0;i<stroke.points.length;i+=2) {
    const y=stroke.points[i][1]*h/1000;
    if(!rows.length || y!==rows.at(-1).y) rows.push({y,spans:[]});
    rows.at(-1).spans.push({left:stroke.points[i][0]*w/1000,right:stroke.points[i+1][0]*w/1000});
  }
  function neighbor(edge,value,other) {
    if(!other) return value;
    const spans=other.spans;
    let lo=0,hi=spans.length;
    while(lo<hi) {const mid=(lo+hi)>>1;if(spans[mid][edge]<value)lo=mid+1;else hi=mid;}
    const next=spans[lo]?.[edge] ?? Infinity,prev=spans[lo-1]?.[edge] ?? -Infinity;
    const close=value-prev<next-value ? prev : next;
    return Math.abs(value-close)<=row*1.65 ? (value+close)/2 : value;
  }
  for(let i=0;i<rows.length;i++) {
    const {y,spans}=rows[i];
    const above=Math.abs(y-rows[i-1]?.y-row)<.0001 ? rows[i-1] : null;
    const below=Math.abs(rows[i+1]?.y-y-row)<.0001 ? rows[i+1] : null;
    for(const {left,right} of spans) {
      ctx.moveTo(neighbor('left',left,above),y);
      ctx.lineTo(neighbor('right',right,above),y);
      ctx.lineTo(right,y+row/2);
      ctx.lineTo(neighbor('right',right,below),y+row);
      ctx.lineTo(neighbor('left',left,below),y+row);
      ctx.lineTo(left,y+row/2);ctx.closePath();
    }
  }
}

export function paintFill(ctx,stroke,width,height) {
  ctx.save();
  ctx.fillStyle=stroke.color;
  ctx.beginPath();
  if(stroke.underpaint) underpaintPath(ctx,stroke,width,height);
  else for (let i=0;i<stroke.points.length;i+=2) {
    const [x,y]=stroke.points[i], end=stroke.points[i+1][0];
    ctx.rect(x*width/1000,y*height/1000,(end-x)*width/1000,stroke.rowHeight*height/1000);
  }
  ctx.fill();
  ctx.restore();
}
