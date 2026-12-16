import {MIN_ART_EDGE,minFrameEdge,quotePost} from './ink-limits.js';

const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));

export function artworkScale(post,desired) {
  const {w,h,content:{space}}=post;
  const edge=minFrameEdge(post.kind);
  let min=Math.max(edge/w,edge/h), max=Math.min(1/w,1/h);
  if (space) {
    min=Math.max(min,MIN_ART_EDGE/space.w,MIN_ART_EDGE/space.h);
    max=Math.min(max,4/space.w,4/space.h);
  }
  return clamp(desired,min,max);
}

function scaledMark(post,scale) {
  const {content}=post,edge=minFrameEdge(post.kind);
  const scaled={...post,w:clamp(post.w*scale,edge,1),h:clamp(post.h*scale,edge,1),content:{...content}};
  if (content.space) scaled.content.space={w:clamp(content.space.w*scale,MIN_ART_EDGE,4),h:clamp(content.space.h*scale,MIN_ART_EDGE,4)};
  if (post.kind==='text') scaled.content.size=clamp(content.size*scale,.005,.3);
  return scaled;
}

// Use the same rounded quote as posting, including main-wall pricing and the
// painted area that remains visible after a crop. Always return a tested size.
export function fitArtworkToInk(post,budget,limits) {
  const measure=scale=>{
    const quote=quotePost(scaledMark(post,scale),limits);
    return {scale,quote,fits:!quote.error && quote.cost>0 && quote.cost<=budget};
  };
  const current=measure(1);
  if (current.fits) return current;
  const target=Math.floor(budget/current.quote.multiplier)*current.quote.multiplier;
  // Drawings and files scale uniformly down to a one-per-thousand edge.
  // Text can keep shrinking its font after its editing frame hits minimum size.
  let floor=artworkScale(post,0);
  if (post.kind==='text') floor=Math.min(floor,.005/post.content.size);
  const estimated=current.quote.cost && target>0 ? measure(clamp(Math.sqrt(target/current.quote.cost),floor,1)) : null;
  if (estimated?.fits && estimated.quote.cost===target) return estimated;
  let low=estimated?.fits ? estimated : measure(floor);
  let high=estimated && !estimated.fits && estimated.quote.cost>target ? estimated.scale : 1;
  // At very small sizes subpixel paint may vanish. Treat that as too small
  // during the search, so faint marks can still find a publishable scale.
  if (!low.fits && (low.quote.cost || low.quote.error)) return low;
  for (let i=0;i<12 && high-low.scale>.0001;i++) {
    const trial=measure((low.scale+high)/2);
    if (trial.fits || (!trial.quote.cost && !trial.quote.error)) low=trial;
    else high=trial.scale;
  }
  return low;
}

// Keep all payable samples, including the affordable part of a long final
// segment. Previously painted points are never rewritten by budget changes.
export function trimWetStroke(stroke,accepted,quote,budget) {
  const allowed=q=>!q.error && q.cost<=budget;
  const candidate=quote();
  if (allowed(candidate)) return {quote:candidate,stopped:false};
  const pending=stroke.points.splice(accepted);
  let low=0,high=pending.length, valid=quote();
  while (high-low>1) {
    const count=Math.floor((low+high)/2);
    stroke.points.length=accepted;
    stroke.points.push(...pending.slice(0,count));
    const trial=quote();
    if (allowed(trial)) { low=count;valid=trial; }
    else high=count;
  }
  stroke.points.length=accepted;
  stroke.points.push(...pending.slice(0,low));
  const from=stroke.points.at(-1),to=pending[low];
  if (from && to) {
    let left=0,right=1,last=null;
    for (let i=0;i<10 && Math.max(Math.abs(to[0]-from[0]),Math.abs(to[1]-from[1]))*(right-left)>1;i++) {
      const t=(left+right)/2, point=from.map((n,j)=>Math.round(n+(to[j]-n)*t));
      stroke.points.push(point);
      const trial=quote();
      stroke.points.pop();
      if (allowed(trial)) { left=t;last=point;valid=trial; }
      else right=t;
    }
    if (last && (last[0]!==from[0] || last[1]!==from[1])) stroke.points.push(last);
  }
  return {quote:valid,stopped:true,error:candidate.error};
}
