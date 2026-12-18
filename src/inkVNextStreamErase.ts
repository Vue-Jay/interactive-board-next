/**
 * Experimental partial eraser: preserve every sampled segment (including
 * bends), one durable batch at a time. Predicted fragments use the exact
 * future IDs, not an expiring duplicate layer. Only the server determines
 * committed geometry. An incremental confirmed spatial index is the default.
 */
import {rawInkPoints,worldInkPoint} from "./inkVNextStore";
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
import {matchesQueuedInkIntent} from "./inkVNextOutbox";
import {clipInkSweep,hitsInkSweep} from "./inkVNextClipping";
import {createInkSpatialIndex} from "./inkVNextSpatial";
import type {InkCutCommand,RetiredInkCut} from "./inkVNextCutHistory";
import {planRebasedInkSweep} from "./inkVNextRebaseCut";
import {cutHistoryFits} from "./inkVNextCutLimits";
type View=Pick<ConfirmedInkStore,"get"|"getIds"|"subscribeChanges">;
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
// Local resource limits are recoverable. Keep stable diagnostic codes
// separate from both UI text and failures of an uncertain journal write.
export class EraserLimit extends Error{}
export class EraserInterruption extends Error{}
export type StreamingEraserMode="partial"|"stroke";
type Sweep=Readonly<{start:InkPoint;end:InkPoint;radius:number}>;
type Flight={
  sources:Map<string,ConfirmedStroke>;
  children:Map<string,ConfirmedStroke>;
  operations:readonly InkCutCommand[];
  queued:boolean;
  echoed:boolean;
  witness?:NonNullable<ReturnType<ConfirmedInkStore["watchCutLineage"]>>;
  awaitingRefusal?:true;
};
type Gesture={last:InkPoint;radius:number;mode:StreamingEraserMode;pending:Sweep[];flight:Flight|null;ending:boolean;invalid:boolean;
  history:RetiredInkCut[];limited:boolean;didRebase?:true};
