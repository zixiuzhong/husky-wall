// A single indexed glass surface supplies both visible faces of the sculpture.
// The closed reservoir is only a depth mask for Ink; it never paints a second bottle.
import {bottlePoint,innerSections,cameraPitch,cameraUp} from './bottle-model.js';
import {getGlassMesh} from './bottle-glass-mesh.js';

const camera=`
const vec3 eye=vec3(0.,${cameraPitch.toFixed(8)},${cameraUp.toFixed(8)});
const vec3 up=vec3(0.,${cameraUp.toFixed(8)},-${cameraPitch.toFixed(8)});`;

const vertex=`precision highp float;
attribute vec3 a_position,a_normal;
uniform vec2 viewport;
uniform vec4 pose;
uniform float scale;
varying vec3 normal,worldPosition;
${camera}
vec3 turn(vec3 p) {
  vec3 q=vec3(p.x,pose.z*p.y-pose.w*p.z,pose.w*p.y+pose.z*p.z);
  return vec3(pose.x*q.x-pose.y*q.y,pose.y*q.x+pose.x*q.y,q.z);
}
void main() {
  vec3 p=turn(a_position);
  normal=turn(a_normal);
  worldPosition=p;
  gl_Position=vec4(2.*scale*vec2(p.x,dot(p,up))/viewport,-dot(p,eye)/3.,1.);
}`;

const normals=`
vec2 signPair(vec2 p){return vec2(p.x>=0.?1.:-1.,p.y>=0.?1.:-1.);}
vec2 packNormal(vec3 n) {
  n/=abs(n.x)+abs(n.y)+abs(n.z);
  return (n.z<0.?(1.-abs(n.yx))*signPair(n.xy):n.xy)*.5+.5;
}
vec3 unpackNormal(vec2 p) {
  vec2 v=p*2.-1.;
  vec3 n=vec3(v,1.-abs(v.x)-abs(v.y));
  if (n.z<0.) n.xy=(1.-abs(n.yx))*signPair(n.xy);
  return normalize(n);
}
vec2 packDepth(float d){float q=d*255.;return vec2(floor(q)/255.,fract(q));}
float depthOf(vec2 z){return dot(z,vec2(1.,1./255.));}`;

const depthFragment=`precision highp float;
varying vec3 normal;
uniform bool backNormal;
${normals}
void main(){
  vec2 depth=packDepth(gl_FragCoord.z);
  gl_FragColor=vec4(backNormal?packNormal(normalize(normal)):depth,depth);
}`;

