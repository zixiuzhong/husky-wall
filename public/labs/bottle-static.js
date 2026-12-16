// When a browser declines canvas, keep the selected collectible and its live
// balance. The SVG is a resting projection of the same solid surfaces.
import {bottleDefaults,innerSections,cavitySlices,fluidLevel,bottleProjectionScale,bottleRestPitch} from './bottle-model.js';
import {bottleMesh,fluidSection} from './bottle-canvas.js';
import {projectSculpture,sculptureImage} from './bottle-sculpture.js';
import {glassReadingBox,paintTeamReading,teamReadingMarkup} from '../ink-reading.js';

const n=value=>Number(value.toFixed(4));
const path=points=>points.length ? 'M'+points.map(([x,y])=>n(x)+' '+n(y)).join('L')+'Z' : '';
export function createSculptureStill(host,shape,tilt,reading,settings=bottleDefaults) {
  const w=256,h=304,roll=tilt*Math.PI/180,nod=bottleRestPitch(shape);
  const scale=bottleProjectionScale(shape,roll,nod,w,h,settings.scale);
  const inner=innerSections(shape,settings.glass), cavity=bottleMesh(inner,roll,nod,false,shape);
  const slices=cavitySlices(inner,shape),art=projectSculpture(shape,roll,nod);
  host.dataset.vessel='sculpture';
  host.innerHTML='<svg class="ink-vessel" viewBox="0 0 '+w+' '+h+'" aria-hidden="true" focusable="false"><g transform="translate(128 152) scale('+n(scale)+' '+n(-scale)+')" stroke-linejoin="round">'+
    sculptureImage(art.far,host.ownerDocument)+
    '<path data-part="reserve" fill="#909894"/><path data-part="reserve-surface" fill="#bbc3bc"/><path data-part="liquid" fill="'+settings.pigment+'"/><path data-part="liquid-surface" fill="#fafafa" fill-opacity=".23"/>'+
    sculptureImage(art.near,host.ownerDocument)+'</g>'+(reading?teamReadingMarkup:'')+'</svg>';
  const parts=Object.fromEntries([...host.querySelectorAll('[data-part]')].map(node=>[node.dataset.part,node]));
  const box=glassReadingBox(cavity.contour.map(([x,y])=>[w/2+x*scale,h/2-y*scale]));
  const still={sx:0,sz:0,time:0,wave:0};
  let last;
  function layer(part,fraction) {
    const level=fluidLevel(slices,fraction,roll,nod,0,0);
    const section=fluidSection(cavity,still,level,false);
    parts[part].setAttribute('d',path(section.side));
    parts[part+'-surface'].setAttribute('d',path(section.surface));
  }
  return state=>{
    if (!last || state.totalFill!==last.totalFill || Boolean(state.cost)!==Boolean(last.cost))
      layer('reserve',state.cost?state.totalFill:0);
    if (!last || state.liquidFill!==last.liquidFill)layer('liquid',state.liquidFill);
    parts.liquid.setAttribute('fill',state.over?'#913c36':settings.pigment);
    if (reading) paintTeamReading(parts,state,box);
    host.classList.toggle('is-over',state.over>0);host.classList.toggle('has-draft',state.cost>0);
    last=state;
  };
}
