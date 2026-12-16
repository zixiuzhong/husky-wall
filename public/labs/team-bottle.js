import { createBottleCanvas } from './bottle-canvas.js';
import { bottleDefaults, bottleRestPitch, bottleProjectionScale, cavitySlices, fluidLevel, innerSections, normalizeBottleSettings, settingsForSkin } from './bottle-model.js';
import { getPublishedSettings } from './settings.js';
import { glassReadingBox, paintTeamReading, teamReadingMarkup } from '../ink-reading.js';

// Cache a resting projection for each silhouette. Resizing a display canvas
// or opening the same roster in a dialog doesn't need an observer.
const width = 256, height = 304;
const shapes = ['flask','bulb','well'];
const studios = new WeakMap();
const drawings = new WeakMap();

function bottlePose(settings, pose, skin) {
  if (skin) {
    const recipe=settingsForSkin(settings,skin);
    return {settings:recipe,roll:recipe.tilt*Math.PI/180,nod:bottleRestPitch(recipe.shape)};
  }
  const shape = shapes[(shapes.indexOf(settings.shape)+pose)%shapes.length];
  const direction = settings.tilt < 0 ? -1 : 1;
  const tilt = [settings.tilt,-direction*(18+Math.abs(settings.tilt)*.35),direction*4][pose];
  return {settings:{...settings,shape,tilt},roll:tilt*Math.PI/180,nod:[0,.10,-.05][pose]};
}

export function updateTeamBottleRecipe(doc, preset) {
  const studio = studios.get(doc);
  if (!studio) return;
  studio.received = true;
  const settings = normalizeBottleSettings(preset);
  if (Object.keys(settings).every(key => settings[key] === studio.settings[key])) return;
  studio.settings = settings;
  for (const host of doc.querySelectorAll('[data-vessel="team"]')) drawings.get(host)?.();
}

function teamStudio(doc) {
  if (studios.has(doc)) return studios.get(doc);
  const studio = {doc,projections:new Map(),settings:bottleDefaults,received:false};
  studios.set(doc,studio);
  void getPublishedSettings('bottle').then(preset => {
    if (!studio.received) updateTeamBottleRecipe(doc,preset);
  }).catch(() => {}); // The built-in recipe also works offline.
  return studio;
}

function projectionFor(studio, pose) {
  if (studio.projections.has(pose)) return studio.projections.get(pose);
  const source = studio.doc.createElement('canvas');
  const renderer = createBottleCanvas(source);
  const projection = renderer && {source,renderer,frame:null};
  studio.projections.set(pose,projection);
  return projection;
}

function sharedFrame(projection, recipe, pose, state, skin) {
  const available = state.liquidFill, reserved = state.cost ? state.totalFill : 0, over = state.over > 0;
  const last = projection.frame;
  if (last && last.recipe === recipe && last.available === available && last.reserved === reserved && last.over === over) return last;
  const {settings,roll,nod} = bottlePose(recipe,pose,skin);
  const slices = cavitySlices(innerSections(settings.shape,settings.glass),settings.shape);
  const level = fraction => fluidLevel(slices,fraction,roll,nod,0,0);
  const scale = bottleProjectionScale(settings.shape,roll,nod,width,height,settings.scale);
  const contour=projection.renderer.draw({w:width,h:height,scale,roll,nod,sx:0,sz:0,time:0,wave:0,bubbles:[],
    liquid:level(available),total:level(reserved),over,settings});
  const readingBox=pose===0 ? glassReadingBox(contour.map(([x,y])=>[width/2+x*scale,height/2-y*scale])) : null;
  projection.frame = {recipe,available,reserved,over,readingBox};
  return projection.frame;
}

export function createTeamBottleDrawing(host, slot, createFallback, skin=null, showReading=slot===0) {
  const doc = host.ownerDocument;
  const pose = Number.isInteger(slot) && slot >= 0 ? slot%shapes.length : 0;
  let studio, projection, context;
  function vectorDrawing() {
    const {settings} = bottlePose(studio?.settings || bottleDefaults,pose,skin);
    return createFallback(settings.shape,settings.tilt,settings);
  }
  if (!doc?.defaultView?.Path2D) return vectorDrawing();
  const canvas = doc.createElement('canvas');
  try {
    studio = teamStudio(doc);
    projection = projectionFor(studio,skin || pose);
    if (projection) context = canvas.getContext('2d');
  } catch { /* Use the vector glass when canvas is unavailable. */ }
  if (!context) return vectorDrawing();
  canvas.width = width;
  canvas.height = height;
  canvas.className = 'team-ink-canvas';
  canvas.setAttribute('aria-hidden','true');
  context.globalCompositeOperation = 'copy';
  host.dataset.vessel = 'team';
  host.replaceChildren(canvas);
  let parts;
  if (showReading) {
    const reading=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    reading.setAttribute('class','team-reading-overlay');
    reading.setAttribute('viewBox','0 0 '+width+' '+height);
    reading.setAttribute('aria-hidden','true');
    reading.innerHTML=teamReadingMarkup;
    host.append(reading);
    parts=Object.fromEntries([...reading.querySelectorAll('[data-part]')].map(node=>[node.dataset.part,node]));
  }
  let state, shown, previous, fallback;
  function paint() {
    if (!state) return;
    if (!fallback) {
      try {
        const frame = sharedFrame(projection,studio.settings,pose,state,skin);
        if (frame !== shown) context.drawImage(projection.source,0,0);
        if (parts && (frame !== shown || state.left !== previous?.left || state.capacity !== previous?.capacity ||
            state.cost !== previous?.cost || state.over !== previous?.over)) {
          paintTeamReading(parts,state,frame.readingBox);
        }
        shown=frame;previous=state;
        return;
      } catch {
        drawings.delete(host);
        fallback = vectorDrawing();
      }
    }
    fallback(state);
  }
  drawings.set(host,paint);
  const update=value=>{state=value;paint();};
  update.dispose=()=>drawings.delete(host);
  return update;
}
