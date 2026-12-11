/** Candidate connection-scoped attachment resources. No board admission or
 * production route: the caller must supply a freshly authorized source grant. */
import {createPilotRasterAssets,type PilotRasterEntry} from "./inkPilotRasterAssets";
import {checkPilotRasterGeometry,MAX_RASTER_BOARD_PIXELS} from "./inkPilotRasterPolicy";
import {planPilotPdfSource,pilotPdfViewport,MAX_PILOT_PDF_BYTES,MAX_PILOT_PDF_TOTAL_BYTES,
  MAX_PILOT_PDF_PAGES,MAX_PILOT_PDF_PIXELS} from "./inkPilotPdfPolicy";
import {createPilotPdfBudget,renderPilotPdfPages,type PilotPdfBackend} from "./inkPilotPdfPreview";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,160}$/,SHA=/^[a-f0-9]{64}$/;
const rasterMimes=new Set(["image/png","image/jpeg","image/webp"]);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const positive=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
const exact=(v:Record<string,unknown>,keys:string)=>Object.keys(v).sort().join(",")===keys;
const loopback=(host:string)=>["localhost","127.0.0.1","[::1]"].includes(host);
type Scope={board:string;author:string;pilotEpoch:number;legacyVersion:number;sourceDigest:string;url:string};
type Evidence={pageCount:number;pages:[number,number,number][];pixels:number};
type Checked={assets:PilotRasterEntry[];pdf:[string,Evidence][]};
function endpoint(scope:Scope,pageHost:string){
  const u=new URL(scope.url);
  if(!loopback(pageHost)||!loopback(u.hostname)||!["ws:","wss:"].includes(u.protocol)||u.pathname!=="/ink"||u.username||u.password||u.search||u.hash||
    !UUID.test(scope.board)||!UUID.test(scope.author)||!positive(scope.pilotEpoch)||!positive(scope.legacyVersion)||!SHA.test(scope.sourceDigest))throw Error("pilot_attachment_scope");
  u.protocol=u.protocol==="wss:"?"https:":"http:";return u.origin;
}
function planSource(raw:unknown){
  const pdf=planPilotPdfSource(raw),required=new Map<string,string>(),visible=new Set<string>();
  if(!record(raw)||!Array.isArray(raw.items))throw Error("pilot_attachment_source");
  for(const item of raw.items){
    if(!record(item))throw Error("pilot_attachment_source");
    if(item.kind!=="image"&&item.kind!=="pdf"){
      if(item.assetId!=null)throw Error("pilot_attachment_source");continue;
    }
    const id=item.assetId,mime=item.mime;
    if(typeof id!=="string"||!ID.test(id)||typeof mime!=="string"||
      (required.has(id)&&required.get(id)!==mime))throw Error("pilot_attachment_source");
    if(item.kind==="image"){
      if(!rasterMimes.has(mime)||typeof item.name!=="string"||typeof item.text!=="string"||item.points!=null||
        (item.hidden!==undefined&&typeof item.hidden!=="boolean"))throw Error("pilot_attachment_source");
      checkPilotRasterGeometry(item);
      if(item.hidden!==true)visible.add(id);
    }
    required.set(id,mime);
  }
  return {pdf,required,visible};
}
function checkGrant(raw:unknown,scope:Scope,plan:ReturnType<typeof planSource>):Checked{
  if(!record(raw)||!exact(raw,"assets,author,board,legacyVersion,pdfEvidence,pilotEpoch,sourceDigest")||raw.board!==scope.board||raw.author!==scope.author||
    raw.pilotEpoch!==scope.pilotEpoch||raw.legacyVersion!==scope.legacyVersion||raw.sourceDigest!==scope.sourceDigest||
    !Array.isArray(raw.assets)||raw.assets.length>2000||!record(raw.pdfEvidence))throw Error("pilot_attachment_grant");
  const assets:PilotRasterEntry[]=[],ids=new Set<string>();let total=0,pdfBytes=0,pixels=0;
  for(const e of raw.assets){
    if(!record(e)||!exact(e,"id,mime,sha256,size")||typeof e.id!=="string"||ids.has(e.id)||typeof e.mime!=="string"||plan.required.get(e.id)!==e.mime||
      !positive(e.size)||e.size>(e.mime==="application/pdf"?MAX_PILOT_PDF_BYTES:50*1024*1024)||typeof e.sha256!=="string"||!SHA.test(e.sha256))throw Error("pilot_attachment_inventory");
    total+=e.size;if(e.mime==="application/pdf")pdfBytes+=e.size;
    ids.add(e.id);assets.push({id:e.id,mime:e.mime,size:e.size,sha256:e.sha256});
  }
  if(ids.size!==plan.required.size||total>256*1024*1024||pdfBytes>MAX_PILOT_PDF_TOTAL_BYTES)throw Error("pilot_attachment_inventory");
  const pdf:[string,Evidence][]=[];
  if(Object.keys(raw.pdfEvidence).length!==plan.pdf.size)throw Error("pilot_pdf_evidence");
  for(const [id,p] of plan.pdf){
    const e=raw.pdfEvidence[id];
    if(!record(e)||!exact(e,"pageCount,pages,pixels")||!positive(e.pageCount)||e.pageCount>MAX_PILOT_PDF_PAGES||!record(e.pages)||
      Object.keys(e.pages).length!==p.pages.size)throw Error("pilot_pdf_evidence");
    const pages:Evidence["pages"]=[];let cost=0;
    for(const n of [...p.pages].sort((a,b)=>a-b)){
      const size=e.pages[String(n)];
      if(n>e.pageCount||!Array.isArray(size)||size.length!==2||typeof size[0]!=="number"||typeof size[1]!=="number")throw Error("pilot_pdf_evidence");
      cost+=pilotPdfViewport(size[0],size[1],MAX_PILOT_PDF_PIXELS).pixels;pages.push([n,size[0],size[1]]);
    }
    if(e.pixels!==cost)throw Error("pilot_pdf_evidence");pixels+=cost;
    pdf.push([id,{pageCount:e.pageCount,pages,pixels:cost}]);
  }
  if(pixels>MAX_PILOT_PDF_PIXELS)throw Error("pilot_pdf_pixel_capacity");
  const byId=(a:string,b:string)=>a<b?-1:a>b?1:0;
  assets.sort((a,b)=>byId(a.id,b.id));pdf.sort((a,b)=>byId(a[0],b[0]));return {assets,pdf};
}
function wait<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const stop=()=>{signal.removeEventListener("abort",stop);reject(Error("pilot_attachment_cancelled"))};
    signal.addEventListener("abort",stop,{once:true});
    promise.then(v=>{signal.removeEventListener("abort",stop);resolve(v)},e=>{signal.removeEventListener("abort",stop);reject(e)});
    if(signal.aborted)stop();
  });
}
async function readPdf(origin:string,scope:Scope,entry:PilotRasterEntry,secret:string,signal:AbortSignal){
  const active=()=>{if(signal.aborted)throw Error("pilot_attachment_cancelled")};
  active();const response=await wait(fetch(origin+"/api/v1/boards/"+scope.board+"/assets/"+entry.id,{
    method:"GET",headers:{Authorization:"Bearer "+secret},credentials:"omit",redirect:"error",cache:"no-store",signal}),signal);
  active();if(response.status!==200)throw Error("pilot_pdf_http_"+response.status);
  if(response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!==entry.mime)throw Error("pilot_pdf_mime");
  const length=response.headers.get("content-length");
  if(length!==null&&length!==String(entry.size))throw Error("pilot_pdf_size");
  if(!response.body)throw Error("pilot_pdf_body");
  const reader=response.body.getReader(),bytes=new Uint8Array(entry.size);let offset=0,ended=false;
  try{
    for(;;){const {done,value}=await wait(reader.read(),signal);active();
      if(done){ended=true;break}if(offset+value.byteLength>bytes.length)throw Error("pilot_pdf_size");
      bytes.set(value,offset);offset+=value.byteLength;
    }
  }finally{if(!ended)void reader.cancel().catch(()=>{});reader.releaseLock()}
  if(offset!==bytes.length)throw Error("pilot_pdf_size");
  const digest=new Uint8Array(await wait(crypto.subtle.digest("SHA-256",bytes.buffer),signal));active();
  if(Array.from(digest,v=>v.toString(16).padStart(2,"0")).join("")!==entry.sha256)throw Error("pilot_pdf_digest");
  return bytes;
}
function checkedBackend(open:PilotPdfBackend,evidence:Evidence):PilotPdfBackend{
  return data=>{const task=open(data);return {destroy:()=>task.destroy(),promise:task.promise.then(pdf=>{
    if(pdf.numPages!==evidence.pageCount)throw Error("pilot_pdf_page_count");
    return {numPages:pdf.numPages,async getPage(n){
      const expected=evidence.pages.find(p=>p[0]===n);if(!expected)throw Error("pilot_pdf_evidence");
      const page=await pdf.getPage(n),v=page.viewport();
      if(v.width!==expected[1]||v.height!==expected[2])throw Error("pilot_pdf_viewport_mismatch");
      return page;
    }};
  })}};
}
/** The grant callback is intentionally injected until the isolated server
 * admission endpoint supports PDFs. It must use this exact credential/scope. */
