/** Controlled loopback rollback editor. No grant discovery or production route.
 * The capability stays in the mounted instance; never attach it to the shared
 * selfhost socket/cache or persist it in a browser storage key.
 */
export type LegacyRollbackGrant={
  board:string;actor:string;epoch:number;version:number;document:unknown;
  grant:string;token:string;apiOrigin:string;
};
export type RollbackDocumentRow={
  board_id:string;version:number;document:Record<string,unknown>|null;
  updated_at:string|null;updated_by:string|null;
};
const loopback=(host:string)=>["localhost","127.0.0.1","[::1]"].includes(host);
const positive=(value:number)=>Number.isSafeInteger(value)&&value>0;
const uuid=(value:string)=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

// Only a strict server CAS rejection proves that this write did not commit.
// A revoked grant, a frozen protocol, malformed response or lost ACK does not.
export class RollbackVersionConflict extends Error {
  readonly currentVersion: number;
  constructor(currentVersion:number){super("rollback_version_conflict");this.currentVersion=currentVersion;}
}
export function rollbackConflictVersion(status:number,body:unknown,expectedVersion:number):number|null{
  if(status!==409||!body||typeof body!=="object"||!positive(expectedVersion))return null;
  const detail=(body as {detail?:unknown}).detail;
  if(typeof detail!=="string")return null;
  const match=/^Версия доски изменилась: ([1-9][0-9]*)\.$/.exec(detail);
  if(!match)return null;
  const current=Number(match[1]);
  return positive(current)&&current>expectedVersion?current:null;
}

export function rollbackStorageScope(base:string,epoch:number,instance:string){
  if(!positive(epoch)||!uuid(instance))throw Error("rollback_invalid_scope");
  return base+".rollback."+epoch+"."+instance;
}

type RollbackItem={id:string;[key:string]:unknown};
type RollbackItems={items:RollbackItem[]};
type RollbackNormalize=(document:unknown)=>{items:readonly {id:string}[]};

function canonicalJson(value:unknown){
  return JSON.stringify(value,(_key,entry:unknown)=>{
    if(!entry||typeof entry!=="object"||Array.isArray(entry))return entry;
    const record=entry as Record<string,unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key=>[key,record[key]]));
  });
}

/** Import validation supplies display defaults and may omit fields that the
 * editor does not understand. Those are not user edits. Keep the exact raw
 * bodies of semantically unchanged objects, in the submitted order. Never
 * resurrect deleted IDs or substitute a body for a genuinely edited object. */
export function preserveRollbackItems(base:unknown,document:unknown,normalize:RollbackNormalize){
  const before=base as RollbackItems|null,after=document as RollbackItems|null;
  if(!before||!after||!Array.isArray(before.items)||!Array.isArray(after.items))
    throw Error("rollback_invalid_snapshot");
  const raw=new Map(before.items.map(item=>[item.id,item]));
  const old=normalize(before).items,newItems=normalize(after).items;
  if(raw.size!==before.items.length||old.length!==raw.size||newItems.length!==after.items.length)
    throw Error("rollback_invalid_snapshot");
  const canonical=new Map(old.map(item=>[item.id,canonicalJson(item)]));
  const next=new Map(newItems.map(item=>[item.id,canonicalJson(item)]));
  if(canonical.size!==raw.size||next.size!==after.items.length)throw Error("rollback_invalid_snapshot");
  return {...after,items:after.items.map(item=>{
    if(!next.has(item.id))throw Error("rollback_invalid_snapshot");
    return raw.has(item.id)&&canonical.get(item.id)===next.get(item.id)?raw.get(item.id)!:item;
  })};
}