type Options={
  confirmed:ConfirmedInkStore;base:View;
  candidates?:(sweep:Sweep)=>readonly string[];
  canEdit:(stroke:ConfirmedStroke)=>boolean;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  newId?:()=>string;onError?:(error:unknown)=>void;
  canSettleRejectedSweep?:()=>boolean;
  onCompleted?:(steps:readonly RetiredInkCut[])=>void;
};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_JOINED_SWEEPS=16,MAX_PENDING=256,MAX_CANDIDATES=256,MAX_OPS=32,MAX_POINTS=500_000;
function point(p:InkPoint):InkPoint{
  if(!Array.isArray(p)||p.length!==2||![p[0],p[1]].every(v=>Number.isFinite(v)&&Math.abs(v)<=10_000_000))
    throw new Error("invalid_erase_point");
  return Object.freeze([p[0],p[1]] as [number,number]);
}
function fragment(s:ConfirmedStroke,key:string,points:InkPoint[]):ConfirmedStroke{
  const immutable=Object.freeze(points.map(point));
  return Object.freeze({...s,id:key,generation:1,finished:true,count:points.length,
    translation:Object.freeze([0,0] as [number,number]),rotation:0,
    tail:Object.freeze({previous:null,points:immutable})});
}
function sameSource(a:ConfirmedStroke|undefined,b:ConfirmedStroke){
  if(!a||a.generation!==b.generation||a.author!==b.author||a.kind!==b.kind||
    a.color!==b.color||a.weight!==b.weight||a.count!==b.count||a.finished!==b.finished||
    a.rotation!==b.rotation||a.translation[0]!==b.translation[0]||a.translation[1]!==b.translation[1])return false;
  if(a.tail===b.tail)return true;
  const x=rawInkPoints(a),y=rawInkPoints(b);
  return x.every((p,i)=>p[0]===y[i][0]&&p[1]===y[i][1]);
}
export function createStreamingInkErase(options:Options){
  const {base,confirmed}=options;
  const index=options.candidates?null:createInkSpatialIndex(confirmed);
  const candidatesFor=options.candidates??index!.candidates;
  const uid=options.newId??(()=>crypto.randomUUID());
  const listeners=new Set<Changes>();
  let active:Gesture|null=null,disposed=false,blocked=false,pumping=false,repump=false;
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function publish(keys:ReadonlySet<string>,snapshot=false){
    for(const fn of [...listeners])try{fn(keys,snapshot)}catch(error){report(error)}
  }
  function keys(f:Flight){return new Set([...f.sources.keys(),...f.children.keys()])}
  function closeWitness(f:Flight|undefined|null){f?.witness?.close();if(f)delete f.witness}
  function invalidate(g:Gesture,error:unknown){
    if(g.invalid)return;
    g.invalid=true;closeWitness(g.flight);
    // Keep unsent trajectory available for explicit recovery; never replay
    // stale coordinates automatically against changed generations.
    if(g.flight)publish(keys(g.flight));
    report(error);
  }
  function compatible(f:Flight){
    // Before echo, all original strokes must still match. After echo, all
    // sources must be absent and only the expected new IDs may be present.
    // The server's coordinates win; no equality assumption for JS/Python
    // floating-point intersections. ACK is required before the next sweep.
    const original=[...f.sources].every(([id,s])=>sameSource(confirmed.get(id),s)&&base.get(id)===confirmed.get(id));
    const none=[...f.children.keys()].every(id=>!confirmed.get(id)&&!base.get(id));
    if(original&&none&&!f.echoed)return true;
    const removed=[...f.sources.keys()].every(id=>!confirmed.get(id)&&!base.get(id));
    const inserted=[...f.children].every(([id,s])=>{
      const live=confirmed.get(id);
      return !!live&&base.get(id)===live&&live.author===s.author&&live.generation===1&&live.finished&&
        live.kind===s.kind&&live.color===s.color&&live.weight===s.weight;
    });
    if(removed&&inserted){f.echoed=true;return true}
    return false;
  }
  const unsubscribe=base.subscribeChanges((changed,snapshot)=>{
    const g=active,f=g?.flight;
    if(!g||!f||g.invalid||(!snapshot&&![...changed].some(id=>f.sources.has(id)||f.children.has(id)))){
      publish(changed,snapshot);return;
    }
    const all=new Set([...changed,...keys(f)]);
    if(!compatible(f)){
      if(f.witness){
        // Hide speculative fragments immediately, but wait for the durable
        // outcome. A peer can also overtake an already visible own echo
        // in a later event page before its ACK or prefix confirmation.
        f.awaitingRefusal=true;
      }else invalidate(g,new Error("stream_erase_conflict"));
    }
    publish(all,snapshot);
  });
  function get(id:string){
    const g=active,f=g?.flight;
    if(g&&!g.invalid&&f&&!f.echoed&&!f.awaitingRefusal){
      if(f.sources.has(id))return undefined;
      if(f.children.has(id))return f.children.get(id);
    }
    return base.get(id);
  }
  function getIds(){
    const ids=base.getIds(),g=active,f=g?.flight;
    if(!g||g.invalid||!f||f.echoed||f.awaitingRefusal)return ids;
    return [...ids.filter(id=>!f.sources.has(id)),...f.children.keys()];
  }
  function prepare(sweep:Sweep,mode:StreamingEraserMode,used:Set<string>,prior:Flight|null):Flight|null|"dependent"{
    const candidates=candidatesFor(sweep);
    if(candidates.length>MAX_CANDIDATES)throw new Error("erase_candidate_capacity");
    const sources=new Map<string,ConfirmedStroke>(),children=new Map<string,ConfirmedStroke>();
    const operations:InkCutCommand[]=[];
    let visited=0;
    function id(){
      const key=uid();
      if(!IDENT.test(key)||used.has(key)||confirmed.get(key)||base.get(key))throw new Error("invalid_erase_id");
      used.add(key);return key;
    }
    for(const key of new Set(candidates)){
      // Whole cuts already remove the complete source. A partial cut
      // produces new IDs and geometry, so wait for its authoritative echo
      // before testing a later segment against any of those fragments.
      if(prior?.sources.has(key)){
        if(mode==="stroke")continue;
        return "dependent";
      }
      const s=confirmed.get(key);
      // Local/unconfirmed/unfinished ink requires separate admission policy.
      if(!s||!s.finished||base.get(key)!==s||!options.canEdit(s))continue;
      visited+=s.count;
      if(visited>MAX_POINTS)throw new Error("erase_point_budget");
      const world=rawInkPoints(s).map(p=>worldInkPoint(s,p));
      const radius=sweep.radius+s.weight/2;
      const runs=mode==="stroke"?(hitsInkSweep(world,sweep.start,sweep.end,radius)?[]:null):
        clipInkSweep(world,sweep.start,sweep.end,radius);
      if(runs===null)continue;
      if(operations.length>=MAX_OPS)throw new Error("erase_batch_capacity");
      sources.set(key,s);
      const childIds:string[]=[];
      for(const run of runs){
        const child=id();
        children.set(child,fragment(s,child,run));childIds.push(child);
      }
      operations.push(Object.freeze({type:mode==="stroke"?"cut_whole":"cut_sweep",op_id:id(),stroke_id:key,generation:s.generation,
        offset:s.count,x:sweep.start[0],y:sweep.start[1],end_x:sweep.end[0],end_y:sweep.end[1],
        radius:sweep.radius,children:Object.freeze(childIds)}));
    }
    return operations.length?{sources,children,operations:Object.freeze(operations),queued:false,echoed:false}:null;
  }
  async function submit(g:Gesture,flight:Flight){
    if(options.canSettleRejectedSweep?.()&&flight.operations.length>0&&flight.operations.every(op=>op.type==="cut_sweep"))
      flight.witness=confirmed.watchCutLineage([...flight.sources.values()])??undefined;
    g.flight=flight;
    publish(keys(flight));
    await options.enqueue(flight.operations);
    flight.queued=true;
  }
  // Selection deletion is one whole-stroke cut per selected identity.
  // Use a point on the stroke as the hit witness. Crossings or adjacent
  // strokes must never be included by a spatial query here.
  function removeSelection(ids:readonly string[]){
    if(disposed||blocked||active||!confirmed.hasSnapshot()||!ids.length||ids.length>MAX_OPS)
      throw Error("Выберите от 1 до 32 штрихов для удаления.");
    const sources=new Map<string,ConfirmedStroke>(),used=new Set<string>();
    const operations:InkCutCommand[]=[];
    for(const key of ids){
      const s=confirmed.get(key);
      if(!s?.finished||sources.has(key)||base.get(key)!==s||!options.canEdit(s))
        throw Error("Штрих изменился или защищён от удаления.");
      const at=point(worldInkPoint(s,s.tail.points[s.tail.points.length-1]));
      const op_id=uid();
      if(!IDENT.test(op_id)||used.has(op_id))throw Error("invalid_erase_id");
      used.add(op_id);sources.set(key,s);
      operations.push(Object.freeze({type:"cut_whole",op_id,stroke_id:key,generation:s.generation,
        offset:s.count,x:at[0],y:at[1],end_x:at[0],end_y:at[1],radius:1,children:Object.freeze([])}));
    }
    const g:Gesture={last:[operations[0].x,operations[0].y],radius:1,mode:"stroke",pending:[],flight:null,
      ending:true,invalid:false,history:[],limited:false};
    active=g;
    void submit(g,{sources,children:new Map(),operations:Object.freeze(operations),queued:false,echoed:false})
      .catch(error=>{blocked=true;invalidate(g,error)});
  }
  function reachLimit(g:Gesture,code:string){
    g.limited=true;g.pending.length=0;report(new EraserLimit(code));
  }
  async function pump(){
    if(pumping){repump=true;return}
    const g=active;
    if(!g||g.invalid||g.flight||disposed||blocked)return;
    pumping=true;
    try{
      while(g.pending.length&&!g.invalid&&!g.flight&&!disposed&&active===g){
        // A single ACK can leave a bent path in the queue. Pack only
        // independent sweeps, in order, within the usual 32-op limit.
        // Never delay an isolated movement to wait for another sample.
        let flight:Flight|null=null;
        const used=new Set<string>();
        for(let i=0;i<MAX_JOINED_SWEEPS&&g.pending.length;i++){
          let next:ReturnType<typeof prepare>;
          try{next=prepare(g.pending[0],g.mode,used,flight)}catch(error){
            // Pure local capacity failures precede any write. They do
            // not invalidate the connection or earlier undoable cuts.
            const code=error&&typeof error==="object"&&"message" in error?error.message:null;
            if(typeof code==="string"&&["erase_batch_capacity","erase_candidate_capacity",
              "erase_point_budget","cut_point_capacity","cut_fragment_capacity"].includes(code)){
              reachLimit(g,code);break;
            }
            throw error;
          }
          if(next==="dependent")break;
          if(next){
            const ops:readonly InkCutCommand[]=flight?[...flight.operations,...next.operations]:next.operations;
            if(ops.length>MAX_OPS)break;
            if(options.onCompleted&&!cutHistoryFits([...g.history.map(step=>step.operation),...ops])){
              reachLimit(g,"cut_history_gesture_capacity");break;
            }
            if(!flight)flight=next;
            else{
              for(const [id,source] of next.sources)flight.sources.set(id,source);
              for(const [id,child] of next.children)flight.children.set(id,child);
              flight.operations=Object.freeze(ops);
            }
          }
          g.pending.shift();
          if(flight?.operations.length===MAX_OPS)break;
        }
        if(!flight)continue;
        await submit(g,flight);
      }
      if(g.ending&&!g.flight&&!g.pending.length&&!g.invalid&&active===g)complete(g);
    }catch(error){
      blocked=!!g.flight;
      invalidate(g,error);
    }finally{
      pumping=false;
      if(repump){repump=false;void pump()}
    }
  }
  // A quick erase may be released while the previous draw is retiring.
  // Reject changed targets in the buffered sweep, including strokes that
  // appeared, disappeared, moved or changed permissions while waiting.
  // Immutable strokes usually compare by reference. A local draw and its
  // echo may use different chunks, so check exact geometry in that case.
  function captureFence(){
    const scene=new Map<string,ConfirmedStroke>();
    for(const id of getIds()){
      const s=get(id);
      if(s?.finished&&options.canEdit(s))scene.set(id,s);
    }
    return (path?:{points:readonly InkPoint[];radius:number})=>{
      if(disposed||blocked||active)return false;
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      if(path)for(const [x,y] of path.points){
        left=Math.min(left,x);right=Math.max(right,x);
        top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      // Conservative world bounds include connecting segments and round
      // caps. Only skip a change if separation is certain on one axis.
      let budget=MAX_POINTS;
      function outside(s:ConfirmedStroke){
        if(!path?.points.length||!Number.isFinite(path.radius)||path.radius<=0||(budget-=s.count)<0)return false;
        const pad=path.radius+s.weight/2+1e-7;
        let west=true,east=true,north=true,south=true;
        for(let chunk:ConfirmedStroke["tail"]|null=s.tail;chunk;chunk=chunk.previous){
          for(const p of chunk.points){
            const [x,y]=worldInkPoint(s,p);
            west&&=x<left-pad;east&&=x>right+pad;
            north&&=y<top-pad;south&&=y>bottom+pad;
            if(!(west||east||north||south))return false;
          }
        }
        return true;
      }
      let matched=0;
      for(const id of getIds()){
        const s=get(id);
        if(!s?.finished||!options.canEdit(s))continue;
        const old=scene.get(id);
        if(old)matched++;
        if(old===s||old&&sameSource(s,old))continue;
        if(!outside(s)||old&&!outside(old))return false;
      }
      if(matched!==scene.size)for(const [id,old] of scene){
        const s=get(id);
        if((!s?.finished||!options.canEdit(s))&&!outside(old))return false;
      }
      return true;
    };
  }
  function begin(at:InkPoint,radius:number,mode:StreamingEraserMode="partial"){
    if(disposed||blocked||active||!confirmed.hasSnapshot()||!Number.isFinite(radius)||radius<=0||radius>10000||
       (mode!=="partial"&&mode!=="stroke"))
      throw new Error("stream_erase_unavailable");
    const p=point(at);
    active={last:p,radius,mode,pending:[Object.freeze({start:p,end:p,radius})],flight:null,ending:false,invalid:false,
      history:[],limited:false};
    void pump();
  }
  function update(at:InkPoint){
    const g=active;
    if(!g||g.invalid||g.ending||disposed||blocked)throw new Error("stream_erase_not_active");
    const p=point(at);
    if(g.limited||g.flight?.awaitingRefusal)return; // do not aim new segments at a changing scene
    if(p[0]===g.last[0]&&p[1]===g.last[1])return;
    // A chain of co-directed, exactly collinear capsules covers exactly
    // the same area as one long capsule. Collapse only unsent segments.
    // Corners and reversals remain distinct in the journal and history.
    const prior=g.pending.at(-1);
    if(prior){
      const ax=g.last[0]-prior.start[0],ay=g.last[1]-prior.start[1];
      const bx=p[0]-g.last[0],by=p[1]-g.last[1];
      if(ax*by===ay*bx&&ax*bx+ay*by>0){
        g.pending[g.pending.length-1]=Object.freeze({start:prior.start,end:p,radius:g.radius});
        g.last=p;return;
      }
    }
    if(g.pending.length>=MAX_PENDING){
      // Stop accepting samples, but retire already queued segments and
      // keep their exact history. A full input buffer isn't a conflict.
      g.limited=true;
      report(new EraserLimit("erase_pending_limit"));
      return;
    }
    g.pending.push(Object.freeze({start:g.last,end:p,radius:g.radius}));
    g.last=p;void pump();
  }
  function finish(){
    const g=active;
    if(!g||g.invalid||g.ending||disposed||blocked)throw new Error("stream_erase_not_active");
    g.ending=true;void pump();
  }
  function complete(g:Gesture){
    active=null;
    if(!g.history.length)return;
    // Keep only whole independent trees. A peer can replace an earlier
    // confirmed leaf during this same gesture; undoing its root would
    // erase the peer's edit. Other roots in the gesture still belong to us.
    const roots=new Map<string,string>(),removed=new Map<string,string>();
    const leaves=new Map<string,ConfirmedStroke>(),invalidRoots=new Set<string>();
    const owners=g.history.map(({source,children})=>{
      const root=roots.get(source.id)??source.id;
      const previous=leaves.get(source.id);
      if(previous&&previous!==source)invalidRoots.add(root);
      leaves.delete(source.id);removed.set(source.id,root);
      for(const child of children){roots.set(child.id,root);leaves.set(child.id,child)}
      return root;
    });
    for(const [id,root] of removed)if(confirmed.get(id))invalidRoots.add(root);
    for(const [id,leaf] of leaves)if(confirmed.get(id)!==leaf)invalidRoots.add(roots.get(id)!);
    const safe=g.history.filter((_,i)=>!invalidRoots.has(owners[i]));
    if(safe.length)try{options.onCompleted?.(Object.freeze(safe))}catch(error){report(error)}
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=active,f=g?.flight;
    if(!g||!f)return;
    if(!matchesQueuedInkIntent(batch,f.operations))return;
    const valid=!g.invalid&&!f.awaitingRefusal&&compatible(f)&&f.echoed;
    const confirmedButOvertaken=!valid&&!g.invalid&&!!f.witness;
    closeWitness(f);
    if(confirmedButOvertaken){
      // A genuine receipt plus sequence coverage proves this was applied.
      // Its preview or undo targets may already be gone after a newer
      // peer edit. Stop this gesture without restoring stale geometry or
      // blocking later independent gestures; never synthesize history.
      g.flight=null;g.limited=true;g.pending.length=0;publish(keys(f));
      report(new EraserInterruption("Штрих уже изменил другой участник. Можно продолжить новым движением."));
      if(g.ending)complete(g);
      return;
    }
    if(valid&&options.onCompleted){
      for(const operation of f.operations){
        g.history.push(Object.freeze({operation,source:f.sources.get(operation.stroke_id)!,
          children:Object.freeze(operation.children.map(id=>confirmed.get(id)!))}));
      }
    }
    g.flight=null;
    if(!valid&&!g.invalid)invalidate(g,new Error("stream_erase_conflict"));
    publish(keys(f));
    if(valid)void pump();
  }
  function rejectedSweep(batch:QueuedInkBatch){
    const g=active,f=g?.flight;
    if(!g||!f||!matchesQueuedInkIntent(batch,f.operations))return false;
    if(g.invalid||disposed||blocked){closeWitness(f);return false}
    const plan=g.didRebase||!f.witness?null:planRebasedInkSweep(f.operations,{
      leaves:f.witness.leaves,read:confirmed.get,canEdit:s=>base.get(s.id)===s&&options.canEdit(s),
      idInUse:id=>!!base.get(id),newId:uid,
    });
    // The verified retry is for the dispatched sweep, not unsent samples
    // over a now different scene. Don't lose that distinction in the UI.
    const interrupted=g.pending.length>0||!g.ending;
    closeWitness(f);g.flight=null;g.limited=true;g.pending.length=0;g.didRebase=true;
    publish(keys(f));
    if(interrupted)report(new EraserInterruption("Штрих изменился во время стирания. Оставшуюся часть движения можно повторить."));
    if(plan?.length&&cutHistoryFits([...g.history.map(step=>step.operation),...plan.map(step=>step.operation)])){
      const sources=new Map<string,ConfirmedStroke>(),children=new Map<string,ConfirmedStroke>();
      const operations=Object.freeze(plan.map(step=>{
        sources.set(step.source.id,step.source);
        step.runs.forEach((run,i)=>{const key=step.operation.children[i];children.set(key,fragment(step.source,key,[...run]))});
        return step.operation;
      }));
      void submit(g,{sources,children,operations,queued:false,echoed:false})
        .catch(error=>{blocked=true;invalidate(g,error)});
      return true;
    }
    if(!interrupted&&(!plan||plan.length))report(new EraserInterruption("Штрих изменился. Если часть линии осталась, её можно стереть новым движением."));
    if(g.ending)complete(g);
    return true;
  }
  function onBlocked(reason:string){blocked=true;if(active)invalidate(active,new Error(reason))}
  function cancel(){
    const g=active;
    if(!g)return false;
    if(g.flight)return false; // do not abandon uncertain durable intent
    if(g.invalid){active=null;return true}
    complete(g);return true;
  }
  return {get,getIds,
    getCutPreview(id:string):readonly ConfirmedStroke[]|undefined{
      const g=active,f=g?.flight;
      if(!g||g.invalid||!f||f.awaitingRefusal||!f.sources.has(id))return undefined;
      const op=f.operations.find(operation=>operation.stroke_id===id)!;
      return op.children.map(key=>f.echoed?confirmed.get(key)!:f.children.get(key)!);
    },
    subscribeChanges:(fn:Changes)=>{listeners.add(fn);return()=>listeners.delete(fn)},
    begin,update,finish,captureFence,removeSelection,appliedBatch,rejectedSweep,onBlocked,cancel,isBusy:()=>!!active,isInvalid:()=>!!active?.invalid,isBlocked:()=>blocked,
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!active?.flight&&[...keys(active.flight)].some(locked),
    recovery:()=>active?{mode:active.mode,pending:active.pending.slice(),flight:active.flight?.operations??null,
      queued:active.flight?.queued??false,invalid:active.invalid,limited:active.limited}:null,
    dispose(){disposed=true;closeWitness(active?.flight);unsubscribe();index?.dispose();listeners.clear();active=null},
  };
}
