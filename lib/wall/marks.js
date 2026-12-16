import { WALL_TYPEFACES } from '../../public/wall-typefaces.js';
import { expect, string } from './http.js';
import { storedUploadType } from './uploads.js';
import { DEFAULT_LIMITS, MAX_DRAW_COORDINATE, MIN_ART_EDGE, minFrameEdge, quotePost } from '../../public/ink-limits.js';

const boards = new Set(['main', 'snell', 'exp', 'isec', 'ryder', 'iv', 'east-village',
  'west-village', 'stetson-speare', 'csc', 'engineering', 'richards', 'marino', 'ell', 'shillman', 'dodge']);
export function boardId(value) {
  expect(boards.has(value), 400, 'Choose a campus wall.');
  return value;
}
function number(value, min, max, message) {
  expect(Number.isFinite(value) && value >= min && value <= max, 400, message);
  return value;
}
function color(value) {
  expect(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), 400, 'Choose a valid ink color.');
  return value;
}
function textMark(data) {
  expect(typeof data.text === 'string' && [...data.text].length <= 2000, 400, 'Use up to 2,000 characters.');
  expect(/\S/u.test(data.text), 400, 'Write something first.');
  expect(typeof data.font === 'string' && Object.hasOwn(WALL_TYPEFACES, data.font), 400, 'Choose a typeface.');
  const size = number(data.size, 0.005, 0.3, 'Choose a valid type size.');
  const content = {text: data.text, font: data.font, color: color(data.color), size};
  if (data.strokeColor !== undefined) content.strokeColor = color(data.strokeColor);
  if (data.strokeEnabled !== undefined) {
    expect(typeof data.strokeEnabled === 'boolean', 400, 'Choose whether to show the text stroke.');
    content.strokeEnabled = data.strokeEnabled;
  }
  if (data.align !== undefined) {
    expect(['left','center','right'].includes(data.align), 400, 'Choose a text alignment.');
    content.align = data.align;
  }
  return {content};
}
function drawing(data) {
  expect(Array.isArray(data.strokes) && data.strokes.length > 0 && data.strokes.length <= 12000, 400, 'Add a brush stroke.');
  // A fixed coordinate frame lets the paper crop and grow independently of its ink.
  const space = data.space === undefined ? null : {
    w: number(data.space?.w, MIN_ART_EDGE, 4, 'Invalid drawing coordinate width.'),
    h: number(data.space?.h, MIN_ART_EDGE, 4, 'Invalid drawing coordinate height.')
  };
  const pointLimit = space ? MAX_DRAW_COORDINATE : 1000;
  let count = 0, hasInk = false;
  const strokes = data.strokes.map(stroke => {
    expect(stroke && ['pen', 'marker', 'chalk', 'spray-fine', 'spray-wide', 'skinny-cap', 'fat-cap', 'chisel', 'mop', 'dry-pastel', 'paint-roller', 'twin-tip', 'splatter-cap', 'fill', 'eraser'].includes(stroke.brush), 400, 'Choose a brush.');
    const width = number(stroke.width, 1, 36, 'Choose a valid brush width.');
    const ink = color(stroke.color);
    expect(Array.isArray(stroke.points) && stroke.points.length > 0, 400, 'Add a point to each stroke.');
    count += stroke.points.length;
    expect(count <= 12000, 400, 'Use up to 12,000 points in one drawing.');
    const points = stroke.points.map(point => {
      expect(Array.isArray(point) && point.length === 2, 400, 'Invalid drawing point.');
      const x = number(point[0], 0, pointLimit, 'Invalid drawing point.');
      const y = number(point[1], 0, pointLimit, 'Invalid drawing point.');
      return [x, y];
    });
    if (stroke.brush !== 'eraser') hasInk = true;
    const normalized = {brush: stroke.brush, color: ink, width, points};
    if (stroke.brush==='fill') {
      const rowHeight=number(stroke.rowHeight,0.00001,pointLimit,'Invalid paint fill.');
      expect(points.length%2===0,400,'Invalid paint fill.');
      for (let i=0;i<points.length;i+=2) {
        const [left,y]=points[i], [right,endY]=points[i+1], prev=points[i-1];
        expect(y===endY && right>left && y+rowHeight<=pointLimit+.00001,400,'Invalid paint fill.');
        expect(!prev || (y===prev[1] ? left>=prev[0] : y+.00001>=prev[1]+rowHeight),400,'Invalid paint fill.');
      }
      normalized.rowHeight=rowHeight;
      if (stroke.underpaint !== undefined) {
        expect(typeof stroke.underpaint==='boolean',400,'Invalid fill placement.');
        normalized.underpaint=stroke.underpaint;
      }
    } else if (stroke.brush!=='eraser') {
      if (stroke.flow!==undefined) normalized.flow=number(stroke.flow,20,100,'Invalid paint flow.');
      if (stroke.spread!==undefined) normalized.spread=number(stroke.spread,50,150,'Invalid paint spread.');
    }
    if ((stroke.brush.startsWith('spray-') || ['skinny-cap', 'fat-cap', 'mop', 'dry-pastel','splatter-cap'].includes(stroke.brush)) && stroke.seed !== undefined) {
      expect(Number.isInteger(stroke.seed) && stroke.seed >= 0 && stroke.seed <= 0xffffffff, 400, 'Invalid paint texture.');
      normalized.seed = stroke.seed;
    }
    return normalized;
  });
  expect(hasInk, 400, 'Add a brush stroke before publishing.');
  return {content: space ? {strokes, space} : {strokes}};
}
export async function normalizeMark(input, db, userId, limits = DEFAULT_LIMITS) {
  const board = boardId(input.board);
  const {kind, content: data} = input;
  expect(data && typeof data === 'object' && !Array.isArray(data), 400, 'Add something to your mark.');
  const x = number(input.x, 0, 1, 'Place the mark on the wall.');
  const y = number(input.y, 0, 1, 'Place the mark on the wall.');
  const w = number(input.w, minFrameEdge(kind), 1, 'Choose a valid mark width.');
  const h = number(input.h, minFrameEdge(kind), 1, 'Choose a valid mark height.');
  const rotation = number(input.rotation, -360, 360, 'Choose a valid rotation.');
  let mark;
  if (kind === 'text') mark = textMark(data);
  else if (kind === 'draw') mark = drawing(data);
  else {
    expect(kind === 'pdf', 400, 'Choose a mark type.');
    const fileId = string(data.fileId, 69, 'Upload a file first.');
    const file = await db.prepare("WITH owned AS (SELECT id,bytes FROM files WHERE id=? AND member_id=?) SELECT owned.*, EXISTS(SELECT 1 FROM files WHERE id GLOB ?) AS preview FROM owned").bind(fileId,userId,fileId+'/preview/*').first();
    const mediaType = file && storedUploadType(file.id);
    expect(mediaType, 400, 'Upload your file before publishing.');
    expect(data.mediaType === undefined || data.mediaType === mediaType, 400, 'The uploaded file has a different type.');
    const name = string(data.name, 200, 'Choose a valid filename.');
    mark = {content:{fileId, name, bytes:file.bytes, mediaType, url:'/api/files/'+fileId,...(file.preview?{hasPreview:true}:{})}};
  }
  const boardAspect=input.boardAspect;
  if (boardAspect !== undefined) expect(Number.isFinite(boardAspect) && boardAspect>0,400,'Invalid artwork frame.');
  const {cost,error} = quotePost({board,kind,w,h,boardAspect,content:mark.content},limits);
  expect(!error, 400, error);
  const normalized = {board, kind, x, y, w, h, rotation, content: mark.content, cost};
  expect(cost>0,400,'Add visible ink before publishing.');
  if (boardAspect !== undefined) normalized.boardAspect=boardAspect;
  return normalized;
}
