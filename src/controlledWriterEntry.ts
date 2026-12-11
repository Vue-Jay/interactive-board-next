/** Explicit test entry only. No fallback to a legacy editor on any error. */
import type {PilotRasterEntry} from "./inkPilotRasterAssets";
const loopback=(host:string)=>["localhost","127.0.0.1","[::1]"].includes(host);
const positive=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export type EntryScope={board:string;author:string;pilotEpoch:number;legacyVersion:number};
export type PilotSource={epoch:number;version:number;document:Record<string,unknown>;importedInkIds:string[];sourceDigest:string;rasterAssets:PilotRasterEntry[]};
export type EntryDecision={kind:"pilot"|"observer";source:PilotSource}|{kind:"recovery";reason:string;authenticated:boolean};
const recovery=(reason:string,authenticated=false):EntryDecision=>({kind:"recovery",reason,authenticated});
/** Match the public inventory to the original source, including hidden images.
 * No document URL, physical name or extra field is carried to the mount.
 */
function sourceRasterInventory(raw:unknown,document:Record<string,unknown>):PilotRasterEntry[]|null{
  if(!Array.isArray(raw)||raw.length>2000||!Array.isArray(document.items))return null;
  const ids=new Set<string>(),required=new Map<string,string>(),result:PilotRasterEntry[]=[];
  let total=0;
  for(const item of document.items){
    if(!record(item))return null;
    if(item.kind==="pdf")return null;
    if(item.kind==="image"){
      if(typeof item.assetId!=="string"||!(/^[A-Za-z0-9_-]{1,160}$/).test(item.assetId))return null;
      if(typeof item.mime!=="string"||!["image/png","image/jpeg","image/webp"].includes(item.mime)||
        (required.has(item.assetId)&&required.get(item.assetId)!==item.mime))return null;
      required.set(item.assetId,item.mime);
    }else if(item.assetId!=null)return null;
  }
  for(const e of raw){
    if(!record(e)||Object.keys(e).sort().join(",")!=="id,mime,sha256,size"||
      typeof e.id!=="string"||!required.has(e.id)||ids.has(e.id)||
      typeof e.mime!=="string"||required.get(e.id)!==e.mime||!["image/png","image/jpeg","image/webp"].includes(e.mime)||
      typeof e.size!=="number"||!Number.isSafeInteger(e.size)||e.size<=0||e.size>50*1024*1024||
      typeof e.sha256!=="string"||!(/^[a-f0-9]{64}$/).test(e.sha256))return null;
    total+=e.size;if(total>256*1024*1024)return null;
    ids.add(e.id);result.push({id:e.id,mime:e.mime,size:e.size,sha256:e.sha256});
  }
  return ids.size===required.size?result:null;
}
export function classifyControlledEntry(raw:unknown,scope:EntryScope):EntryDecision{
  if(!record(raw)||raw.board!==scope.board||raw.account!==scope.author)
    return recovery("scope");
  if(raw.protocol!==1)return recovery("protocol",true);
  const a=raw.admission;
  if(!record(a))return recovery("invalid",true);
  if(a.state!=="pilot")return recovery("unavailable",true);
  if(!positive(a.epoch)||!positive(a.version)||a.epoch!==scope.pilotEpoch||a.version!==scope.legacyVersion)
    return recovery("stale",true);
  if(raw.canWrite!==true&&!(raw.canWrite===false&&raw.canObserve===true))return recovery("read_only",true);
  const s=raw.source;
  if(!record(s)||s.epoch!==a.epoch||s.version!==a.version||!record(s.document)||
    typeof s.sourceDigest!=="string"||!(/^[a-f0-9]{64}$/).test(s.sourceDigest)||
    !Array.isArray(s.importedInkIds)||!s.importedInkIds.every(id=>typeof id==="string"&&id.length>0)||
    new Set(s.importedInkIds).size!==s.importedInkIds.length)
    return recovery("invalid",true);
  const rasterAssets=sourceRasterInventory(s.rasterAssets,s.document);
  if(!rasterAssets)return recovery("invalid",true);
  return {kind:raw.canWrite===true?"pilot":"observer",source:{epoch:a.epoch,version:a.version,document:s.document,
    importedInkIds:[...s.importedInkIds],sourceDigest:s.sourceDigest,rasterAssets}};
}
export function controlledAdmissionUrl(socketUrl:string,pageHost:string){
  const u=new URL(socketUrl);
  if(!loopback(pageHost)||!loopback(u.hostname)||!["ws:","wss:"].includes(u.protocol)||
    u.username||u.password||u.search||u.hash||u.pathname!=="/ink")
    throw Error("controlled_entry_loopback_only");
  u.protocol=u.protocol==="wss:"?"https:":"http:";
  u.pathname="/test/writer-admission";
  return u.href;
}
export async function readControlledEntry(scope:EntryScope,socketUrl:string,pageHost:string,
  token:()=>Promise<string>,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<EntryDecision>{
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});
  const timer=setTimeout(abort,10000);
  try{
    const url=controlledAdmissionUrl(socketUrl,pageHost);
    if(controller.signal.aborted)return recovery("cancelled");
    const secret=await token();
    if(controller.signal.aborted)return recovery("cancelled");
    const response=await fetcher(url,{headers:{Authorization:"Bearer "+secret},
      credentials:"omit",redirect:"error",cache:"no-store",signal:controller.signal});
    // A response or body parser can settle after a board switch even if
    // fetch was aborted. Do not parse or classify obsolete source data.
    if(controller.signal.aborted)return recovery("cancelled");
    if(!response.ok)return recovery("denied");
    const raw=await response.json();
    if(controller.signal.aborted)return recovery("cancelled");
    return classifyControlledEntry(raw,scope);
  }catch{return recovery("unavailable")}
  finally{clearTimeout(timer);signal.removeEventListener("abort",abort)}
}
