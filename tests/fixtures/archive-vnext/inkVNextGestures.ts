/**
 * Experimental same-identity projection for confirmed freehand strokes.
 * Local drag updates are immediate; one atomic durable group on release.
 * Whole-stroke erasing hides the same IDs before the server confirms.
 * Never rebase an active gesture silently over a concurrent remote edit.
 * Partial eraser geometry, streaming remote dragging and BoardApp wiring
 * are intentionally not implemented here.
 */
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "../../../src/inkVNextStore";
import type {QueuedInkBatch} from "../../../src/inkVNextOutbox";
type View=Pick<ConfirmedInkStore,"get"|"getIds"|"subscribeChanges">;
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
type Options={
  confirmed:ConfirmedInkStore;
  base:View;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canEdit:(stroke:ConfirmedStroke,kind:"translate"|"erase")=>boolean;
  newId?:()=>string;
  onError?:(error:unknown)=>void;
};
type Gesture={
  kind:"translate"|"erase";
  source:Map<string,ConfirmedStroke>;
  projected:Map<string,ConfirmedStroke|null>;
  shift:InkPoint;
  operations:readonly Record<string,unknown>[]|null;
  opIds:Set<string>;
  visible:boolean;
  writing:boolean;
  queued:boolean;
};
const MAX_GROUP=32,MAX_COORD=10_000_000;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
export function createInkGestureProjection(options:Options){
  const {base,confirmed}=options;
  const uid=options.newId??(()=>crypto.randomUUID());
  const listeners=new Set<Changes>();
  let active:Gesture|null=null,disposed=false,blocked=false;
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function publish(keys:ReadonlySet<string>,snapshot=false){
    for(const fn of [...listeners])try{fn(keys,snapshot)}catch(error){report(error)}
  }
  function hide(g:Gesture){
    if(!g.visible)return;
    g.visible=false;
    publish(new Set(g.source.keys()));
  }
  function conflict(g:Gesture){
    hide(g);
    if(!g.operations&&active===g)active=null;
    report(new Error("ink_gesture_conflict"));
  }
  const unbind=base.subscribeChanges((keys,snapshot)=>{
    const g=active;
    const changed=new Set(keys);
    if(g&&g.visible&&(snapshot||[...keys].some(key=>g.source.has(key)))){
      // During a gesture, any authoritative change to a selected ID cancels
      // the entire speculative group, never just one member. After submit,
      // use the authoritative projection immediately and retain the lock
      // until validated durable retirement. A snapshot can change identity
      // even when geometry is identical; conservative invalidation is safe.
      g.visible=false;
      for(const key of g.source.keys())changed.add(key);
      if(!g.operations){
        active=null;
        report(new Error("ink_gesture_conflict"));
      }
    }
    publish(changed,snapshot);
  });
  function get(key:string){
    const g=active;
    if(g?.visible&&g.projected.has(key))return g.projected.get(key)??undefined;
    return base.get(key);
  }
  function getIds(){
    const keys=base.getIds(),g=active;
    if(!g?.visible||g.kind!=="erase")return keys;
    return keys.filter(key=>!g.source.has(key));
  }
  function capture(ids:readonly string[],kind:Gesture["kind"]):Gesture{
    if(disposed||blocked||active||!confirmed.hasSnapshot()||!ids.length||ids.length>MAX_GROUP||new Set(ids).size!==ids.length)
      throw new Error("ink_gesture_not_available");
    const source=new Map<string,ConfirmedStroke>();
    for(const key of ids){
      const s=confirmed.get(key);
      // Do not move or erase an unretired local drawing through this path.
      // Permission policy must be provided by the embedding application.
      if(!s||base.get(key)!==s||!options.canEdit(s,kind)||
         (kind==="translate"&&(!s.finished||s.generation>=Number.MAX_SAFE_INTEGER)))
        throw new Error("ink_gesture_target_not_available");
      source.set(key,s);
    }
    const g:Gesture={kind,source,projected:new Map(),shift:[0,0],operations:null,opIds:new Set(),
      visible:true,writing:false,queued:false};
    active=g;
    return g;
  }
  function beginMove(ids:readonly string[]){
    capture(ids,"translate");
  }
  function updateMove(dx:number,dy:number){
    const g=active;
    if(!g||g.kind!=="translate"||g.operations||!g.visible||blocked||disposed)
      throw new Error("ink_move_not_active");
    if(![dx,dy].every(v=>Number.isFinite(v)&&Math.abs(v)<=MAX_COORD))
      throw new Error("invalid_ink_move");
    const next=new Map<string,ConfirmedStroke>();
    for(const [key,s] of g.source){
      const translation=Object.freeze([s.translation[0]+dx,s.translation[1]+dy] as [number,number]);
      if(translation.some(v=>Math.abs(v)>3*MAX_COORD))throw new Error("ink_move_out_of_bounds");
      // Geometry remains immutable. No copying points, no React rerender.
      next.set(key,Object.freeze({...s,translation}));
    }
    g.shift=[dx,dy];g.projected=next;
    publish(new Set(g.source.keys()));
  }
  function cancel(){
    const g=active;
    if(!g||g.operations)return false;
    active=null;
    publish(new Set(g.source.keys()));
    return true;
  }
  async function submit(g:Gesture){
    if(disposed||blocked||active!==g||!g.visible||g.operations)
      throw new Error("ink_gesture_not_active");
    // All selected IDs use their original confirmed generation in one
    // transaction. Never silently split a selection across transactions.
    for(const [key,s] of g.source){
      if(confirmed.get(key)!==s||base.get(key)!==s){
        conflict(g);throw new Error("ink_gesture_conflict");
      }
    }
    if(g.kind==="translate"&&!g.shift[0]&&!g.shift[1]){cancel();return}
    const ops:Record<string,unknown>[]=[];
    const ids=new Set<string>();
    for(const [key,s] of g.source){
      const opId=uid();
      if(!IDENT.test(opId)||ids.has(opId))throw new Error("invalid_gesture_op_id");
      ids.add(opId);
      ops.push(Object.freeze({type:g.kind,op_id:opId,stroke_id:key,generation:s.generation,
        ...(g.kind==="translate"?{dx:g.shift[0],dy:g.shift[1]}:{})}));
    }
    g.operations=Object.freeze(ops);g.opIds=ids;g.writing=true;
    try{
      await options.enqueue(g.operations);
      g.queued=true;
    }catch(error){
      blocked=true;
      hide(g);
      report(error);
      throw error;
    }finally{g.writing=false}
  }
  async function commitMove(){
    const g=active;
    if(!g||g.kind!=="translate")throw new Error("ink_move_not_active");
    await submit(g);
  }
  async function erase(ids:readonly string[]){
    const g=capture(ids,"erase");
    for(const key of g.source.keys())g.projected.set(key,null);
    publish(new Set(g.source.keys()));
    await submit(g);
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=active;
    if(!g?.operations)return;
    const operations=JSON.parse(batch.wire).operations as Record<string,unknown>[];
    if(operations.length!==g.opIds.size||!operations.every(op=>typeof op.op_id==="string"&&g.opIds.has(op.op_id)))return;
    // The transport calls this only after ACK + confirmed watermark.
    active=null;
    publish(new Set(g.source.keys()));
  }
  function onBlocked(reason:string){
    blocked=true;
    if(active)hide(active);
    report(new Error(reason));
  }
  return {
    get,getIds,subscribeChanges:(cb:Changes)=>{listeners.add(cb);return()=>listeners.delete(cb)},
    beginMove,updateMove,commitMove,erase,cancel,appliedBatch,onBlocked,
    isBusy:()=>!!active,isBlocked:()=>blocked,
    recovery:()=>active?.operations?{operations:active.operations,queued:active.queued,writing:active.writing}:null,
    dispose(){
      disposed=true;unbind();listeners.clear();active=null;
    },
  };
}
