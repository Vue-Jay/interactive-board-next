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

export function rollbackStorageScope(base:string,epoch:number,instance:string){
  if(!positive(epoch)||!uuid(instance))throw Error("rollback_invalid_scope");
  return base+".rollback."+epoch+"."+instance;
}

export function prepareLegacyRollback(grant:LegacyRollbackGrant,board:string,actor:string,pageHost:string,instance:string){
  const origin=new URL(grant.apiOrigin);
  if(!loopback(pageHost)||!loopback(origin.hostname)||!["http:","https:"].includes(origin.protocol)||
    origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)
    throw Error("rollback_loopback_only");
  if(!uuid(board)||!uuid(actor)||grant.board!==board||grant.actor!==actor||
    !positive(grant.epoch)||!positive(grant.version)||typeof grant.grant!=="string"||
    !/^[0-9a-f]{64}$/.test(grant.grant)||typeof grant.token!=="string"||!grant.token)
    throw Error("rollback_invalid_grant");
  // Copy immutable identifiers into a private closure; do not read a later
  // account/session from the normal global selfhost client.
  const {epoch,version,token}=grant,secret=grant.grant;
  const path=origin.origin+"/api/v1/boards/"+board+"/document";
  const request=async<T>(init:RequestInit={},signal?:AbortSignal):Promise<T>=>{
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
    const timer=setTimeout(abort,15000);
    try{
      const response=await fetch(path,{...init,signal:controller.signal,cache:"no-store",
        credentials:"omit",redirect:"error",headers:{Authorization:"Bearer "+token,
          ...init.headers}});
      if(!response.ok)throw Error("rollback_http_"+response.status);
      return await response.json() as T;
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort)}
  };
  return {
    epoch,version,scope:(base:string)=>rollbackStorageScope(base,epoch,instance),
    async read(signal?:AbortSignal){
      const row=await request<RollbackDocumentRow>({},signal);
      if(row.board_id!==board||!positive(row.version)||row.version<version||!row.document)
        throw Error("rollback_invalid_snapshot");
      return row;
    },
    async save(expectedVersion:number,document:unknown){
      if(!positive(expectedVersion)||expectedVersion<version)throw Error("rollback_invalid_revision");
      const result=await request<{version:number}>({method:"PUT",
        headers:{"Content-Type":"application/json","X-Lektrus-Rollback-Grant":secret},
        body:JSON.stringify({expected_version:expectedVersion,document})});
      if(result.version!==expectedVersion+1)throw Error("rollback_invalid_ack");
      return result;
    }
  };
}
export type LegacyRollbackEditor=ReturnType<typeof prepareLegacyRollback>;