export function createPilotMixedAssets(scope:Scope,pageHost:string,document:unknown,initialGrant:unknown,
  readGrant:(scope:Readonly<Scope>,secret:string,signal:AbortSignal)=>Promise<unknown>,openPdf:PilotPdfBackend){
  scope=Object.freeze({...scope});const origin=endpoint(scope,pageHost),plan=planSource(document);
  const expected=JSON.stringify(checkGrant(initialGrant,scope,plan));
  type Generation={controller:AbortController;raster?:ReturnType<typeof createPilotRasterAssets>;urls:Map<string,string>;ready:boolean};
  let current:Generation|undefined;
  function dispose(g:Generation){g.ready=false;g.controller.abort();g.raster?.dispose();for(const url of g.urls.values())URL.revokeObjectURL(url);g.urls.clear()}
  function revoke(){const prior=current;current=undefined;if(prior)dispose(prior)}
  async function prepare(secret:string,signal:AbortSignal){
    revoke();const g:Generation={controller:new AbortController(),urls:new Map(),ready:false};current=g;
    const abort=()=>{if(current===g)revoke()};
    if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});
    const timeout=setTimeout(abort,120000),s=g.controller.signal;
    const active=()=>{if(current!==g||s.aborted)throw Error("pilot_attachment_cancelled")};
    try{
      active();if(typeof secret!=="string"||!secret)throw Error("pilot_attachment_authorization");
      const raw=await wait(readGrant(scope,secret,s),s);active();
      const grant=checkGrant(raw,scope,plan);
      if(JSON.stringify(grant)!==expected)throw Error("pilot_attachment_grant_changed");
      const raster=grant.assets.filter(e=>e.mime!=="application/pdf");
      g.raster=createPilotRasterAssets({...scope,token:async()=>secret},pageHost,{...scope,assets:raster});
      await wait(g.raster.prepare([...plan.visible]),s);active();
      const remaining=MAX_RASTER_BOARD_PIXELS-g.raster.pixelCount();
      if(grant.pdf.reduce((sum,[,e])=>sum+e.pixels,0)>remaining)throw Error("pilot_pdf_pixel_capacity");
      const budget=createPilotPdfBudget();budget.pixels=Math.min(budget.pixels,remaining);
      // Sequential PDF decoding; no additional worker for repeated pages or hidden-only files.
      for(const [id,evidence] of grant.pdf){
        const pages=[...plan.pdf.get(id)!.visible].sort((a,b)=>a-b);if(!pages.length)continue;
        const entry=grant.assets.find(e=>e.id===id)!;
        const bytes=await readPdf(origin,scope,entry,secret,s);active();
        const output=await renderPilotPdfPages(bytes,pages,s,checkedBackend(openPdf,evidence),budget);active();
        for(const [page,blob] of output)g.urls.set(JSON.stringify([id,page]),URL.createObjectURL(blob));
      }
      active();g.ready=true;
    }catch(error){if(current===g)revoke();throw error}
    finally{clearTimeout(timeout);signal.removeEventListener("abort",abort)}
  }
  function ready(){if(!current?.ready)throw Error("pilot_attachment_unavailable");return current}
  return {prepare,revoke,rasterUrl:(id:string)=>ready().raster!.url(id),pdfUrl:(id:string,page:number)=>{
    const url=ready().urls.get(JSON.stringify([id,page]));if(!url)throw Error("pilot_pdf_unavailable");return url;
  }};
}
