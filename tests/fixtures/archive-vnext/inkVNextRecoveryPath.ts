import {inkOutboxScope,matchesQueuedInkIntent,type QueuedInkBatch} from "../../../src/inkVNextOutbox";
import type {InkCutCommand} from "../../../src/inkVNextCutHistory";
import type {InkPoint} from "../../../src/inkVNextStore";

type Sweep={start:InkPoint;end:InkPoint;radius:number};
type Export={
  format:string;account:string;board:string;writer:string;epoch:number;
  memory:{blockedReason:string;erase:{mode:string;queued:boolean;flight:InkCutCommand[];pending:Sweep[];following:unknown[]}};
  durable:{status:string;data:{account:string;board:string;epoch:number;writer:string;batches:QueuedInkBatch[]}};
};
const point=(p:InkPoint)=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e7);

// A v1 export did not save candidate IDs for every movement. Never run its
// sweeps against the whole current board. Only a single unbroken flight with
// a surviving, unchanged terminal identity can be continued explicitly.
export function readRecoveryPath(text:string,account:string,board:string,writer:string,epoch:number){
  const d=JSON.parse(text) as Export;
  const e=d.memory.erase,f=e.flight,data=d.durable.data,batch=data.batches[0];
  const scope=inkOutboxScope(account,board,writer,epoch);
  if(d.format!=="lektrus-ink-blocked-recovery-v1"||d.memory.blockedReason!=="archive_capacity"||
    d.durable.status!=="read"||[d,data].some(v=>v.account!==account||v.board!==board||v.writer!==writer||v.epoch!==epoch)||
    data.batches.length!==1||batch.scope!==scope||!Array.isArray(f)||!f.length||f.length>32||
    !matchesQueuedInkIntent(batch,f)||e.mode!=="partial"||e.queued!==true||e.following.length||
    !Array.isArray(e.pending)||!e.pending.length||e.pending.length>8192||
    f.some((op,i)=>op.type!=="cut_sweep"||op.area!==true||op.children.length!==1||
      (i>0&&op.stroke_id!==f[i-1].children[0]))||
    e.pending.some(s=>!point(s.start)||!point(s.end)||s.radius!==f[0].radius||!(s.radius>0&&s.radius<=10000)))
    throw Error("Несовместимый файл восстановления.");
  return {id:f.at(-1)!.children[0],sweeps:e.pending};
}
