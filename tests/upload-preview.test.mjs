import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareWallUpload,staticImage,uploadThumbnailFor} from '../public/wall-upload-preview.js';

function source(bytes,type,name) {
  return new File([bytes,new Uint8Array(1300*1024)],name,{type});
}
const canvas={width:400,height:300,toBlob(done,type){done(new Blob([new Uint8Array(2048)],{type}));}};

test('image compression keeps transparent WebP and detects animations before transcoding',async()=>{
  const png=new Uint8Array(24);
  png.set([73,68,65,84],12);
  const sourceImage=source(png,'image/png','Sign.png');
  const {file,mediaType}=await prepareWallUpload(sourceImage,sourceImage.type,canvas);
  assert.equal(mediaType,'image/webp');
  assert.equal(file.name,'Sign.webp');
  assert.ok(file.size<sourceImage.size/10);
  png.set([97,99,84,76],12);
  const animated=source(png,'image/png','Dance.png');
  assert.equal((await prepareWallUpload(animated,animated.type,canvas)).file,animated);
  assert.equal(uploadThumbnailFor(animated).type,'image/webp');
  const webp=new Uint8Array(32);
  webp.set([86,80,56,88],12);
  webp[20]=2;
  assert.equal(await staticImage(source(webp,'image/webp','Wave.webp'),'image/webp'),false);
});

test('a full PDF remains intact and a first-page image is associated with it',async()=>{
  const pdf=new File(['%PDF-1.5'],'Portfolio.pdf',{type:'application/pdf'});
  const ready=await prepareWallUpload(pdf,pdf.type,canvas);
  assert.equal(ready.file,pdf);
  assert.equal(uploadThumbnailFor(pdf).type,'image/webp');
  assert.equal(uploadThumbnailFor(pdf).size,2048);
});
