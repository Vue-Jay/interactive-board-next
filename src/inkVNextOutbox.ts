/** Account/board/writer-scoped durable FIFO. Experimental, not mounted in BoardApp.
 * One logical writer owns a scope; operation IDs must remain unique per actor.
 * A batch is immutable serialized JSON; retries send exactly the same payload.
 */
import {validInkBatchTypes,INK_BATCH_MAX,INK_CUT_HISTORY_MAX} from "./inkVNextCutLimits";
export type QueuedInkBatch=Readonly<{key:number;scope:string;requestId:string;wire:string;bytes:number;
  intentIds?:readonly string[]}>;
export type RetiredInkPrefix=Readonly<{requestId:string;receiptThrough:number}>;
export type AppliedBatch=Readonly<{batch:QueuedInkBatch;receiptThrough:number}>;
export type TerminalSweepRejection=Readonly<{batch:QueuedInkBatch;observedHead:number}>;
export interface InkOutbox {
  enqueueDraw?(drafts:readonly Record<string,unknown>[]):Promise<QueuedInkBatch>;
  enqueueEdit?(operations:readonly Record<string,unknown>[]):Promise<QueuedInkBatch>;
  enqueue(operations:readonly Record<string,unknown>[]):Promise<QueuedInkBatch>;
  first():Promise<QueuedInkBatch|undefined>;
  peek(limit:number):Promise<readonly QueuedInkBatch[]>;
  remove(batch:QueuedInkBatch,receiptThrough:number):Promise<void>;
  removePrefix?(entries:readonly AppliedBatch[]):Promise<void>;
  retiredPrefix?():Promise<RetiredInkPrefix|null>;
  settleRejectedSweep?(evidence:TerminalSweepRejection):Promise<void>;
}
export const OUTBOX_MAX_BYTES=32*1024*1024;
export const OUTBOX_MAX_BATCHES=2048;
const MAX_BATCH_BYTES=512*1024;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const BOUND=/^d2_[A-Za-z0-9_-]{110}$/;
const EDIT_KINDS=new Set(["translate","erase","restore","cut_sweep","cut_whole","undo_cut","undo_cut_tree"]);
export function isOutboxQuotaError(error:unknown):boolean{
  return typeof error==="object"&&error!==null&&"name" in error&&error.name==="QuotaExceededError";
}
export function isMixedInkTranslation(ops:readonly Record<string,unknown>[]){
  let ink=false,object=false;
  for(const op of ops){
    if(op?.type==="translate")ink=true;
    else if(op?.type==="object_translate")object=true;
    else return false;
  }
  return ink&&object;
}
export function canBindInkEdit(ops:readonly Record<string,unknown>[],objects=false,mixedTranslation=false){
  if(!ops.length||ops.length>INK_BATCH_MAX)return false;
  if(objects&&mixedTranslation&&isMixedInkTranslation(ops))return true;
  const kind=ops[0]?.type;
  if(kind==="object_set"||kind==="object_translate")return objects&&ops.every(op=>op?.type===kind);
  return ops.every(op=>EDIT_KINDS.has(String(op?.type)));
}
/** Only call after exact wire ACK, projection coverage and durable FIFO retirement.
 * The local intent identity is never sent on wire. For remapped batches also
 * check the full original intent body, with only the operation ID substituted.
 */
