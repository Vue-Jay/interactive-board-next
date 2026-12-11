/** Isolated preview builder. Caller supplies already authenticated, digest-checked bytes.
 * No global PDF cache, DOM mounting, URL publication or permission grant here. */
import {checkedPilotPdfPage,pilotPdfViewport,MAX_PILOT_PDF_BYTES,MAX_PILOT_PDF_PAGES,MAX_PILOT_PDF_PREVIEWS,
  MAX_PILOT_PDF_PIXELS,MAX_PILOT_PDF_OUTPUT_BYTES,MAX_PILOT_PDF_PNG_BYTES,MAX_PILOT_PDF_TOTAL_BYTES,MAX_PILOT_PDF_FILES} from "./inkPilotPdfPolicy";
type Page={viewport:()=>{width:number;height:number};render:(canvas:HTMLCanvasElement,scale:number)=>{promise:Promise<unknown>;cancel:()=>void}};
export type PilotPdfBackend=(data:Uint8Array)=>{promise:Promise<{numPages:number;getPage:(page:number)=>Promise<Page>}>;destroy:()=>Promise<void>};
export function createPilotPdfBudget(){return {pixels:MAX_PILOT_PDF_PIXELS,bytes:MAX_PILOT_PDF_OUTPUT_BYTES,inputBytes:MAX_PILOT_PDF_TOTAL_BYTES,files:MAX_PILOT_PDF_FILES,pages:MAX_PILOT_PDF_PREVIEWS}}
type Budget=ReturnType<typeof createPilotPdfBudget>;
export async function renderPilotPdfPages(data:Uint8Array,pages:readonly number[],signal:AbortSignal,open:PilotPdfBackend,
  budget:Budget,createCanvas=()=>document.createElement("canvas"),timeoutMs=30000){
  if(data.length<8||data.length>MAX_PILOT_PDF_BYTES||String.fromCharCode(...data.subarray(0,5))!=="%PDF-")throw Error("pilot_pdf_bytes");
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000||!Number.isSafeInteger(budget.pixels)||budget.pixels<0||budget.pixels>MAX_PILOT_PDF_PIXELS||
    !Number.isSafeInteger(budget.bytes)||budget.bytes<0||budget.bytes>MAX_PILOT_PDF_OUTPUT_BYTES||
    !Number.isSafeInteger(budget.inputBytes)||budget.inputBytes<0||budget.inputBytes>MAX_PILOT_PDF_TOTAL_BYTES||
    !Number.isSafeInteger(budget.files)||budget.files<0||budget.files>MAX_PILOT_PDF_FILES||
    !Number.isSafeInteger(budget.pages)||budget.pages<0||budget.pages>MAX_PILOT_PDF_PREVIEWS)throw Error("pilot_pdf_budget");
  if(!Array.isArray(pages)||!pages.length||pages.length>MAX_PILOT_PDF_PREVIEWS||pages.some(p=>p!==checkedPilotPdfPage(p)))throw Error("pilot_pdf_page");
  const selected=[...new Set(pages)];
  if(data.length>budget.inputBytes||budget.files<1||selected.length>budget.pages)throw Error("pilot_pdf_capacity");
  const controller=new AbortController(),abort=()=>controller.abort();
  if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});
  const timer=setTimeout(abort,timeoutMs);
  let task:ReturnType<PilotPdfBackend>|undefined,destroyed:Promise<void>|undefined;
  let render:ReturnType<Page["render"]>|undefined,canvas:HTMLCanvasElement|undefined;
  const active=()=>{if(controller.signal.aborted)throw Error("pilot_pdf_cancelled")};
  function wait<T>(promise:Promise<T>):Promise<T>{
    return new Promise((resolve,reject)=>{
      const stop=()=>{controller.signal.removeEventListener("abort",stop);reject(Error("pilot_pdf_cancelled"))};
      controller.signal.addEventListener("abort",stop,{once:true});
      promise.then(v=>{controller.signal.removeEventListener("abort",stop);resolve(v)},e=>{controller.signal.removeEventListener("abort",stop);reject(e)});
      if(controller.signal.aborted)stop();
    });
  }
  const destroy=()=>destroyed??=Promise.resolve().then(()=>task?.destroy());
  try{
    active();
    // Reserve all input and page slots before creating a worker. A failed
    // mount discards its entire budget; never refund while work is pending.
    budget.inputBytes-=data.length;budget.files--;budget.pages-=selected.length;
    task=open(data.slice());
    const pdf=await wait(task.promise);active();
    if(!Number.isSafeInteger(pdf.numPages)||pdf.numPages<1||pdf.numPages>MAX_PILOT_PDF_PAGES||selected.some(p=>p>pdf.numPages))throw Error("pilot_pdf_page_count");
    const output=new Map<number,Blob>();
    for(const number of selected){
      const page=await wait(pdf.getPage(number));active();
      const view=page.viewport(),size=pilotPdfViewport(view.width,view.height,budget.pixels);
      budget.pixels-=size.pixels;
      canvas=createCanvas();canvas.width=size.width;canvas.height=size.height;
      render=page.render(canvas,size.scale);await wait(render.promise);active();render=undefined;
      const png=await wait(new Promise<Blob>((resolve,reject)=>canvas!.toBlob(blob=>blob?resolve(blob):reject(Error("pilot_pdf_encode")),"image/png")));
      active();
      if(png.type!=="image/png"||png.size<1||png.size>MAX_PILOT_PDF_PNG_BYTES||png.size>budget.bytes)throw Error("pilot_pdf_output_capacity");
      budget.bytes-=png.size;output.set(number,png);
      canvas.width=0;canvas.height=0;canvas=undefined;
    }
    await wait(destroy());active();return output;
  }finally{
    clearTimeout(timer);signal.removeEventListener("abort",abort);
    try{render?.cancel()}finally{
      if(canvas){canvas.width=0;canvas.height=0}
      // A hung worker cannot keep a cancelled mount awaiting cleanup forever.
      void destroy().catch(()=>{});
    }
  }
}
