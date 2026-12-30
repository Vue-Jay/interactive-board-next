/** Disposable raster resources for one authenticated, frozen pilot mount.
 * Do not use the normal asset store, local cache or any URL from an item body.
 * The source grant supplies the public inventory; no grant means no assets.
 */
import {controlledAdmissionUrl} from "./controlledWriterEntry";
import {MAX_RASTER_BOARD_PIXELS,MAX_RASTER_SOURCE_PIXELS,pilotRasterDimensions,verifyPilotRasterDecode} from "./inkPilotRasterPolicy";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ASSET=/^[A-Za-z0-9_-]{1,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const MIMES=new Set(["image/png","image/jpeg","image/webp"]);
const MAX_BYTES=50*1024*1024,MAX_TOTAL=256*1024*1024,MAX_ITEMS=2000;
const positive=(v:number)=>Number.isSafeInteger(v)&&v>0;
export type PilotRasterEntry=Readonly<{id:string;mime:string;size:number;sha256:string}>;
export type PilotRasterGrant=Readonly<{board:string;author:string;pilotEpoch:number;legacyVersion:number;
  assets:readonly PilotRasterEntry[]}>;
type Scope={board:string;author:string;pilotEpoch:number;legacyVersion:number;url:string;token:()=>Promise<string>;applicationOrigin?:string};

export function createPilotRasterAssets(scope:Scope,pageHost:string,grant?:PilotRasterGrant,expanded=false,retainSources=false){
  const {board,author,pilotEpoch,legacyVersion,token}=scope;
  let endpoint:URL;
  try{endpoint=new URL(controlledAdmissionUrl(scope.url,pageHost,board,scope.applicationOrigin))}
  catch{throw Error("pilot_raster_loopback_only")}
  if(!UUID.test(board)||!UUID.test(author)||!positive(pilotEpoch)||!positive(legacyVersion))throw Error("pilot_raster_scope");
  // controlledAdmissionUrl has already converted ws/wss to http/https.
  const origin=endpoint.origin;
  const entries=new Map<string,PilotRasterEntry>();let total=0;
  if(grant){
    if(grant.board!==board||grant.author!==author||grant.pilotEpoch!==pilotEpoch||grant.legacyVersion!==legacyVersion||
      !Array.isArray(grant.assets)||grant.assets.length>MAX_ITEMS)throw Error("pilot_raster_grant");
    for(const entry of grant.assets){
      if(!entry||typeof entry.id!=="string"||!ASSET.test(entry.id)||entries.has(entry.id)||
        !MIMES.has(entry.mime)||!positive(entry.size)||entry.size>MAX_BYTES||typeof entry.sha256!=="string"||!SHA.test(entry.sha256))
        throw Error("pilot_raster_inventory");
      total+=entry.size;if(total>MAX_TOTAL)throw Error("pilot_raster_capacity");
      entries.set(entry.id,Object.freeze({id:entry.id,mime:entry.mime,size:entry.size,sha256:entry.sha256}));
    }
  }
  const budget=expanded?MAX_RASTER_SOURCE_PIXELS:MAX_RASTER_BOARD_PIXELS;
  let disposed=false,started=false,ready=false,remainingPixels=budget;
  const sources=new Map<string,{blob:Blob;width:number;height:number}>();
  const pending=new Set<AbortController>(),urls=new Map<string,string>();
  function active(){if(disposed)throw Error("pilot_raster_disposed")}
  function dispose(){
    if(disposed)return;disposed=true;ready=false;
    for(const controller of pending)controller.abort();pending.clear();
    for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();entries.clear();sources.clear();
  }
  async function download(entry:PilotRasterEntry){
    active();const controller=new AbortController();pending.add(controller);
    const timer=setTimeout(()=>controller.abort(),120000);
    try{
      const secret=await token();active();
      if(controller.signal.aborted||typeof secret!=="string"||!secret)throw Error("pilot_raster_authorization");
      const response=await fetch(origin+"/api/v1/boards/"+board+"/assets/"+entry.id,{
        method:"GET",headers:{Authorization:"Bearer "+secret},credentials:"omit",redirect:"error",cache:"no-store",signal:controller.signal});
      active();
      if(response.status!==200)throw Error("pilot_raster_http_"+response.status);
      if(response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!==entry.mime)
        throw Error("pilot_raster_mime");
      const length=response.headers.get("content-length");
      if(length!==null&&length!==String(entry.size))throw Error("pilot_raster_size");
      if(!response.body)throw Error("pilot_raster_body");
      const reader=response.body.getReader(),bytes=new Uint8Array(entry.size);let offset=0,ended=false;
      try{
        for(;;){
          const {done,value}=await reader.read();active();
          if(controller.signal.aborted)throw Error("pilot_raster_timeout");
          if(done){ended=true;break}
          if(offset+value.byteLength>bytes.byteLength)throw Error("pilot_raster_size");
          bytes.set(value,offset);offset+=value.byteLength;
        }
      }finally{
        if(!ended)void reader.cancel().catch(()=>{});
        reader.releaseLock();
      }
      if(offset!==bytes.byteLength)throw Error("pilot_raster_size");
      const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes.buffer));
      active();if(controller.signal.aborted)throw Error("pilot_raster_timeout");
      if(Array.from(digest,v=>v.toString(16).padStart(2,"0")).join("")!==entry.sha256)throw Error("pilot_raster_digest");
      const dimensions=pilotRasterDimensions(bytes,entry.mime,remainingPixels);
      // Reserve synchronously before either worker starts a native decode.
      remainingPixels-=dimensions.pixels;
      const blob=new Blob([bytes],{type:entry.mime});
      try{await verifyPilotRasterDecode(blob,dimensions.width,dimensions.height,controller.signal)}
      catch(error){active();if(controller.signal.aborted)throw Error("pilot_raster_timeout");throw error}
      active();if(controller.signal.aborted)throw Error("pilot_raster_timeout");
      if(expanded||retainSources)sources.set(entry.id,{blob,width:dimensions.width,height:dimensions.height});
      urls.set(entry.id,URL.createObjectURL(blob));
    }finally{clearTimeout(timer);pending.delete(controller);controller.abort()}
  }
  return {
    async prepare(ids:readonly string[]){
      active();if(started)throw Error("pilot_raster_already_prepared");started=true;
      try{
        const selected=[...new Set(ids)];
        const wanted=selected.map(id=>{const entry=entries.get(id);if(!entry)throw Error("pilot_raster_ungranted");return entry});
        let cursor=0;
        // Validate the entire requested inventory before the first network call.
        await Promise.all(Array.from({length:Math.min(2,wanted.length)},async()=>{
          while(cursor<wanted.length){active();await download(wanted[cursor++])}
        }));
        active();ready=true;
      }catch(error){dispose();throw error}
    },
    pixelCount(){active();if(!ready)throw Error("pilot_raster_unavailable");return budget-remainingPixels},
    source(id:string){active();const source=ready?sources.get(id):undefined;if(!source)throw Error("pilot_raster_unavailable");return source},
    url(id:string){active();const url=ready?urls.get(id):undefined;if(!url)throw Error("pilot_raster_unavailable");return url},
    dispose
  };
}