export function prepareLegacyRollback(grant:LegacyRollbackGrant,board:string,actor:string,pageHost:string,instance:string,
    application?:{origin:string;token:()=>Promise<string>},normalize?:RollbackNormalize){
  const origin=new URL(grant.apiOrigin);
  const validEndpoint=application?origin.origin===application.origin&&grant.apiOrigin===application.origin&&
    (origin.protocol==="https:"||origin.protocol==="http:"&&loopback(pageHost)&&loopback(origin.hostname)):
    loopback(pageHost)&&loopback(origin.hostname)&&["http:","https:"].includes(origin.protocol);
  if(!validEndpoint||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)
    throw Error("rollback_loopback_only");
  if(!uuid(board)||!uuid(actor)||grant.board!==board||grant.actor!==actor||
    !positive(grant.epoch)||!positive(grant.version)||typeof grant.grant!=="string"||
    !/^[0-9a-f]{64}$/.test(grant.grant)||typeof grant.token!=="string"||!grant.token)
    throw Error("rollback_invalid_grant");
  // Copy immutable identifiers into a private closure; do not read a later
  // account/session from the normal global selfhost client.
  const {epoch,version,token}=grant,secret=grant.grant;
  const path=origin.origin+"/api/v1/boards/"+board+"/document";
  const request=async<T>(init:RequestInit={},signal?:AbortSignal,expectedVersion?:number):Promise<T>=>{
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
    const timer=setTimeout(abort,15000);
    try{
      const bearer=application?await application.token():token;
      if(controller.signal.aborted)throw Error("rollback_cancelled");
      const response=await fetch(path,{...init,signal:controller.signal,cache:"no-store",
        credentials:"omit",redirect:"error",headers:{Authorization:"Bearer "+bearer,
          ...init.headers}});
      if(!response.ok){
        if(expectedVersion!==undefined&&response.status===409){
          const body:unknown=await response.json().catch(()=>null);
          const current=rollbackConflictVersion(response.status,body,expectedVersion);
          if(current!==null&&!controller.signal.aborted)throw new RollbackVersionConflict(current);
        }
        throw Error("rollback_http_"+response.status);
      }
      return await response.json() as T;
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort)}
  };
  // Original attachments are read under this mounted account's session,
  // never through the shared asset cache or the write capability header.
  const allowedAssets=new Map<string,string>();
  const source=grant.document as {items?:unknown[]}|null;
  if(!source||!Array.isArray(source.items))throw Error("rollback_invalid_snapshot");
  for(const entry of source.items){
    const item=entry as {kind?:string;assetId?:string;mime?:string}|null;
    if(!item||!(item.kind==="image"||item.kind==="pdf"))continue;
    const id=item.assetId,mime=item.mime;
    if(typeof id!=="string"||!(/^[A-Za-z0-9_-]{1,160}$/).test(id)||typeof mime!=="string"||
      !(item.kind==="pdf"?mime==="application/pdf":["image/png","image/jpeg","image/webp"].includes(mime))||
      (allowedAssets.has(id)&&allowedAssets.get(id)!==mime))throw Error("rollback_invalid_asset");
    allowedAssets.set(id,mime);
  }
  async function readAsset(id:string,signal?:AbortSignal):Promise<Blob>{
    const mime=allowedAssets.get(id);
    if(!mime)throw Error("rollback_asset_outside_snapshot");
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
    const timer=setTimeout(abort,30000);
    try{
      const bearer=application?await application.token():token;
      if(controller.signal.aborted)throw Error("rollback_cancelled");
      const response=await fetch(origin.origin+"/api/v1/boards/"+board+"/assets/"+encodeURIComponent(id),
        {headers:{Authorization:"Bearer "+bearer},credentials:"omit",redirect:"error",cache:"no-store",signal:controller.signal});
      if(!response.ok)throw Error("rollback_asset_http_"+response.status);
      if(response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!==mime)throw Error("rollback_asset_mime");
      const blob=await response.blob();
      if(controller.signal.aborted||blob.size<=0||blob.size>50*1024*1024)throw Error("rollback_asset_unavailable");
      return blob;
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort)}
  }
  // Keep the most recent confirmed raw server snapshot, never a speculative
  // draft. A read that finishes behind an accepted save cannot regress it.
  let confirmed={version,document:grant.document};
  const remember=(nextVersion:number,document:unknown)=>{
    if(nextVersion>confirmed.version)confirmed={version:nextVersion,document};
  };
  return {
    readAsset,epoch,version,scope:(base:string)=>rollbackStorageScope(base,epoch,instance),
    async read(signal?:AbortSignal){
      const row=await request<RollbackDocumentRow>({},signal);
      if(row.board_id!==board||!positive(row.version)||row.version<version||!row.document)
        throw Error("rollback_invalid_snapshot");
      remember(row.version,row.document);
      return row;
    },
    async save(expectedVersion:number,document:unknown){
      if(!positive(expectedVersion)||expectedVersion<version||expectedVersion>confirmed.version)
        throw Error("rollback_invalid_revision");
      // If a concurrent read already proved a newer version, retain the
      // real server CAS rejection path; this stale revision cannot commit.
      const payload=normalize&&expectedVersion===confirmed.version?
        preserveRollbackItems(confirmed.document,document,normalize):document;
      const result=await request<{version:number}>({method:"PUT",
        headers:{"Content-Type":"application/json","X-Lektrus-Rollback-Grant":secret},
        body:JSON.stringify({expected_version:expectedVersion,document:payload})},undefined,expectedVersion);
      if(result.version!==expectedVersion+1)throw Error("rollback_invalid_ack");
      remember(result.version,payload);
      return result;
    }
  };
}
export type LegacyRollbackEditor=ReturnType<typeof prepareLegacyRollback>;
