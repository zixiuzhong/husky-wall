import {bottleSections, innerSections, glassFoot, cameraPitch, cameraUp, sculptedShapes} from './bottle-model.js';
import {createMeshRenderer} from './bottle-mesh-gl.js';

const vertex='attribute vec2 a_position;void main(){gl_Position=vec4(a_position,0.,1.);}';
const fragment=`
precision highp float;
uniform vec2 viewport;
uniform float scale, roll, nod, glass, elapsed, wave, warning;
uniform vec2 slopes, levels;
uniform vec3 pigment;
uniform vec4 sections[15];
uniform vec2 tangents[15];
uniform vec4 footRims, underside;
uniform vec3 bubbles[10];
const vec3 eye=vec3(0.,${cameraPitch.toFixed(6)},${cameraUp.toFixed(6)});
const vec3 up=vec3(0.,${cameraUp.toFixed(6)},-${cameraPitch.toFixed(6)});
const float INF=200.;
vec3 local(vec3 p) {
  float c=cos(roll),s=sin(roll),a=cos(nod),b=sin(nod);
  vec3 q=vec3(c*p.x+s*p.y,-s*p.x+c*p.y,p.z);
  return vec3(q.x,a*q.y+b*q.z,-b*q.y+a*q.z);
}
vec3 world(vec3 p) {
  float c=cos(roll),s=sin(roll),a=cos(nod),b=sin(nod);
  vec3 q=vec3(p.x,a*p.y-b*p.z,b*p.y+a*p.z);
  return vec3(c*q.x-s*q.y,s*q.x+c*q.y,q.z);
}
struct Hit {float nearT;float farT;vec3 normal;float cap;};
void record(inout Hit h,float t,vec3 n,float cap){
  if(t<=0.)return;
  if(t<h.nearT){h.nearT=t;h.normal=n;h.cap=cap;}
  h.farT=max(h.farT,t);
}
void side(inout Hit hit,vec3 o,vec3 d,float t,vec2 a,vec2 b,float slopeA,float slopeB){
  vec3 pos=o+d*t;
  if(pos.y<a.x-.00004 || pos.y>b.x+.00004)return;
  float u=clamp((pos.y-a.x)/(b.x-a.x),0.,1.);
  float slope=mix(slopeA,slopeB,u);
  record(hit,t,normalize(vec3(normalize(pos.xz+vec2(.000001)).x,-slope,normalize(pos.xz+vec2(.000001)).y)),0.);
}
void frustum(inout Hit hit,vec3 o,vec3 d,vec2 a,vec2 b,float slopeA,float slopeB) {
  if(max(o.y+d.y*2.,o.y+d.y*5.8)<a.x || min(o.y+d.y*2.,o.y+d.y*5.8)>b.x)return;
  float k=(b.y-a.y)/(b.x-a.x),r=a.y+k*(o.y-a.x),v=k*d.y;
  float A=dot(d.xz,d.xz)-v*v,B=dot(o.xz,d.xz)-r*v,C=dot(o.xz,o.xz)-r*r;
  float disc=B*B-A*C;
  if(disc<0.)return;
  if(abs(A)<.00001) {if(abs(B)>.00001)side(hit,o,d,-.5*C/B,a,b,slopeA,slopeB);return;}
  float root=sqrt(disc);
  side(hit,o,d,(-B-root)/A,a,b,slopeA,slopeB);
  side(hit,o,d,(-B+root)/A,a,b,slopeA,slopeB);
}
void disk(inout Hit h,vec3 o,vec3 d,vec2 hr,float hole,float dir){
  if(abs(d.y)<.00001)return;
  float t=(hr.x-o.y)/d.y;float r=length((o+d*t).xz);
  if(r<=hr.y && r>=hole)record(h,t,vec3(0.,dir,0.),dir);
}
float water(vec2 p,float h){
  return h+dot(slopes,p)+wave*(sin(7.*p.x+elapsed*5.)*.63+sin(9.*p.y-elapsed*4.)*.37);
}
float field(vec3 p,float h){return p.y-water(p.xz,h);}
vec3 surfaceNormal(vec2 p){
  return normalize(vec3(-slopes.x-wave*4.41*cos(7.*p.x+elapsed*5.),1.,-slopes.y-wave*3.33*cos(9.*p.y-elapsed*4.)));
}
vec2 fluidHit(vec3 origin,vec3 direction,Hit inner,float height){
  if(height< -1.6 || inner.farT<=inner.nearT)return vec2(INF,0.);
  float lo=inner.nearT,hi=inner.farT;
  if(field(origin+direction*lo,height)<=0.)return vec2(lo,0.);
  if(field(origin+direction*hi,height)>0.)return vec2(INF,0.);
  for(int i=0;i<9;i++){
    float mid=.5*(lo+hi);
    if(field(origin+direction*mid,height)>0.)lo=mid;else hi=mid;
  }
  return vec2(.5*(lo+hi),1.);
}
// Two broad studio softboxes and a narrow rim strip reflected in the curved wall.
float softbox(vec3 r,vec3 axis,float span,float lengthY){
  vec3 v=normalize(axis);vec3 across=normalize(cross(vec3(0.,1.,0.),v));vec3 vert=cross(v,across);
  float along=dot(r,v);vec2 uv=vec2(dot(r,across),dot(r,vert))/max(.08,along);
  return smoothstep(.02,.28,along)*(1.-smoothstep(span*.49,span,abs(uv.x)))*(1.-smoothstep(lengthY*.51,lengthY,abs(uv.y)));
}
float ringLight(vec3 point,vec2 ring,float width) {
  float distanceToRim=distance(vec2(point.y,length(point.xz)),ring);
  return 1.-smoothstep(width*.2,width,distanceToRim);
}
void main(){
  vec2 screen=(gl_FragCoord.xy-.5*viewport)/scale;
  if(abs(screen.x)>1.22||abs(screen.y)>1.24)discard;
  vec3 origin=vec3(screen.x,0.,0.)+up*screen.y+eye*4., dir=-eye;
  vec3 o=local(origin),d=local(dir);
  Hit outer=Hit(INF,0.,vec3(0.,0.,1.),0.),inner=outer;
  for(int i=0;i<14;i++){
    vec4 a=sections[i],b=sections[i+1];
    frustum(outer,o,d,a.xy,b.xy,tangents[i].x,tangents[i+1].x);
    frustum(inner,o,d,a.zw,b.zw,tangents[i].y,tangents[i+1].y);
  }
  // A weight-bearing annulus and a recessed center reveal the underside on a tilt.
  disk(outer,o,d,sections[0].xy,underside.y,-1.);
  float bevelSlope=(underside.w-underside.y)/(underside.z-underside.x);
  frustum(outer,o,d,underside.xy,underside.zw,bevelSlope,bevelSlope);
  disk(outer,o,d,underside.zw,0.,-1.);
  disk(outer,o,d,sections[14].xy,sections[14].w,1.);
  disk(inner,o,d,sections[0].zw,0.,-1.);
  disk(inner,o,d,sections[14].zw,0.,1.);
  if(outer.nearT>=INF)discard;
  vec3 n=world(outer.normal); if(dot(n,eye)<0.)n=-n;
  float facing=clamp(dot(n,eye),0.,1.),fres=pow(1.-facing,2.);
  vec3 reflected=reflect(dir,n);
  float white=softbox(reflected,vec3(-.87,.28,.56),.185,1.15)+.57*softbox(reflected,vec3(.71,.56,.47),.115,.79);
  float longReflection=softbox(reflected,vec3(-.96,.08,-.41),.095,1.18);
  vec3 pale=vec3(.96);
  float shell=inner.nearT<INF?clamp((inner.nearT-outer.nearT)*2.,0.,1.):1.;
  float alpha=clamp(.018+glass*.018+shell*.18+fres*.56,0.,.86);
  vec3 result=mix(pale,vec3(.22),fres*.79+shell*.17);
  float heel=1.-smoothstep(.02,.21,(o+d*outer.nearT).y-sections[0].x);
  result=mix(result,vec3(.42),heel*.20);
  if(outer.cap>0.) {result=mix(vec3(.99),pale,.46);alpha=.58;}
  if(inner.nearT<outer.nearT && inner.cap>.5) {result=mix(pale,vec3(.32),.32); alpha=.20;}
  vec2 reserve=fluidHit(origin,dir,inner,levels.y);
  vec2 ink=fluidHit(origin,dir,inner,levels.x);
  bool black=ink.x<=reserve.x+.002;
  vec2 hit=black?ink:reserve;
  if(hit.x<INF){
    vec3 pos=origin+dir*hit.x;
    vec3 fn=hit.y>.5?surfaceNormal(pos.xz):world(inner.normal);
    float diffuse=.42+.54*max(dot(fn,normalize(vec3(-.7,.84,.63))),0.);
    vec3 dye=black?pigment:vec3(.50,.53,.51);
    result=dye*(.62+.48*diffuse);
    float backlit=clamp(1.-(inner.farT-hit.x)*1.75,0.,1.);
    result=mix(result,mix(dye,vec3(.81),.48),backlit*.48);
    if(hit.y>.5){
      vec3 rr=reflect(dir,fn);
      float glint=softbox(rr,vec3(-.12,.57,-.85),.85,.35);
      float capDepth=clamp((hit.x-inner.nearT)*.95,0.,1.);
      result=mix(result,vec3(.81),.10+.20*capDepth+.23*glint);
      float meniscus=1.-smoothstep(.004,.021,(hit.x-inner.nearT)*.38);
      result=mix(result,vec3(.90),meniscus*.65);
    }
    for(int i=0;i<10;i++){
      vec3 b=bubbles[i];float rr=length(screen-b.xy)/max(.00001,b.z);
      if(b.z>0.&&rr<1.){
        float rim=smoothstep(.55,.89,rr)*(1.-smoothstep(.89,1.,rr));float glint=1.-smoothstep(0.,.36,length((screen-b.xy)/b.z-vec2(-.33,.42)));
        result=mix(result,vec3(.97),.53*rim+.84*glint);
      }
    }
    alpha=.99;
  }
  vec3 outside=o+d*outer.nearT;
  vec3 radialNormal=normalize(vec3(outside.x,0.,outside.z)+vec3(.00001,0.,0.));
  float key=clamp(.48+.52*dot(world(radialNormal),normalize(vec3(-.82,.18,.54))),0.,1.);
  // The silicate edge and the polished heel sit in front of the dye. Reapplying
  // the glass here keeps the base legible even over a full or reserved tank.
  float sidelight=smoothstep(.40,.93,1.-facing);
  result=mix(result,mix(vec3(.23),vec3(.94),key),sidelight*(.40+.16*glass));
  vec3 edgeTone=vec3(.31), glint=vec3(.98);
  float rimWidth=max(.018,1.25/scale);
  float outerRim=ringLight(outside,footRims.xy,rimWidth*1.6);
  float outerGlint=ringLight(outside,footRims.xy,rimWidth*.68);
  if(hit.x>=INF && outer.farT>outer.nearT){
    float backRim=ringLight(o+d*outer.farT,footRims.xy,rimWidth*1.3);
    if(inner.farT>0.)backRim=max(backRim,ringLight(o+d*inner.farT,footRims.zw,rimWidth));
    result=mix(result,edgeTone,.40*backRim);
    alpha=max(alpha,.45*backRim);
  }
  result=mix(result,edgeTone,outerRim*.62);
  result=mix(result,glint,outerGlint*(.22+.66*key));
  alpha=max(alpha,outerRim*(.69+.12*glass));
  if(inner.nearT<INF){
    vec3 inside=o+d*inner.nearT;
    float floorRim=ringLight(inside,footRims.zw,rimWidth*1.5);
    result=mix(result,mix(edgeTone,glint,.42+.51*key),floorRim*.73);
    alpha=max(alpha,floorRim*.70);
    // At a steep downward angle the bottom annulus passes behind the dye.
    // The near tangent to the cavity still catches a second, brighter edge.
    float lowerWall=1.-smoothstep(.16,.55,inside.y-sections[0].z);
    float chord=inner.farT-inner.nearT;
    float caustic=lowerWall*(1.-smoothstep(.06,.49,chord));
    result=mix(result,mix(pale,glint,key),caustic*(.50+.27*glass));
    float innerGlint=1.-smoothstep(.018,.095,abs(chord-.32));
    result=mix(result,glint,innerGlint*lowerWall*(.18+.28*key));
    alpha=max(alpha,.71*caustic);
  }
  float bevelLight=softbox(reflected,vec3(-.20,-.78,-.61),.91,.22);
  float lowerWall=1.-smoothstep(.24,.52,outside.y-sections[0].x);
  result=mix(result,glint,bevelLight*lowerWall*(.42+.32*glass));
  if(outer.cap<-.5){
    float contactEdge=ringLight(outside,underside.xy,rimWidth);
    result=mix(result,pale,.26+.12*glass);
    result=mix(result,mix(edgeTone,glint,key),contactEdge*.82);
    alpha=max(alpha,.27+contactEdge*.38);
  }
  result=mix(result,vec3(1.),clamp(white*(.39+.26*glass)+longReflection*.66,0.,.91));
  alpha=max(alpha,.7*white+longReflection*.7);
  if(inner.nearT<INF && inner.cap<.5){
    vec3 normal2=world(inner.normal);
    float secondary=softbox(reflect(dir,normal2),vec3(-.77,.36,.57),.048,.92);
    result=mix(result,vec3(.93),secondary*.24);
  }
  if(warning>.5)result=mix(result,vec3(.87,.09,.085),clamp(fres*.85+shell*.57+white*.1,.06,.9));
  gl_FragColor=vec4(result,clamp(alpha,0.,1.));
}`;

