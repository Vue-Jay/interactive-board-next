/** Account/board/writer-scoped durable FIFO. Experimental, not mounted in BoardApp.
 * One logical writer owns a scope; operation IDs must remain unique per actor.
 * A batch is immutable serialized JSON; retries send exactly the same payload.
 */
import {validInkBatchTypes,INK_BATCH_MAX,INK_CUT_HISTORY_MAX} from "./inkVNextCutLimits";
export type QueuedInkBatch=Readonly<{key:number;scope:string;requestId:string;wire:string;bytes:number}>;
export interface InkOutbox {
  enqueue(operations:readonly Record<string,unknown>[]):Promise<QueuedInkBatch>;
  first():Promise<QueuedInkBatch|undefined>;
  peek(limit:number):Promise<readonly QueuedInkBatch[]>;
  remove(batch:QueuedInkBatch):Promise<void>;
}
export const OUTBOX_MAX_BYTES=32*1024*1024;
export const OUTBOX_MAX_BATCHES=2048;
const MAX_BATCH_BYTES=512*1024;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
export function makeInkBatch(scope:string,requestId:string,operations:readonly Record<string,unknown>[]){
  if(!IDENT.test(requestId)||!Array.isArray(operations)||operations.length<1||operations.length>INK_CUT_HISTORY_MAX||
    (operations.length>INK_BATCH_MAX&&!validInkBatchTypes(operations.map(op=>op?.type))))
    throw new Error("invalid_outbox_batch");
  const ids=new Set<string>();
  for(const op of operations){
    if(!op||typeof op.op_id!=="string"||!IDENT.test(op.op_id)||ids.has(op.op_id))throw new Error("invalid_operation_id");
    ids.add(op.op_id);
  }
  // Serialize once, before the async transaction. Never mutate a retry.
  const body=JSON.stringify(operations,(_key,value)=>{
    if(typeof value==="number"&&!Number.isFinite(value))throw new Error("invalid_number");
    return value;
  });
  const encoder=new TextEncoder();
  if(encoder.encode(body).length>MAX_BATCH_BYTES)throw new Error("outbox_batch_too_large");
  const wire='{"type":"submit","request_id":'+JSON.stringify(requestId)+',"operations":'+body+'}';
  return {scope,requestId,wire,bytes:encoder.encode(wire).length};
}
type Meta={scope:string;count:number;bytes:number};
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

export async function openInkOutbox(account:string,board:string,writer:string,
                                    factory:IDBFactory=indexedDB,epoch?:number){
  const scope=inkOutboxScope(account,board,writer,epoch);
  // A single writer lock still covers all epochs. Other scopes are only
  // exposed through explicit read-only recovery, never through peek/remove.
  const db=await openDb(factory);
  async function write<T>(fn:(q:IDBObjectStore,m:IDBObjectStore)=>Promise<T>):Promise<T>{
    // strict requests durable commit; browsers may implement weaker durability.
    const tx=db.transaction(["queue","meta"],"readwrite",{durability:"strict"});
    const finished=done(tx);
    // Attach rejection handler immediately even if an individual request fails.
    void finished.catch(()=>{});
    try{
      const value=await fn(tx.objectStore("queue"),tx.objectStore("meta"));
      await finished;
      return value;
    }catch(error){
      try{tx.abort()}catch{/* already finished */}
      await finished.catch(()=>{});
      throw error;
    }
  }
  async function peek(limit:number):Promise<readonly QueuedInkBatch[]>{
    if(!Number.isInteger(limit)||limit<1||limit>8)throw new Error("invalid_outbox_window");
    const tx=db.transaction("queue","readonly"),finished=done(tx);
    void finished.catch(()=>{});
    // Index entries with the same scope are ordered by primary key.
    const rows=await request(tx.objectStore("queue").index("scope").getAll(IDBKeyRange.only(scope),limit)) as QueuedInkBatch[];
    await finished;
    return rows;
  }
  const recovery=scopedRecoveryReads(db,account,board,writer);
  async function listRetained():Promise<readonly RetainedInkOutbox[]>{
    if(epoch===undefined)return [];
    return Object.freeze((await recovery.listScopes()).filter(row=>row.epoch!==epoch));
  }
  async function readRetained(old:number|null){
    if(epoch===undefined||old===epoch)throw Error("outbox_recovery_scope_mismatch");
    return recovery.readScope(old);
  }
  return {
    listRetained,readRetained,readCurrent:()=>recovery.readScope(epoch??null),
    async enqueue(operations:readonly Record<string,unknown>[]){
      const batch=makeInkBatch(scope,crypto.randomUUID(),operations);
      return write(async(q,m)=>{
        const meta:Meta=(await request(m.get(scope)))??{scope,count:0,bytes:0};
        if(meta.count>=OUTBOX_MAX_BATCHES||meta.bytes+batch.bytes>OUTBOX_MAX_BYTES)
          throw new Error("outbox_capacity");
        const key=Number(await request(q.add(batch)));
        await request(m.put({scope,count:meta.count+1,bytes:meta.bytes+batch.bytes}));
        return Object.freeze({...batch,key});
      });
    },
    first:async()=> (await peek(1))[0],
    peek,
    async remove(batch:QueuedInkBatch){
      if(batch.scope!==scope)throw new Error("outbox_scope_mismatch");
      await write(async(q,m)=>{
        const row=await request(q.get(batch.key)) as QueuedInkBatch|undefined;
        if(!row)return; // idempotent after uncertain local deletion
        if(row.scope!==scope||row.wire!==batch.wire||row.requestId!==batch.requestId)
          throw new Error("outbox_identity_mismatch");
        const meta:Meta|undefined=await request(m.get(scope));
        if(!meta||meta.count<1||meta.bytes<row.bytes)throw new Error("outbox_corrupt_meta");
        await request(q.delete(batch.key));
        await request(m.put({scope,count:meta.count-1,bytes:meta.bytes-row.bytes}));
      });
    },
    close:()=>db.close(),
  };
}
