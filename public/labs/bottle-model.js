// World units are relative to the height of the bottle; positive Y is up.
export const bottleDefaults = Object.freeze({
  shape:'flask', scale:1.02, tilt:18, glass:0.55, pigment:'#202c31', viscosity:0.43, bubbles:0.64
});
export const sculptedShapes = ['octopus','writing','archive'];
const collectionShapes = ['flask','well','bulb',...sculptedShapes];
export const bottleSkin = id => collectionShapes.includes(id) ? id : null;
export function settingsForSkin(settings, id) {
  const base = normalizeBottleSettings(settings);
  if (!bottleSkin(id)) return base;
  return {...base,shape:id,tilt:sculptedShapes.includes(id) ? base.tilt*.55 : base.tilt};
}
export const clampBottle = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function normalizeBottleSettings(input={}) {
  const v=input || {};
  const number=(key,min,max) => typeof v[key]==='number' && Number.isFinite(v[key]) ?
    clampBottle(v[key],min,max) : bottleDefaults[key];
  return {
    shape:bottleSkin(v.shape) || bottleDefaults.shape,
    scale:number('scale',.78,1.22), tilt:number('tilt',-32,32), glass:number('glass',0,1),
    pigment:typeof v.pigment==='string' && /^#[\da-f]{6}$/i.test(v.pigment)?v.pigment.toLowerCase():bottleDefaults.pigment,
    viscosity:number('viscosity',0,1), bubbles:number('bubbles',0,1)
  };
}
// Sample a circular meridian. Revolving these points gives the ball a spherical belly
// while the small foot lets it sit flat and the neck keeps its original glass lip.
const ballRadius=.68,ballCenter=-.21;
const ballBelly=[-83,-71,-54,-36,-17,3,23,43,62,77].map(degrees=>{
  const angle=degrees*Math.PI/180;
  return [ballCenter+ballRadius*Math.sin(angle),ballRadius*Math.cos(angle)];
});
// The octopus mantle is a spherical blown chamber with a shallow foot: the
// eight short arms nest beneath it without adding to effective Ink capacity.
const mantle=[-73,-55,-38,-20,0,20,38,53,64,75].map(degrees=>{
  const angle=degrees*Math.PI/180;
  return [.041+.591*Math.sin(angle),.608*Math.cos(angle)];
});
const sections = {
  flask:[[-.88,.40],[-.86,.51],[-.82,.565],[-.74,.58],[-.62,.56],[-.22,.445],[.22,.302],[.41,.225],[.49,.148],[.56,.132],[.82,.130],[.838,.162],[.871,.172],[.904,.168],[.92,.148]],
  bulb:[...ballBelly,[.82,.139],[.838,.169],[.871,.179],[.904,.175],[.92,.158]],
  octopus:[...mantle,[.686,.127],[.727,.128],[.745,.156],[.782,.16],[.801,.143]],
  writing:[[-.73,.431],[-.709,.526],[-.658,.607],[-.568,.656],[-.433,.676],[-.246,.670],[-.097,.632],[.008,.563],[.084,.443],[.129,.26],[.166,.138],[.291,.134],[.307,.16],[.339,.166],[.353,.148]],
  archive:[[-.82,.39],[-.798,.478],[-.75,.503],[-.66,.51],[-.48,.51],[-.18,.51],[.12,.51],[.41,.51],[.55,.505],[.607,.491],[.626,.427],[.66,.13],[.727,.128],[.747,.15],[.776,.143]],
  well:[[-.78,.39],[-.754,.493],[-.70,.558],[-.62,.575],[-.45,.578],[-.15,.571],[.061,.55],[.19,.519],[.27,.438],[.333,.261],[.39,.198],[.58,.196],[.607,.242],[.658,.246],[.682,.216]]
};
export const bottleSections = shape => Object.hasOwn(sections,shape) ? sections[shape] : sections.flask;
// The book and keyboard use bevelled rectangular cross-sections. Their necks
// transition to a circular opening, just as a blown-glass object would.
const bodyForms = {
  writing:{depth:.60, power:.58, shoulder:.12, neck:.165, yaw:-.19},
  archive:{depth:.36, power:.22, shoulder:.609, neck:.661, yaw:.52}
};
export function bottlePoint(shape, height, radius, angle) {
  let x=Math.cos(angle), z=Math.sin(angle);
  const form=bodyForms[shape];
  if (form) {
    const box=clampBottle((form.neck-height)/(form.neck-form.shoulder),0,1);
    const power=1+(form.power-1)*box;
    x=Math.sign(x)*Math.pow(Math.abs(x),power);
    z=Math.sign(z)*Math.pow(Math.abs(z),power)*(1+(form.depth-1)*box);
    return turnSculpture(shape,[x*radius,height,z*radius]);
  }
  return [x*radius,height,z*radius];
}
export function turnSculpture(shape,[x,y,z]) {
  const angle=bodyForms[shape]?.yaw || 0;
  return [x*Math.cos(angle)+z*Math.sin(angle),y,z*Math.cos(angle)-x*Math.sin(angle)];
}
// A slight overhead view keeps the rows of glass keys visible at rest.
export const bottleRestPitch = shape => shape === 'writing' ? .10 : 0;
export const cameraPitch=.27;
export const cameraUp=Math.sqrt(1-cameraPitch*cameraPitch);
// Positive Z points toward the camera. Dragging down brings the mouth forward.
export const dragPitch = dy => clampBottle(dy*.007,-.58,.58);
export function mouthFacing(roll,nod) {
  return Math.cos(roll)*Math.cos(nod)*cameraPitch+Math.sin(nod)*cameraUp;
}
export function rotateBottle(x,y,z,roll,nod=0) {
  const a=Math.cos(nod), b=Math.sin(nod), c=Math.cos(roll), s=Math.sin(roll);
  const yy=a*y-b*z;
  return [c*x-s*yy,s*x+c*yy,b*y+a*z];
}
export function projectBottle(x,y,z,roll,nod=0) {
  const p=rotateBottle(x,y,z,roll,nod);
  return [p[0],p[1]*cameraUp-p[2]*cameraPitch];
}
export const glassThickness = value => .018+.032*value;
export function innerSections(shape,glass) {
  const outer=bottleSections(shape),thick=glassThickness(glass);
  const bottom=outer[0][0],floorThickness=.092+.048*glass;
  return outer.map(([h,r],i)=>{
    const rise=floorThickness*Math.max(0,1-(h-bottom)/.26);
    return [h+rise,Math.max(.035,r-thick-(i>10&&shape!=='well'?.014:0))];
  });
}
// Rings sit on the actual revolved profiles, including the much smaller Ball foot.
export function glassFoot(outer,inner) {
  function ringAt(profile,rise) {
    const height=profile[0][0]+rise;
    const i=profile.findIndex(row=>row[0]>=height);
    const [y,r]=profile[i-1],[nextY,nextR]=profile[i];
    return [height,r+(nextR-r)*(height-y)/(nextY-y)];
  }
  const [bottom,radius]=outer[0];
  return {
    heel:ringAt(outer,.052),floor:ringAt(inner,.027),
    contact:[bottom,radius*.79],recess:[bottom+radius*.075,radius*.54]
  };
}
// Each slice is a disk. This computes the fraction cut by an inclined gravity plane.
function diskFraction(cut) {
  if(cut<=-1) return 0;
  if(cut>=1) return 1;
  return .5+(Math.asin(cut)+cut*Math.sqrt(1-cut*cut))/Math.PI;
}
export function cavitySlices(inner,shape) {
  const slices=[];
  for(let j=1;j<inner.length;j++) {
    const [h0,r0]=inner[j-1],[h1,r1]=inner[j];
    const count=Math.max(1,Math.ceil((h1-h0)*28));
    for(let i=0;i<count;i++) {
      const t=(i+.5)/count, r=r0+(r1-r0)*t;
      const h=h0+(h1-h0)*t, thickness=(h1-h0)/count;
      if (!bodyForms[shape]) {slices.push([h,r,r*r*thickness]);continue;}
      const polygon=Array.from({length:36},(_,j)=>bottlePoint(shape,h,r,j*Math.PI/18));
      const triangles=polygon.map(([x,,z],j)=>{
        const [nextX,,nextZ]=polygon[(j+1)%polygon.length];
        return [x,z,nextX,nextZ,(x*nextZ-nextX*z)/2];
      });
      const area=triangles.reduce((sum,tri)=>sum+tri[4],0);
      slices.push([h,r,area*thickness,triangles,area]);
    }
  }
  return slices;
}
// A full wallet is the calibrated working fill of the tank. Leave enough air
// above the meniscus that the transparent shoulder and slosh remain visible.
export const workingFill=.73;
export function fluidLevel(slices,fraction,roll,nod,slopeX,slopeZ) {
  if(fraction<=0) return -2;
  // dot((-sx,1,-sz), worldPosition) = nx*x + ny*y + nz*z in the bottle.
  const c=Math.cos(roll),s=Math.sin(roll),cn=Math.cos(nod),sn=Math.sin(nod);
  const nx=s-slopeX*c, up=c+slopeX*s, ny=up*cn-slopeZ*sn, nz=-up*sn-slopeZ*cn;
  const radial=Math.hypot(nx,nz);
  let total=0;
  for(const row of slices) total+=row[2];
  // The two slab-shaped reservoirs need their actual cross-section under tilt.
  // Triangles projected onto gravity have a piecewise-quadratic area CDF.
  const projected=radial>.0001 && slices[0]?.[3] ? slices.map(row=>{
    const tris=row[3].map(([x,z,u,v,area])=>{
      const p=nx*x+nz*z,q=nx*u+nz*v,lo=Math.min(0,p,q),hi=Math.max(0,p,q);
      return [lo,p+q-lo-hi,hi,area/row[4]];
    });
    return {tris,low:Math.min(...tris.map(t=>t[0])),high:Math.max(...tris.map(t=>t[2]))};
  }) : null;
  // Glassware has an air pocket, including at a wallet balance of 100%.
  const target=total*workingFill*clampBottle(fraction,0,1);
  let lo=-1.5,hi=1.4;
  for(let k=0;k<15;k++) {
    const mid=(lo+hi)/2; let volume=0;
    for(let i=0;i<slices.length;i++) {
      const [h,r,weight]=slices[i], distance=mid-ny*h;
      if(!projected) {volume+=weight*(radial>.0001?diskFraction(distance/(r*radial)):Number(distance>=0));continue;}
      const {low,high,tris}=projected[i];
      if(distance<=low)continue;
      if(distance>=high){volume+=weight;continue;}
      let fraction=0;
      for(const [a,b,c,part] of tris) {
        if(distance>=c)fraction+=part;
        else if(distance>a)fraction+=part*(distance<b ?
          (distance-a)**2/((b-a)*(c-a)) : 1-(c-distance)**2/((c-b)*(c-a)));
      }
      volume+=fraction*weight;
    }
    if(volume<target) lo=mid;else hi=mid;
  }
  return (lo+hi)/2;
}
export function stepBottleMotion(m,target,dt,viscosity) {
  const oldRoll=m.roll, oldNod=m.nod;
  // Sub-step bounded elapsed time so backgrounding a tab cannot explode the spring.
  const steps=Math.ceil(Math.min(dt,.05)/.008), h=Math.min(dt,.05)/Math.max(1,steps);
  for(let i=0;i<steps;i++) {
    m.vr+=((target.roll-m.roll)*158-m.vr*20)*h;m.roll+=m.vr*h;
    m.vn+=((target.nod-m.nod)*158-m.vn*20)*h;m.nod+=m.vn*h;
    m.vx+=(-m.sx*(29+viscosity*15)-m.vx*(1.8+viscosity*8)-m.vr*2.6)*h;
    m.vz+=(-m.sz*(32+viscosity*15)-m.vz*(2+viscosity*8)-m.vn*2.4)*h;
    m.sx=clampBottle(m.sx+m.vx*h,-.49,.49); m.sz=clampBottle(m.sz+m.vz*h,-.32,.32);
  }
  return Math.abs(oldRoll-m.roll)+Math.abs(oldNod-m.nod);
}