function glProgram(gl,vertexSource,fragmentSource){
  const program=gl.createProgram();
  const shaders=[];
  try {
    for(const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]){
      const shader=gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error('Bottle shader unavailable: '+gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Bottle shader unavailable');
    return program;
  } catch(error){gl.deleteProgram(program);throw error;}
  finally{for(const shader of shaders)gl.deleteShader(shader);}
}
function createProfileRenderer(gl,canvas) {
  const program=glProgram(gl,vertex,fragment);
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const a=gl.getAttribLocation(program,'a_position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
  const u=Object.fromEntries(['viewport','scale','roll','nod','glass','elapsed','wave','warning','slopes','levels','pigment','sections','tangents','bubbles','footRims','underside'].map(n=>[n,gl.getUniformLocation(program,n+(['sections','tangents','bubbles'].includes(n)?'[0]':''))]));
  let profile='';
  return {
    draw(frame) {
      const {w,h,scale,roll,nod,sx,sz,liquid,total,settings,wave,time,bubbles,over}=frame;
      if(w!==canvas.width||h!==canvas.height){canvas.width=w;canvas.height=h;}
      gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      const key=settings.shape+':'+settings.glass;
      if(key!==profile){
        const out=bottleSections(settings.shape),inside=innerSections(settings.shape,settings.glass);
        const foot=glassFoot(out,inside);
        gl.uniform4f(u.footRims,...foot.heel,...foot.floor);
        gl.uniform4f(u.underside,...foot.contact,...foot.recess);
        const tangent=(arr,i)=>{const a=arr[Math.max(0,i-1)],b=arr[Math.min(arr.length-1,i+1)];return (b[1]-a[1])/(b[0]-a[0]);};
        gl.uniform4fv(u.sections,new Float32Array(out.flatMap((p,i)=>[...p,...inside[i]])));
        gl.uniform2fv(u.tangents,new Float32Array(out.flatMap((_,i)=>[tangent(out,i),tangent(inside,i)])));profile=key;
      }
      gl.uniform2f(u.viewport,w,h);gl.uniform1f(u.scale,scale);gl.uniform1f(u.roll,roll);gl.uniform1f(u.nod,nod);
      gl.uniform1f(u.glass,settings.glass);gl.uniform1f(u.elapsed,time);gl.uniform1f(u.wave,wave);
      gl.uniform1f(u.warning,over?1:0);gl.uniform2f(u.slopes,sx,sz);gl.uniform2f(u.levels,liquid,total);
      const color=settings.pigment;
      gl.uniform3f(u.pigment,parseInt(color.slice(1,3),16)/255,parseInt(color.slice(3,5),16)/255,parseInt(color.slice(5,7),16)/255);
      gl.uniform3fv(u.bubbles,bubbles);
      gl.drawArrays(gl.TRIANGLES,0,3);
    },
    dispose(){
      gl.disableVertexAttribArray(a);
      gl.deleteBuffer(buffer);gl.deleteProgram(program);
    }
  };
}

export function createBottleGL(canvas,initialShape) {
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:false,depth:true,stencil:false,
    antialias:sculptedShapes.includes(initialShape),powerPreference:'low-power'});
  if(!gl)return null;
  let renderer,meshMode;
  function select(shape){
    const next=sculptedShapes.includes(shape);
    if(renderer && next===meshMode)return;
    renderer?.dispose();renderer=null;
    renderer=next ? createMeshRenderer(gl,canvas,glProgram) : createProfileRenderer(gl,canvas);
    meshMode=next;
  }
  try {select(initialShape);}catch(error){gl.getExtension('WEBGL_lose_context')?.loseContext();throw error;}
  return {
    draw(frame){select(frame.settings.shape);return renderer.draw(frame);},
    dispose(){
      if(gl.isContextLost())return;
      renderer?.dispose();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
}
