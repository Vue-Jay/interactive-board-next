import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";
import "../../../src/pdfPagination";
const standardFontDataUrl=()=>new URL("pdf-standard-fonts/",new URL(import.meta.env.BASE_URL,location.href)).href;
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
