let pdfLibrary;

export async function openWallPdf(source) {
  const pdf = await (pdfLibrary ||= import('/pdfjs/pdf.min.mjs'));
  pdf.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  const input = source instanceof File ? {data:new Uint8Array(await source.arrayBuffer())} : {url:source};
  return pdf.getDocument({...input, isEvalSupported:false, enableXfa:false, maxImageSize:24_000_000,
    cMapUrl:'/pdfjs/cmaps/', cMapPacked:true, standardFontDataUrl:'/pdfjs/standard_fonts/', wasmUrl:'/pdfjs/wasm/'});
}

export async function renderWallPdfPage(doc,number,maxDimension = 1200) {
  const page = await doc.getPage(number);
  const view = page.getViewport({scale:1});
  const viewport = page.getViewport({scale:maxDimension / Math.max(1,view.width,view.height)});
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.ceil(viewport.width));
  canvas.height = Math.max(1,Math.ceil(viewport.height));
  await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport,background:'#fff'}).promise;
  return {canvas,ratio:view.width / view.height};
}
