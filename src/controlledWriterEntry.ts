/** Explicit test entry only. No fallback to a legacy editor on any error. */
const loopback=(host:string)=>["localhost","127.0.0.1","[::1]"].includes(host);
const positive=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export type EntryScope={board:string;author:string;pilotEpoch:number;legacyVersion:number};
export type PilotSource={epoch:number;version:number;document:Record<string,unknown>;importedInkIds:string[];sourceDigest:string};
export type EntryDecision={kind:"pilot"|"observer";source:PilotSource}|{kind:"recovery";reason:string;authenticated:boolean};
const recovery=(reason:string,authenticated=false):EntryDecision=>({kind:"recovery",reason,authenticated});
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
  return {kind:raw.canWrite===true?"pilot":"observer",source:{epoch:a.epoch,version:a.version,document:s.document,
    importedInkIds:[...s.importedInkIds],sourceDigest:s.sourceDigest}};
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
    if(!response.ok)return recovery("denied");
    const result=classifyControlledEntry(await response.json(),scope);
    return controller.signal.aborted?recovery("cancelled"):result;
  }catch{return recovery("unavailable")}
  finally{clearTimeout(timer);signal.removeEventListener("abort",abort)}
}
