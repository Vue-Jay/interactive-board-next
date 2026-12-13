import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist";
import workerUrl from "./pdfWorker.ts?worker&url";

// Read the actual page tree, including compressed object streams. The parser
// and worker are loaded only when someone selects a PDF, not on board startup.
// The legacy PDF engine supplies runtime fallbacks; the bundled worker also
// receives the native Vite syntax target instead of being copied as raw JS.
GlobalWorkerOptions.workerSrc = workerUrl;

// Resolve from the app base, not the board URL or remote document origin.
const standardFontDataUrl=()=>new URL("pdf-standard-fonts/",new URL(import.meta.env.BASE_URL,location.href)).href;
export function openPdfDocument(data: Uint8Array) {
  return getDocument({data, isEvalSupported:false,standardFontDataUrl:standardFontDataUrl()});
}

// Mounted canvases of one source share a document and its worker. No
// completed-document cache: releasing the last lease aborts any download and
// destroys the loading task. A later mount starts a fresh, independent job.
type PdfSourceEntry={
  users:number;abort:AbortController;
  task?:ReturnType<typeof openPdfDocument>;
  promise:ReturnType<typeof openPdfDocument>["promise"];
};
const pdfSources=new Map<string,PdfSourceEntry>();
export function retainPdfSource(src:string){
  let entry=pdfSources.get(src);
  if(!entry){
    const abort=new AbortController();
    const fresh:PdfSourceEntry={users:0,abort,promise:Promise.resolve().then(async()=>{
      if(abort.signal.aborted)throw new Error("PDF закрыт");
      const response=await fetch(src,{signal:abort.signal});
      if(!response.ok)throw new Error("PDF недоступен");
      const data=new Uint8Array(await response.arrayBuffer());
      if(abort.signal.aborted)throw new Error("PDF закрыт");
      fresh.task=openPdfDocument(data);
      return fresh.task.promise;
    })};
    pdfSources.set(src,fresh);
    entry=fresh;
  }
  entry.users++;
  const held=entry;
  let released=false;
  return {promise:held.promise,release(){
    if(released)return;
    released=true;
    if(--held.users!==0)return;
    if(pdfSources.get(src)===held)pdfSources.delete(src);
    held.abort.abort();
    void held.task?.destroy().catch(()=>{});
  }};
}

export function beginPdfPageRender(page:PDFPageProxy,canvas:HTMLCanvasElement,maxPixels:number) {
  const natural=page.getViewport({scale:1});
  const scale=Math.min(3,Math.sqrt(maxPixels/(natural.width*natural.height)),2400/Math.max(natural.width,natural.height));
  const viewport=page.getViewport({scale});
  canvas.width=Math.max(1,Math.floor(viewport.width));canvas.height=Math.max(1,Math.floor(viewport.height));
  const context=canvas.getContext("2d");
  if(!context)throw new Error("Canvas unavailable");
  return page.render({canvasContext:context,viewport,background:"#ffffff"});
}

export async function renderPdfPageCanvas(blob:Blob,pageNumber:number,maxPixels=1_500_000):Promise<HTMLCanvasElement> {
  const task=openPdfDocument(new Uint8Array(await blob.arrayBuffer()));
  try {
    const pdf=await task.promise;
    const page=await pdf.getPage(Math.max(1,Math.min(pdf.numPages,Math.round(pageNumber))));
    const canvas=document.createElement("canvas");
    await beginPdfPageRender(page,canvas,maxPixels).promise;
    return canvas;
  }finally{await task.destroy();}
}

export async function getPdfPageCount(blob: Blob): Promise<number> {
  const task = openPdfDocument(new Uint8Array(await blob.arrayBuffer()));
  try {
    const pdf = await task.promise;
    return Math.min(10000, pdf.numPages);
  } finally {
    await task.destroy();
  }
}


/** Explicit isolated pilot backend. Verified bytes only, no source URL,
 * document cache, interactive annotations or embedded form rendering.
 * The caller bounds page dimensions/output and owns cancellation. */
export const openPilotPdfPreview:import("./inkPilotPdfPreview").PilotPdfBackend=data=>{
  const task=getDocument({data,isEvalSupported:false,stopAtErrors:true,disableFontFace:true,
    standardFontDataUrl:standardFontDataUrl(),useWorkerFetch:false,
    useSystemFonts:false,disableAutoFetch:true,disableStream:true,disableRange:true,enableXfa:false});
  return {destroy:()=>task.destroy(),promise:task.promise.then(pdf=>({
    numPages:pdf.numPages,
    async getPage(number){
      const page=await pdf.getPage(number);
      return {viewport:()=>page.getViewport({scale:1}),render:(canvas,scale)=>{
        const context=canvas.getContext("2d");if(!context)throw Error("pilot_pdf_canvas");
        // AnnotationMode.DISABLE: only the page content is painted.
        return page.render({canvasContext:context,viewport:page.getViewport({scale}),background:"#ffffff",annotationMode:0});
      }};
    }
  }))};
};
