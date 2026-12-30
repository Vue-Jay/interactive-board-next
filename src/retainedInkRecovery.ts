/** Read-only export of archived operation queues. No writer API, transport,
 * admission, replay, enqueue, or removal is exposed by this module. */
type QueuedInkBatch=Readonly<{key:number;scope:string;requestId:string;wire:string;bytes:number;intentIds?:readonly string[]}>;
type Meta={scope:string;count:number;bytes:number};
const OUTBOX_MAX_BYTES=32*1024*1024,OUTBOX_MAX_BATCHES=2048;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
export type RetainedInkOutbox=Readonly<{epoch:number|null;count:number;bytes:number}>;
const DB="lektrus-ink-vnext-outbox";
function request<T>(req:IDBRequest<T>):Promise<T>{
  return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
}
function done(tx:IDBTransaction):Promise<void>{
  return new Promise((resolve,reject)=>{
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error??new Error("outbox_transaction_aborted"));
    tx.onerror=()=>{/* abort is terminal */};
  });
}
function openDb(factory:IDBFactory):Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=factory.open(DB,1);
    let rejected=false;
    req.onupgradeneeded=()=>{
      const db=req.result;
      db.createObjectStore("queue",{keyPath:"key",autoIncrement:true}).createIndex("scope","scope");
      db.createObjectStore("meta",{keyPath:"scope"});
    };
    req.onblocked=()=>{rejected=true;reject(new Error("outbox_db_blocked"))};
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result;
      if(rejected){db.close();return}
      db.onversionchange=()=>db.close();
      resolve(db);
    };
  });
}
export function inkOutboxScope(account:string,board:string,writer:string,epoch?:number){
  if(![account,board,writer].every(v=>typeof v==="string"&&IDENT.test(v)))throw new Error("invalid_outbox_scope");
  if(epoch!==undefined&&(!Number.isSafeInteger(epoch)||epoch<1))throw new Error("invalid_pilot_epoch");
  return JSON.stringify(epoch===undefined?[account,board,writer]:[account,board,writer,epoch]);
}
// Read-only operations shared by a live writer and a recovery-only screen.
// Each read is a transaction snapshot, not an exclusive writer lease.
function scopedRecoveryReads(db:IDBDatabase,account:string,board:string,writer:string){
  const base=inkOutboxScope(account,board,writer);
  const prefix=base.slice(0,-1)+",";
  async function listScopes():Promise<readonly RetainedInkOutbox[]>{
    const tx=db.transaction("meta","readonly"),finished=done(tx);void finished.catch(()=>{});
    const meta=tx.objectStore("meta");
    const [unversioned,versioned]=await Promise.all([request(meta.get(base)),
      request(meta.getAll(IDBKeyRange.bound(prefix,prefix+"\uffff"),257))]);
    await finished;
    if(versioned.length>256)throw Error("outbox_recovery_scope_limit");
    const result:RetainedInkOutbox[]=[];
    for(const row of [unversioned,...versioned] as (Meta|undefined)[]){
      if(!row)continue;
      const key=JSON.parse(row.scope);
      if(!Array.isArray(key)||!(key.length===3||key.length===4)||
        (key.length===4&&(!Number.isSafeInteger(key[3])||key[3]<1)))throw Error("outbox_corrupt_meta");
      const old=key.length===3?null:key[3];
      if(row.scope!==inkOutboxScope(account,board,writer,old===null?undefined:old))throw Error("outbox_corrupt_meta");
      if(row.count===0&&row.bytes===0)continue;
      if(!Number.isSafeInteger(row.count)||row.count<1||row.count>OUTBOX_MAX_BATCHES||
        !Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>OUTBOX_MAX_BYTES)throw Error("outbox_corrupt_meta");
      result.push(Object.freeze({epoch:old,count:row.count,bytes:row.bytes}));
    }
    return Object.freeze(result);
  }
  async function readScope(old:number|null){
    const target=inkOutboxScope(account,board,writer,old===null?undefined:old);
    const tx=db.transaction(["queue","meta"],"readonly"),finished=done(tx);void finished.catch(()=>{});
    const [rows,meta]=await Promise.all([
      request(tx.objectStore("queue").index("scope").getAll(IDBKeyRange.only(target),OUTBOX_MAX_BATCHES+1)),
      request(tx.objectStore("meta").get(target))]);
    await finished;
    const batches=rows as QueuedInkBatch[];
    const bytes=batches.reduce((n,row)=>n+row.bytes,0);
    if(batches.length>OUTBOX_MAX_BATCHES||bytes>OUTBOX_MAX_BYTES||
      batches.some(row=>row.scope!==target||typeof row.wire!=="string"||
        !Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>OUTBOX_MAX_BYTES)||
      (meta!==undefined&&meta.scope!==target)||
      (meta?.count??0)!==batches.length||(meta?.bytes??0)!==bytes)throw Error("outbox_corrupt_meta");
    return {account,board,writer,epoch:old,batches};
  }
  return {listScopes,readScope};
}

export async function openInkRecovery(account:string,board:string,writer:string,factory:IDBFactory=indexedDB){
  inkOutboxScope(account,board,writer);
  const db=await openDb(factory);
  const reads=scopedRecoveryReads(db,account,board,writer);
  // No enqueue/remove, writer lock, transport or automatic replay.
  return {list:reads.listScopes,read:reads.readScope,close:()=>db.close()};
}