export function matchesQueuedInkIntent(batch:QueuedInkBatch,intent:readonly Record<string,unknown>[]){
  const ops=JSON.parse(batch.wire).operations as Record<string,unknown>[];
  if(ops.length!==intent.length)return false;
  const ids=batch.intentIds;
  if(ids===undefined)return ops.every((op,i)=>op.op_id===intent[i].op_id);
  if(!Array.isArray(ids)||ids.length!==ops.length||new Set(ids).size!==ids.length||
    !ids.every(id=>typeof id==="string"&&IDENT.test(id))||!canBindInkEdit(ops,true,true))return false;
  return ops.every((op,i)=>typeof op.op_id==="string"&&BOUND.test(op.op_id)&&
    ids[i]===intent[i].op_id&&JSON.stringify({...op,op_id:ids[i]})===JSON.stringify(intent[i]));
}
export function makeInkBatch(scope:string,requestId:string,operations:readonly Record<string,unknown>[]){
  return serializeBatch(scope,requestId,serializeOperations(operations));
}
function serializeOperations(operations:readonly Record<string,unknown>[]){
  if(!Array.isArray(operations)||operations.length<1||operations.length>INK_CUT_HISTORY_MAX||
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
  return body;
}
export function isBoundInkSweep(batch:QueuedInkBatch){
  const parsed=JSON.parse(batch.wire) as {type?:unknown;request_id?:unknown;operations?:Record<string,unknown>[]};
  return parsed.type==="submit"&&parsed.request_id===batch.requestId&&Array.isArray(parsed.operations)&&
    parsed.operations.length>0&&parsed.operations.length<=INK_BATCH_MAX&&
    parsed.operations.every(op=>op?.type==="cut_sweep"&&typeof op.op_id==="string"&&BOUND.test(op.op_id))&&
    new Set(parsed.operations.map(op=>op.stroke_id)).size===parsed.operations.length&&
    !!batch.intentIds&&batch.intentIds.length===parsed.operations.length;
}
function serializeBatch(scope:string,requestId:string,body:string){
  if(!IDENT.test(requestId))throw new Error("invalid_outbox_batch");
  const encoder=new TextEncoder();
  const wire='{"type":"submit","request_id":'+JSON.stringify(requestId)+',"operations":'+body+'}';
  return {scope,requestId,wire,bytes:encoder.encode(wire).length};
}
// Writer names are shared across installations. Allocate a random incarnation
// per empty scope, independently of IDB's non-contiguous global primary key.
// The final nonce distinguishes divergent batches from a restored profile.
type Prefix={writer:string;issued:number;retired:number;lastRequest:string|null;receiptThrough:number;lastRejected?:true};
type Meta={scope:string;count:number;bytes:number;prefix?:Prefix;rejectedSweeps?:readonly TerminalSweepRejection[]};
const UUID4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function matchesOrdinal(id:string,writer:string,n:number){
  const start="q1_"+writer+"_"+n+"_";
  return id.startsWith(start)&&UUID4.test(id.slice(start.length));
}
function checkedPrefix(meta:Meta){
  const p=meta.prefix;
  if(p===undefined)return; // v1 rows, including writes by a downgraded client
  if(!p||!UUID4.test(p.writer)||!Number.isSafeInteger(p.issued)||!Number.isSafeInteger(p.retired)||
    p.retired<0||p.issued<p.retired||p.issued-p.retired!==meta.count||
    !Number.isSafeInteger(p.receiptThrough)||(p.lastRejected!==undefined&&p.lastRejected!==true)||(p.retired===0?
      p.lastRejected!==undefined||p.lastRequest!==null||p.receiptThrough!==0:
      p.receiptThrough<1||typeof p.lastRequest!=="string"||!matchesOrdinal(p.lastRequest,p.writer,p.retired)))
    throw Error("outbox_corrupt_prefix");
  return p;
}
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
    return {account,board,writer,epoch:old,batches,...(meta?.rejectedSweeps?.length?{rejectedSweeps:meta.rejectedSweeps}:{})};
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

// Binary layout is shared with server/ink_draw_receipts.py. All fields are
// fixed width. Allocate once inside the transaction assigning the q1 ordinal.
// Keep the existing public own_op_id and immutable submit wire formats.
function drawId(board:string,actor:string,writer:string,nonce:string,epoch:number,ordinal:number,count:number,index:number){
  const bytes=new Uint8Array(82),view=new DataView(bytes.buffer);
  for(const [slot,uuid] of [board,actor,writer,nonce].entries()){
    const raw=uuid.replaceAll("-","");
    if(!/^[a-f0-9]{32}$/i.test(raw))throw Error("invalid_draw_scope");
    for(let i=0;i<16;i++)bytes[slot*16+i]=parseInt(raw.slice(i*2,i*2+2),16);
  }
  view.setBigUint64(64,BigInt(epoch));view.setBigUint64(72,BigInt(ordinal));
  bytes[80]=count;bytes[81]=index;
  return "d2_"+btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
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
  async function persist(payload:string|readonly Record<string,unknown>[],bindEdit=false){
    return write(async(q,m)=>{
      const meta:Meta=(await request(m.get(scope)))??{scope,count:0,bytes:0};
      // Never number an existing untracked suffix or infer its history.
      // Old clients rewrite meta without prefix; drain those bytes as v1.
      const prefix=checkedPrefix(meta)??(meta.count===0?
        {writer:crypto.randomUUID(),issued:0,retired:0,lastRequest:null,receiptThrough:0}:undefined);
      if(prefix&&prefix.issued===Number.MAX_SAFE_INTEGER)throw Error("outbox_sequence_exhausted");
      const nonce=crypto.randomUUID();
      const requestId=prefix?"q1_"+prefix.writer+"_"+(++prefix.issued)+"_"+nonce:nonce;
      let intentIds:readonly string[]|undefined;
      let body:string;
      if(typeof payload==="string"){
        body=payload;
        if(bindEdit&&prefix){
          const original=JSON.parse(payload) as Record<string,unknown>[];
          intentIds=Object.freeze(original.map(op=>op.op_id as string));
          body=serializeOperations(original.map((op,i)=>({...op,
            op_id:drawId(board,account,prefix.writer,nonce,epoch??0,prefix.issued,original.length,i)})));
        }
        // Unnumbered legacy suffix: keep the original intent IDs verbatim.
      }else{
        body=serializeOperations(payload.map((draft,i)=>({
          ...draft,op_id:prefix?drawId(board,account,prefix.writer,nonce,epoch??0,prefix.issued,payload.length,i):crypto.randomUUID(),
        })));
      }
      const serialized=serializeBatch(scope,requestId,body);
      // Include bounded private correlation metadata in the existing capacity
      // accounting. Older clients still read/send the exact same wire bytes.
      const batch=intentIds?{...serialized,intentIds,
        bytes:serialized.bytes+new TextEncoder().encode(JSON.stringify(intentIds)).length}:serialized;
      if(meta.count>=OUTBOX_MAX_BATCHES||meta.bytes+batch.bytes>OUTBOX_MAX_BYTES)
        throw new Error("outbox_capacity");
      const key=Number(await request(q.add(batch)));
      await request(m.put({...meta,scope,count:meta.count+1,bytes:meta.bytes+batch.bytes,prefix}));
      return Object.freeze({...batch,key});
    });
  }
  // One strict commit for a prefix already covered by both ACK and projection.
  // Never wait to form a group, and never advance past a missing identity.
  async function removePrefix(entries:readonly AppliedBatch[]){
    if(entries.length<1||entries.length>8)throw Error("invalid_outbox_window");
    const ready=entries.map(({batch,receiptThrough})=>{
      if(!Number.isSafeInteger(receiptThrough)||receiptThrough<1)throw Error("invalid_receipt_watermark");
      if(batch.scope!==scope)throw Error("outbox_scope_mismatch");
      return {batch,receiptThrough};
    });
    await write(async(q,m)=>{
      const [rows,meta]=await Promise.all([
        request<QueuedInkBatch[]>(q.index("scope").getAll(IDBKeyRange.only(scope),ready.length)),
        request<Meta|undefined>(m.get(scope)),
      ]);
      if(rows[0]?.key!==ready[0].batch.key){
        // A single uncertain local retry may have completed already.
        if(ready.length===1&&!await request(q.get(ready[0].batch.key)))return;
        throw Error("outbox_not_head");
      }
      if(!meta||meta.count<ready.length)throw Error("outbox_corrupt_meta");
      const prefix=checkedPrefix(meta);
      let bytes=meta.bytes;
      for(const [i,{batch,receiptThrough}] of ready.entries()){
        const row=rows[i];
        if(row?.key!==batch.key)throw Error("outbox_not_head");
        if(row.scope!==scope||row.wire!==batch.wire||row.requestId!==batch.requestId||
          row.bytes!==batch.bytes||JSON.stringify(row.intentIds)!==JSON.stringify(batch.intentIds))
          throw Error("outbox_identity_mismatch");
        bytes-=row.bytes;
        if(!Number.isSafeInteger(bytes)||bytes<0)throw Error("outbox_corrupt_meta");
        if(prefix){
          if(!matchesOrdinal(row.requestId,prefix.writer,prefix.retired+1))throw Error("outbox_prefix_gap");
          prefix.retired++;
          prefix.lastRequest=row.requestId;
          prefix.receiptThrough=receiptThrough;delete prefix.lastRejected;
        }
      }
      await Promise.all([...rows.map(row=>request(q.delete(row.key))),
        request(m.put({...meta,scope,count:meta.count-ready.length,bytes,prefix}))]);
    });
  }
  async function settleRejectedSweep({batch,observedHead}:TerminalSweepRejection){
    if(batch.scope!==scope||!Number.isSafeInteger(observedHead)||observedHead<1||!isBoundInkSweep(batch))
      throw Error("invalid_terminal_sweep");
    await write(async(q,m)=>{
      const [rows,meta]=await Promise.all([
        request<QueuedInkBatch[]>(q.index("scope").getAll(IDBKeyRange.only(scope),1)),
        request<Meta|undefined>(m.get(scope)),
      ]);
      if(!meta)throw Error("outbox_corrupt_meta");
      const row=rows[0],prefix=checkedPrefix(meta);
      const equal=(a:QueuedInkBatch,b:QueuedInkBatch)=>a.key===b.key&&a.scope===b.scope&&a.wire===b.wire&&
        a.requestId===b.requestId&&a.bytes===b.bytes&&JSON.stringify(a.intentIds)===JSON.stringify(b.intentIds);
      const previous=meta.rejectedSweeps??[];
      if(previous.some(x=>x.observedHead===observedHead&&equal(x.batch,batch)))return;
      if(!row||!equal(row,batch)||!prefix||!matchesOrdinal(row.requestId,prefix.writer,prefix.retired+1))
        throw Error("terminal_sweep_not_exact_head");
      const bytes=meta.bytes-row.bytes;
      if(!Number.isSafeInteger(bytes)||bytes<0)throw Error("outbox_corrupt_meta");
      prefix.retired++;prefix.lastRequest=row.requestId;prefix.receiptThrough=observedHead;prefix.lastRejected=true;
      // A bounded audit history of already proven non-commits, never a
      // second sendable queue and never included in the live capacity.
      const rejectedSweeps=Object.freeze([...previous.slice(-7),{batch:row,observedHead}]);
      await Promise.all([request(q.delete(row.key)),request(m.put({...meta,count:meta.count-1,bytes,prefix,rejectedSweeps}))]);
    });
  }
  return {
    listRetained,readRetained,readCurrent:()=>recovery.readScope(epoch??null),
    async enqueue(operations:readonly Record<string,unknown>[]){
      return persist(serializeOperations(operations));
    },
    async enqueueEdit(operations:readonly Record<string,unknown>[]){
      if(!canBindInkEdit(operations,true,true))throw Error("invalid_bound_edit");
      return persist(serializeOperations(operations),true);
    },
    async enqueueDraw(drafts:readonly Record<string,unknown>[]){
      if(!drafts.length||drafts.length>INK_BATCH_MAX||drafts.some(op=>
          "op_id" in op||!["begin","append","finish"].includes(String(op.type))))throw Error("invalid_draw_draft");
      return persist(structuredClone(drafts));
    },
    first:async()=> (await peek(1))[0],
    peek,
    async retiredPrefix():Promise<RetiredInkPrefix|null>{
      const tx=db.transaction("meta","readonly"),finished=done(tx);void finished.catch(()=>{});
      const meta=await request<Meta|undefined>(tx.objectStore("meta").get(scope));
      await finished;
      // Deliver retained work first, including its explicit permission failure.
      if(!meta||meta.count)return null;
      const prefix=checkedPrefix(meta);
      return prefix?.lastRequest&&!prefix.lastRejected?Object.freeze({requestId:prefix.lastRequest,receiptThrough:prefix.receiptThrough}):null;
    },
    removePrefix,settleRejectedSweep,
    remove:(batch:QueuedInkBatch,receiptThrough:number)=>removePrefix([{batch,receiptThrough}]),
    close:()=>db.close(),
  };
}