const glassFragment=`precision highp float;
varying vec3 normal,worldPosition;
uniform sampler2D rearGlass,reservoir;
uniform vec2 viewport,slopes,levels;
uniform float scale,glass,elapsed,wave,warning;
uniform vec3 pigment,bubbles[10];
${camera}
${normals}

float panel(vec3 reflected,vec3 axis,float width,float height){
  vec3 center=normalize(axis);
  vec3 across=normalize(cross(vec3(0.,1.,0.),center));
  vec2 uv=vec2(dot(reflected,across),dot(reflected,cross(center,across)))/max(.05,dot(reflected,center));
  return smoothstep(.05,.25,dot(reflected,center))*
    (1.-smoothstep(width*.55,width,abs(uv.x)))*(1.-smoothstep(height*.68,height,abs(uv.y)));
}
vec4 coat(vec3 n,float wall,float rear){
  if(dot(n,eye)<0.) n=-n;
  float facing=max(.0,dot(n,eye)),fresnel=pow(1.-facing,1.65);
  // The studio cards are at a finite distance. One flat pane should only
  // reflect part of a card, especially when viewed through its broad face.
  vec3 reflection=normalize(reflect(-eye,n)+worldPosition*.27);
  float key=panel(reflection,vec3(-.70,.34,.70),.24,1.28);
  float strip=panel(reflection,vec3(.78,.30,.52),.13,.98);
  float rim=panel(reflection,vec3(-.93,.02,-.38),.115,1.38);
  // Dark cards flank the softboxes. Their broad reflection bends across the keys,
  // spine and arms, so the clear relief stays legible even on an almost white wall.
  float flagLeft=.62*smoothstep(.45,.94,-reflection.x);
  float flagRight=.37*smoothstep(.52,.96,reflection.x);
  float ground=.25*smoothstep(.28,.93,-reflection.y);
  float shade=clamp(flagLeft+flagRight+ground,0.,1.);
  float light=clamp(key+.78*strip+.84*rim,0.,1.);
  float edge=fresnel*(.91+.09*glass);
  float grazing=.14+.86*smoothstep(.09,.81,1.-facing);
  float density=.023+.071*wall+.62*edge+.52*shade*grazing;
  float alpha=clamp((density+.67*light*grazing)*mix(1.,.56,rear),0.,.95);
  vec3 tone=mix(vec3(.89,.92,.915),vec3(.115,.155,.17),clamp(.98*edge+.24*wall+1.06*shade,0.,1.));
  tone=mix(tone,vec3(.995),light);
  if(warning>.5) tone=mix(tone,vec3(.75,.12,.12),.10+.62*edge);
  return vec4(tone,alpha);
}
vec4 over(vec4 top,vec4 base) {
  float alpha=top.a+base.a*(1.-top.a);
  return vec4((top.rgb*top.a+base.rgb*base.a*(1.-top.a))/max(.0001,alpha),alpha);
}
float water(vec3 p,float level){
  return p.y-level-dot(slopes,p.xz)-wave*(.63*sin(7.*p.x+elapsed*5.)+.37*sin(9.*p.z-elapsed*4.));
}
// Return the optical distance to Ink and whether the first intersection is its meniscus.
vec2 hitLiquid(vec3 front,vec3 back,float level){
  if(level < -1.6) return vec2(2.,0.);
  if(water(front,level)<=0.)return vec2(0.,0.);
  if(water(back,level)>0.)return vec2(2.,0.);
  float a=0.,b=1.;
  for(int i=0;i<8;i++){
    float t=.5*(a+b);
    if(water(mix(front,back,t),level)>0.) a=t;else b=t;
  }
  return vec2(.5*(a+b),1.);
}
void main(){
  vec2 uv=gl_FragCoord.xy/viewport;
  vec4 back=texture2D(rearGlass,uv),fluid=texture2D(reservoir,uv);
  float frontZ=gl_FragCoord.z,backZ=depthOf(back.zw);
  float nearZ=depthOf(fluid.xy),farZ=depthOf(fluid.zw),liquidDepth=6.*max(0.,farZ-nearZ);
  float thickness=6.*max(0.,backZ-frontZ);
  float wall=clamp((thickness-liquidDepth)*1.8,0.,1.);
  vec3 rearN=unpackNormal(back.xy),frontN=normalize(normal);
  // Parallel panes transmit most of the background. Solid lobes and rounded seams
  // refract rays along a longer path as the two surface normals diverge.
  float bend=smoothstep(.06,1.5,1.+dot(frontN,rearN))*smoothstep(.02,.48,thickness);
  wall=clamp(wall+.58*bend,0.,1.);
  vec4 base=coat(rearN,wall,1.);
  vec2 screen=(gl_FragCoord.xy-.5*viewport)/scale;
  if(liquidDepth>.0003){
    vec3 offset=vec3(screen.x,0.,0.)+up*screen.y;
    vec3 nearPoint=offset+eye*(3.-6.*nearZ),farPoint=offset+eye*(3.-6.*farZ);
    vec2 reserve=hitLiquid(nearPoint,farPoint,levels.y),ink=hitLiquid(nearPoint,farPoint,levels.x);
    bool dyed=ink.x<=reserve.x+.0001;
    vec2 hit=dyed?ink:reserve;
    if(hit.x<1.01){
      vec3 dye=dyed?pigment:vec3(.51,.54,.53);
      float thin=1.-smoothstep(.018,.40,(1.-hit.x)*liquidDepth);
      vec3 color=mix(dye,dye*.70+.19,thin*.65);
      if(hit.y>.5){
        vec3 p=mix(nearPoint,farPoint,hit.x);
        vec3 n=normalize(vec3(-slopes.x-wave*4.41*cos(7.*p.x+elapsed*5.),1.,-slopes.y-wave*3.33*cos(9.*p.z-elapsed*4.)));
        float shimmer=panel(reflect(-eye,n),vec3(-.18,.56,-.82),.88,.35);
        float contact=1.-smoothstep(.002,.022,hit.x*liquidDepth*.41);
        color=mix(color,vec3(.84),.14+.21*shimmer+.34*contact);
      }
      for(int i=0;i<10;i++){
        vec3 b=bubbles[i];float d=length(screen-b.xy)/max(.00001,b.z);
        if(b.z>0. && d<1.) color=mix(color,vec3(.96),.68*smoothstep(.55,.82,d)*(1.-smoothstep(.82,1.,d)));
      }
      base=over(vec4(color,.985),base);
    }
  }
  gl_FragColor=over(coat(frontN,wall,0.),base);
}`;

