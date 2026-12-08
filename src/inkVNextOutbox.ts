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
export async function openInkOutbox(account:string,board:string,writer:string,
                                    factory:IDBFactory=indexedDB):Promise<InkOutbox&{close():void}>{
  if(![account,board,writer].every(v=>typeof v==="string"&&IDENT.test(v)))throw new Error("invalid_outbox_scope");
  const scope=JSON.stringify([account,board,writer]);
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
  return {
    async enqueue(operations){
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
    async remove(batch){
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
