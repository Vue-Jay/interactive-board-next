/** Isolated immutable attachment lifecycle. This is not an admission grant. */
type Loader={prepare:(secret:string,signal:AbortSignal)=>Promise<void>;revoke:()=>void;
  rasterUrl:(id:string)=>string;pdfUrl:(id:string,page:number)=>string};
export function createPilotPreviewSlotResources(root:SVGGElement,loader:Loader){
  let generation=0,ready=false,revealed=false;
  const nodes=()=>Array.from(root.querySelectorAll("[data-pilot-raster-id],[data-pilot-pdf-id]"));
  function revoke(){
    ++generation;ready=revealed=false;root.style.visibility="hidden";
    try{for(const node of nodes())node.removeAttribute("src")}
    finally{loader.revoke()}
  }
  async function prepare(secret:string,signal:AbortSignal){
    revoke();const current=generation;
    const active=()=>current===generation&&!signal.aborted;
    const abort=()=>{if(current===generation)revoke()};
    signal.addEventListener("abort",abort,{once:true});
    try{
      if(!active())throw Error("pilot_preview_slots_cancelled");
      await loader.prepare(secret,signal);
      if(!active())throw Error("pilot_preview_slots_cancelled");
      ready=true;
    }catch(error){if(current===generation)revoke();throw error}
    finally{signal.removeEventListener("abort",abort)}
  }
  function url(value:string){if(!ready||!value.startsWith("blob:"))throw Error("pilot_preview_slots_unavailable");return value}
  function rasterUrl(id:string){if(!ready)throw Error("pilot_preview_slots_unavailable");return url(loader.rasterUrl(id))}
  function pdfUrl(id:string,page:number){if(!ready)throw Error("pilot_preview_slots_unavailable");return url(loader.pdfUrl(id,page))}
  function reveal(){
    if(!ready)throw Error("pilot_preview_slots_unavailable");
    try{
      // Immutable slots do not change within a source generation. Avoid
      // scanning/reassigning every attachment on each ink membership frame.
      if(!revealed){
        const updates=nodes().map(node=>{
        const raster=node.getAttribute("data-pilot-raster-id"),pdf=node.getAttribute("data-pilot-pdf-id"),raw=node.getAttribute("data-pilot-pdf-page");
        if(node.localName!=="img"||node.namespaceURI!=="http://www.w3.org/1999/xhtml"||
          (raster===null)===(pdf===null)||raster===""||pdf===""||(raster!==null&&raw!==null))throw Error("pilot_preview_slot_identity");
        if(raster)return {node,src:rasterUrl(raster)};
        if(!raw||!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<1||String(Number(raw))!==raw)
          throw Error("pilot_preview_slot_identity");
        return {node,src:pdfUrl(pdf!,Number(raw))};
      });
        for(const {node,src} of updates)node.setAttribute("src",src);
        revealed=true;
      }
      root.style.visibility="visible";
    }catch(error){revoke();throw error}
  }
  root.style.visibility="hidden";
  return {prepare,revoke,rasterUrl,pdfUrl,reveal};
}
