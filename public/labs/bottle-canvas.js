// Software projection of the same lathed geometry for browsers without WebGL.
import {projectSculpture,paintSculpture} from './bottle-sculpture.js';
import {bottlePoint,bottleSections,innerSections,glassFoot,rotateBottle,mouthFacing,cameraPitch,cameraUp,projectBottle} from './bottle-model.js';
const tau=2*Math.PI;
const screen=p=>[p[0],p[1]*cameraUp-p[2]*cameraPitch];
function scan(edges) {
  const rows=new Map();
  for(const [a,b] of edges) {
    const ya=a[1]*165,yb=b[1]*165;
    if(Math.abs(ya-yb)<.0001)continue;
    for(let y=Math.ceil(Math.min(ya,yb));y<=Math.floor(Math.max(ya,yb));y++) {
      const x=a[0]+(b[0]-a[0])*(y-ya)/(yb-ya), row=rows.get(y);
      if(!row)rows.set(y,[x,x]);else {row[0]=Math.min(row[0],x);row[1]=Math.max(row[1],x);}
    }
  }
  const ys=[...rows.keys()].sort((a,b)=>a-b);
  return [...ys.map(y=>[rows.get(y)[0],y/165]),...ys.reverse().map(y=>[rows.get(y)[1],y/165])];
}
function shape(points) {
  const p=new Path2D();
  if(points.length){p.moveTo(...points[0]);for(const point of points.slice(1))p.lineTo(...point);p.closePath();}
  return p;
}
function ringArc([height,radius],start,end,roll,nod,bottleShape) {
  const path=new Path2D(),steps=Math.ceil(48*(end-start)/tau);
  for(let i=0;i<=steps;i++){
    const angle=start+(end-start)*i/steps;
    const point=projectBottle(...bottlePoint(bottleShape,height,radius,angle),roll,nod);
    if(i)path.lineTo(...point);else path.moveTo(...point);
  }
  return path;
}
export function bottleMesh(rows,roll,nod,makePath=true,bottleShape) {
  const rings=rows.map(([y,r])=>Array.from({length:36},(_,i)=>rotateBottle(...bottlePoint(bottleShape,y,r,tau*i/36),roll,nod)));
  const edges=[];
  for(let j=0;j<rings.length;j++){
    const ring=rings[j];
    for(let i=0;i<ring.length;i++){
      edges.push([ring[i],ring[(i+1)%ring.length]]);
      if(j)edges.push([ring[i],rings[j-1][i]]);
    }
  }
  const contour=scan(edges.map(([a,b])=>[screen(a),screen(b)]));
  return {edges,contour,outline:makePath ? shape(contour) : null,mouth:rings.at(-1).map(screen)};
}
export const projectedCavityContour=(sections,roll,nod,bottleShape)=>bottleMesh(sections,roll,nod,false,bottleShape).contour;
export function fluidSection(mesh,frame,level,asPath=true){
  const {sx,sz,time,wave}=frame, edges=[],cap=[];
  const field=p=>p[1]-level-sx*p[0]-sz*p[2]-wave*(.63*Math.sin(7*p[0]+5*time)+.37*Math.sin(9*p[2]-4*time));
  for(const [a,b] of mesh.edges){
    const va=field(a),vb=field(b);
    if(va>0 && vb>0)continue;
    if(va<=0&&vb<=0){edges.push([screen(a),screen(b)]);continue;}
    const t=va/(va-vb),p=screen(a.map((v,i)=>v+(b[i]-v)*t));
    cap.push(p);edges.push([screen(va<=0?a:b),p]);
  }
  if(cap.length){
    const mean=cap.reduce((p,c)=>[p[0]+c[0]/cap.length,p[1]+c[1]/cap.length],[0,0]);
    cap.sort((a,b)=>Math.atan2(a[1]-mean[1],a[0]-mean[0])-Math.atan2(b[1]-mean[1],b[0]-mean[0]));
    cap.forEach((pt,i)=>edges.push([pt,cap[(i+1)%cap.length]]));
  }
  const side=scan(edges);
  return asPath ? {side:shape(side),surface:shape(cap)} : {side,surface:cap};
}
export function createBottleCanvas(canvas){
  const ctx=canvas.getContext('2d');
  if(!ctx)return null;
  function gradient(...stops){
    const grad=ctx.createLinearGradient(-.7,0,.77,.12);stops.forEach(([at,color])=>grad.addColorStop(at,color));return grad;
  }
  return {
    draw(frame){
      const {w,h,scale,roll,nod,liquid,total,settings,over,bubbles}=frame;
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,w,h);ctx.setTransform(scale,0,0,-scale,w/2,h/2);
      const rows=bottleSections(settings.shape),inner=innerSections(settings.shape,settings.glass);
      const cavity=bottleMesh(inner,roll,nod,true,settings.shape);
      const sculpture=projectSculpture(settings.shape,roll,nod);
      const drawLiquid=(level,tint,reserved)=>{
        if(level<=-1.6)return;
        const part=fluidSection(cavity,frame,level);
        ctx.fillStyle=tint;ctx.fill(part.side);
        ctx.save();ctx.clip(part.side);
        ctx.fillStyle=gradient([0,'#071d25a0'],[.27,'#e5efe522'],[.53,'#10171206'],[1,'#0c191387']);
        ctx.fillRect(-2,-2,4,4);
        ctx.restore();
        ctx.fillStyle=reserved?'#a9b1ad':'#edf1f142';ctx.fill(part.surface);
        ctx.strokeStyle='#ffffff95';ctx.lineWidth=.005;ctx.stroke(part.surface);
        ctx.save();ctx.clip(part.side);
        for(let i=0;i<bubbles.length;i+=3) {
          if(!bubbles[i+2])continue;
          ctx.beginPath();ctx.arc(bubbles[i],bubbles[i+1],bubbles[i+2],0,tau);
          ctx.strokeStyle='#ffffffbf';ctx.lineWidth=.004;ctx.stroke();
        }
        ctx.restore();
      };
      if(sculpture){
        paintSculpture(ctx,sculpture.far);
        drawLiquid(total,'#89908c',true);drawLiquid(liquid,over?'#913c36':settings.pigment,false);
        paintSculpture(ctx,sculpture.near);
        return cavity.contour;
      }
      const outer=bottleMesh(rows,roll,nod,true,settings.shape);
      const foot=glassFoot(rows,inner);
      const front=Math.atan2(cameraUp*Math.cos(nod)-cameraPitch*Math.cos(roll)*Math.sin(nod),cameraPitch*Math.sin(roll));
      const facesCamera=mouthFacing(roll,nod);
      ctx.fillStyle=gradient([0,'#4446496b'],[.22,'#ffffff3f'],[.45,'#ffffff05'],[.73,'#e1e2e311'],[1,'#46484a65']);
      ctx.fill(outer.outline);
      // The rear half of each ring is visible through air or glass; ink covers it.
      ctx.strokeStyle='#4b4e5063';ctx.lineWidth=.013;
      for(const rim of [foot.heel,foot.floor])ctx.stroke(ringArc(rim,front+Math.PI/2,front+3*Math.PI/2,roll,nod,settings.shape));
      drawLiquid(total,'#89908c',true);drawLiquid(liquid,over?'#913c36':settings.pigment,false);
      ctx.strokeStyle=over?'#b32e26':'#525456bd';ctx.lineWidth=.012;ctx.stroke(outer.outline);
      ctx.strokeStyle='rgba(98,101,103,.38)';ctx.lineWidth=.008;ctx.stroke(cavity.outline);
      ctx.save();ctx.clip(outer.outline);
      const base=inner[0][0],low=projectBottle(0,base+.15,0,roll,nod);
      const shoulder=projectBottle(0,base+.55,0,roll,nod);
      const transmitted=ctx.createLinearGradient(...low,...shoulder);
      transmitted.addColorStop(0,'#ffffffc2');transmitted.addColorStop(1,'#ffffff00');
      ctx.strokeStyle=transmitted;ctx.lineWidth=.022+.014*settings.glass;ctx.stroke(cavity.outline);
      if(facesCamera<0){
        const contact=ringArc(foot.contact,0,tau,roll,nod,settings.shape);
        contact.closePath();
        ctx.fillStyle='#cbcbcb2b';ctx.fill(contact);
        ctx.strokeStyle='#5d6061a0';ctx.lineWidth=.013;ctx.stroke(contact);
        ctx.strokeStyle='#ffffffa8';ctx.stroke(ringArc(foot.recess,0,tau,roll,nod,settings.shape));
      }
      // At a high downward pitch the bulging belly hides part of the foot.
      const sideView=Math.sqrt(Math.max(0,1-facesCamera*facesCamera));
      for(const [rim,profile] of [[foot.heel,rows],[foot.floor,inner]]){
        const i=profile.findIndex(([y])=>y>=rim[0]),a=profile[i-1],b=profile[i];
        const slope=(b[1]-a[1])/(b[0]-a[0]);
        const half=Math.acos(Math.max(-1,Math.min(1,slope*facesCamera/Math.max(.001,sideView))));
        if(half<.02)continue;
        const arc=ringArc(rim,front-half,front+half,roll,nod,settings.shape);
        ctx.strokeStyle=over?'#a14137b3':'#494c4fb0';ctx.lineWidth=Math.max(.025,1.3/scale);ctx.stroke(arc);
        ctx.strokeStyle=gradient([0,'#ffffff00'],[.20,'#fffffff0'],[.46,'#ffffffad'],[.66,'#ffffff28'],[.89,'#ffffffbe'],[1,'#ffffff57']);
        ctx.lineWidth=Math.max(.011,.65/scale);ctx.stroke(arc);
      }
      ctx.restore();
      // Light strips follow the surface, including the shoulder and the neck.
      for(const [angle,width,opacity] of [[2.54,.066,.68],[.36,.035,.42]]) {
        const sample=(sign)=>rows.slice(1,11).map(([y,r],i,a)=>{
          const azimuth=angle+sign*width*(.18+.82*Math.sin(i/(a.length-1)*Math.PI));return projectBottle(...bottlePoint(settings.shape,y,r,azimuth),roll,nod);
        });
        ctx.fillStyle='rgba(255,255,255,'+opacity+')';ctx.fill(shape([...sample(-1),...sample(1).reverse()]));
      }
      // Once the mouth turns away, only the outer lip is visible from below.
      if(facesCamera>0){
        ctx.fillStyle=gradient([0,'#55575a75'],[.58,'#ffffffb8'],[1,'#77797b66']);
        const rim=new Path2D();rim.addPath(shape(outer.mouth));rim.addPath(shape(cavity.mouth));ctx.fill(rim,'evenodd');
        ctx.fillStyle='#62646616';ctx.fill(shape(cavity.mouth));
      }
      ctx.strokeStyle=over?'#9a342a':'#535658b8';ctx.lineWidth=.009;ctx.stroke(shape(outer.mouth));
      return cavity.contour;
    },
    dispose(){}
  };
}