function reservoirMesh(shape,glass) {
  const levels=innerSections(shape,glass),segments=96;
  const positions=[],indices=[];
  for(let j=0;j<levels.length;j++) {
    const [height,radius]=levels[j];
    for(let i=0;i<segments;i++){
      positions.push(...bottlePoint(shape,height,radius,2*Math.PI*i/segments));
      if(!j) continue;
      const a=(j-1)*segments+i,b=(j-1)*segments+(i+1)%segments;
      indices.push(a,b,a+segments,b,b+segments,a+segments);
    }
  }
  const last=(levels.length-1)*segments;
  for(let i=1;i<segments-1;i++) indices.push(0,i+1,i,last,last+i,last+i+1);
  return {positions:new Float32Array(positions),indices:new Uint16Array(indices)};
}

export function createMeshRenderer(gl,canvas,compile) {
  const programFor=(source,names)=>{
    const program=compile(gl,vertex,source);
    const uniforms=Object.fromEntries(['viewport','pose','scale',...names].map(name=>[name,gl.getUniformLocation(program,name==='bubbles'?'bubbles[0]':name)]));
    return {program,uniforms,position:gl.getAttribLocation(program,'a_position'),normal:gl.getAttribLocation(program,'a_normal')};
  };
  const depth=programFor(depthFragment,['backNormal']);
  let surface;
  try {surface=programFor(glassFragment,['rearGlass','reservoir','slopes','levels','glass','elapsed','wave','warning','pigment','bubbles']);}
  catch(error){gl.deleteProgram(depth.program);throw error;}
  const fbo=gl.createFramebuffer(),depthBuffer=gl.createRenderbuffer();
  const rearTex=gl.createTexture(),reservoirTex=gl.createTexture();
  const models=new Map();
  let interior=null,interiorKey='',previousPose='',targetWidth=0,targetHeight=0;

  function upload(target,values){
    const buffer=gl.createBuffer();gl.bindBuffer(target,buffer);gl.bufferData(target,values,gl.STATIC_DRAW);return buffer;
  }
  function uploadMesh(model){
    return {vertices:upload(gl.ARRAY_BUFFER,model.positions),normals:model.normals&&upload(gl.ARRAY_BUFFER,model.normals),
      faces:upload(gl.ELEMENT_ARRAY_BUFFER,model.indices),count:model.indices.length};
  }
  function releaseMesh(mesh){
    if(!mesh)return;
    gl.deleteBuffer(mesh.vertices);gl.deleteBuffer(mesh.faces);
    if(mesh.normals)gl.deleteBuffer(mesh.normals);
  }
  function activatePass(pass,frame){
    gl.useProgram(pass.program);
    const {roll,nod,scale,w,h}=frame,u=pass.uniforms;
    gl.uniform2f(u.viewport,w,h);gl.uniform1f(u.scale,scale);
    gl.uniform4f(u.pose,Math.cos(roll),Math.sin(roll),Math.cos(nod),Math.sin(nod));
  }
  function bind(pass,mesh){
    gl.bindBuffer(gl.ARRAY_BUFFER,mesh.vertices);
    gl.enableVertexAttribArray(pass.position);gl.vertexAttribPointer(pass.position,3,gl.FLOAT,false,0,0);
    if(mesh.normals){
      gl.bindBuffer(gl.ARRAY_BUFFER,mesh.normals);gl.enableVertexAttribArray(pass.normal);gl.vertexAttribPointer(pass.normal,3,gl.FLOAT,false,0,0);
    }else{
      gl.disableVertexAttribArray(pass.normal);gl.vertexAttrib3f(pass.normal,0,0,1);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.faces);
  }
  function draw(mesh){gl.drawElements(gl.TRIANGLES,mesh.count,gl.UNSIGNED_SHORT,0);}
  function sizeTargets(w,h){
    if(w===targetWidth && h===targetHeight)return;
    gl.activeTexture(gl.TEXTURE0);
    for(const tex of [rearTex,reservoirTex]){
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER,depthBuffer);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depthBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,rearTex,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Glass depth buffers unavailable');
    targetWidth=w;targetHeight=h;
  }
  return {
    draw(frame){
      const {w,h,settings}=frame;
      let model=models.get(settings.shape);
      if(!model){model=uploadMesh(getGlassMesh(settings.shape));models.set(settings.shape,model);}
      const cavityKey=settings.shape+':'+settings.glass;
      if(interiorKey!==cavityKey){
        releaseMesh(interior);interior=uploadMesh(reservoirMesh(settings.shape,settings.glass));interiorKey=cavityKey;
      }
      if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
      gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);
      gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);gl.depthMask(true);
      const pose=[w,h,frame.scale,frame.roll,frame.nod,cavityKey].join(',');
      if(pose!==previousPose){
        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);sizeTargets(w,h);
        for(const unit of [gl.TEXTURE0,gl.TEXTURE1]){gl.activeTexture(unit);gl.bindTexture(gl.TEXTURE_2D,null);}
        activatePass(depth,frame);
        // One texture retains both entry and exit distances through the reservoir.
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,reservoirTex,0);
        gl.clearDepth(1);gl.depthFunc(gl.LESS);gl.colorMask(true,true,true,true);
        gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.uniform1i(depth.uniforms.backNormal,0);bind(depth,interior);
        gl.colorMask(true,true,false,false);draw(interior);
        gl.clearDepth(0);gl.clear(gl.DEPTH_BUFFER_BIT);gl.depthFunc(gl.GREATER);gl.colorMask(false,false,true,true);draw(interior);
        // The opposite wall contributes a second, fainter reflection through clear glass.
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,rearTex,0);
        gl.colorMask(true,true,true,true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.uniform1i(depth.uniforms.backNormal,1);bind(depth,model);draw(model);
        previousPose=pose;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.clearDepth(1);gl.depthFunc(gl.LESS);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      activatePass(surface,frame);bind(surface,model);
      const u=surface.uniforms;
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,rearTex);gl.uniform1i(u.rearGlass,0);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,reservoirTex);gl.uniform1i(u.reservoir,1);
      gl.uniform2f(u.slopes,frame.sx,frame.sz);gl.uniform2f(u.levels,frame.liquid,frame.total);
      gl.uniform1f(u.glass,settings.glass);gl.uniform1f(u.elapsed,frame.time);gl.uniform1f(u.wave,frame.wave);
      gl.uniform1f(u.warning,frame.over?1:0);gl.uniform3fv(u.bubbles,frame.bubbles);
      const rgb=frame.over ? 0x913c36 : parseInt(settings.pigment.slice(1),16);
      gl.uniform3f(u.pigment,((rgb>>16)&255)/255,((rgb>>8)&255)/255,(rgb&255)/255);
      draw(model);
    },
    dispose(){
      for(const mesh of models.values())releaseMesh(mesh);
      releaseMesh(interior);gl.deleteTexture(rearTex);gl.deleteTexture(reservoirTex);
      gl.deleteFramebuffer(fbo);gl.deleteRenderbuffer(depthBuffer);
      for(const pass of [depth,surface]){
        gl.disableVertexAttribArray(pass.position);gl.disableVertexAttribArray(pass.normal);gl.deleteProgram(pass.program);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.DEPTH_TEST);gl.clearDepth(1);
      gl.colorMask(true,true,true,true);gl.activeTexture(gl.TEXTURE0);
    }
  };
}