// Fit the projected ring extents so the lip stays visible even during a wide drag.
export function bottleProjectionScale(shape,roll,nod,width,height,zoom) {
  const cr=Math.cos(roll),sr=Math.sin(roll),cn=Math.cos(nod),sn=Math.sin(nod);
  const rx=Math.hypot(cr,sr*sn),ry=Math.hypot(cameraUp*sr,cameraUp*cr*sn+cameraPitch*cn);
  let x=.001,y=.001;
  for(const [h,r] of bottleSections(shape)){
    x=Math.max(x,Math.abs(h*sr*cn)+r*rx);
    y=Math.max(y,Math.abs(h*(cameraUp*cr*cn-cameraPitch*sn))+r*ry);
  }
  const extents={
    octopus:[.82,-.79,.81,.81], writing:[.83,-.78,.94,.69], archive:[.63,-.86,.80,.31]
  }[shape];
  if (extents) {
    const [wide,low,high,deep]=extents;
    for (const vx of [-wide,wide]) for (const vy of [low,high]) for (const vz of [-deep,deep]) {
      const [px,py]=projectBottle(...turnSculpture(shape,[vx,vy,vz]),roll,nod);
      x=Math.max(x,Math.abs(px));y=Math.max(y,Math.abs(py));
    }
  }
  return Math.min(zoom*Math.min(width/1.72,height/2.13),.49*width/x,.49*height/y);
}
