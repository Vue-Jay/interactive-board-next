/**
 * A sweep targets the immutable strokes present when input was sampled.
 * Follow replacements made by this writer, including dependent operations
 * inside one atomic packet. Preview the next packet while the journal is
 * busy, then rebuild it from authoritative fragments before submitting it.
 */
import {rawInkPoints,worldInkPoint} from "./inkVNextStore";
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
import {matchesQueuedInkIntent} from "./inkVNextOutbox";
import {clipInkArea,clipInkSweep,hitsInkSweep} from "./inkVNextClipping";
import {MASK_PATH_SEGMENTS,maskPathsFit,addInkMask,filterInkMasks,transformMasks,sameMasks,type InkMask} from "../../../src/inkAreaMask";
import {createInkSpatialIndex} from "./inkVNextSpatial";
import type {InkCutCommand,RetiredInkCut} from "./inkVNextCutHistory";
import {createCutHistoryBudget,INK_BATCH_MAX} from "./inkVNextCutLimits";

type View=Pick<ConfirmedInkStore,"get"|"getIds"|"subscribeChanges">;
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
export class EraserLimit extends Error{}
export type StreamingEraserMode="partial"|"stroke";
type Sweep=Readonly<{start:InkPoint;end:InkPoint;radius:number}>;
type Work={sweep:Sweep;source:ConfirmedStroke};
type Cut={source:ConfirmedStroke;children:ConfirmedStroke[]};
type Flight={
  cuts:Map<string,Cut>;
  children:Map<string,ConfirmedStroke>;
  operations:InkCutCommand[];
  queued:boolean;
  echoed:boolean;
};
type Gesture={
  last:InkPoint;radius:number;mode:StreamingEraserMode;pending:Work[];flight:Flight|null;
  ending:boolean;invalid:boolean;history:RetiredInkCut[];limited:boolean;
  budget:ReturnType<typeof createCutHistoryBudget>;
};
type Plan={
  gesture:Gesture;startGesture:Gesture;parent:Flight|null;flight:Flight;cursor:number;todo:Work[];
  visited:number;used:Set<string>;historyFull:boolean;waitingForDraw:boolean;
};
type Options={
  confirmed:ConfirmedInkStore;base:View;areaErase?:boolean;
  candidates?:(sweep:Sweep)=>readonly string[];
  canEdit:(stroke:ConfirmedStroke)=>boolean;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  newId?:()=>string;onError?:(error:unknown)=>void;
  schedulePreview?:(fn:()=>void)=>number;cancelPreview?:(id:number)=>void;
  onCompleted?:(steps:readonly RetiredInkCut[])=>void;
};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const POINT_BUDGET=500_000;
// Network packets remain capped at 32 operations. Display-only work may
// cover several packets while the oldest one is awaiting acknowledgement.
// A finite cap retains the existing backpressure for pathological gestures.
const AREA_PREVIEW_OPERATIONS=512;
function point(p:InkPoint):InkPoint{
  if(!Array.isArray(p)||p.length!==2||![p[0],p[1]].every(v=>Number.isFinite(v)&&Math.abs(v)<=10_000_000))
    throw new Error("invalid_erase_point");
  return Object.freeze([p[0],p[1]] as [number,number]);
}
function fragment(s:ConfirmedStroke,key:string,points:InkPoint[],masks:readonly InkMask[],reuse=false):ConfirmedStroke{
  const tail=reuse?s.tail:Object.freeze({previous:null,points:Object.freeze(points.map(point))});
  return Object.freeze({...s,id:key,generation:1,finished:true,count:points.length,...(masks.length?{masks}:{masks:undefined}),
    translation:Object.freeze([0,0] as [number,number]),rotation:0,
    tail});
}
function sameSource(a:ConfirmedStroke|undefined,b:ConfirmedStroke){
  if(a===b)return true;
  if(!a||a.generation!==b.generation||a.author!==b.author||a.kind!==b.kind||
    a.color!==b.color||a.weight!==b.weight||a.count!==b.count||a.finished!==b.finished||
    a.rotation!==b.rotation||a.translation[0]!==b.translation[0]||a.translation[1]!==b.translation[1]||!sameMasks(a.masks,b.masks))return false;
  if(a.tail===b.tail)return true;
  const x=rawInkPoints(a),y=rawInkPoints(b);
  return x.every((p,i)=>p[0]===y[i][0]&&p[1]===y[i][1]);
}
function emptyFlight():Flight{
  return {cuts:new Map(),children:new Map(),operations:[],queued:false,echoed:false};
}

export function createStreamingInkErase(options:Options){
  const {base,confirmed}=options;
  const index=options.candidates?null:createInkSpatialIndex(base);
  const candidatesFor=options.candidates??index!.candidates;
  const uid=options.newId??(()=>crypto.randomUUID());
  const listeners=new Set<Changes>();
  // Key by stroke instance so an undo or an unrelated edit never inherits
  // an old pointer's permission to remove this stroke.
  const retired=new WeakMap<ConfirmedStroke,readonly ConfirmedStroke[]>();
  const geometry=new WeakMap<ConfirmedStroke,{points:InkPoint[];left:number;top:number;right:number;bottom:number}>();
  const queue:Gesture[]=[];
  let input:Gesture|null=null,draft:Plan|null=null,disposed=false,blocked=false;
  let scheduledPreview:number|undefined;
  let cutPreviewCache=new Map<string,readonly ConfirmedStroke[]|undefined>();
  function cancelPreview(){if(scheduledPreview!==undefined){options.cancelPreview?.(scheduledPreview);scheduledPreview=undefined}}
  function requestPreview(){if(scheduledPreview===undefined&&options.schedulePreview)
    scheduledPreview=options.schedulePreview(()=>{scheduledPreview=undefined;pump()})}
  function previewLimit(){return options.areaErase?AREA_PREVIEW_OPERATIONS:INK_BATCH_MAX}
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function publish(keys:ReadonlySet<string>,snapshot=false){
    cutPreviewCache=new Map();
    for(const fn of [...listeners])try{fn(keys,snapshot)}catch(error){report(error)}
  }
  function mark(f:Flight|null|undefined,out:Set<string>){
    if(f){
      f.cuts.forEach((_,id)=>out.add(id));
      f.children.forEach((_,id)=>out.add(id));
    }
  }
  function invalidate(g:Gesture,error:unknown){
    if(g.invalid)return;
    const dirty=new Set<string>();
    mark(g.flight,dirty);mark(draft?.flight,dirty);
    g.invalid=true;draft=null;cancelPreview();
    publish(dirty);
    report(error);
  }
  function compatible(f:Flight){
    const original=[...f.cuts.values()].every(({source})=>f.children.has(source.id)||
      sameSource(confirmed.get(source.id),source)&&base.get(source.id)===confirmed.get(source.id));
    if(original&&!f.echoed&&[...f.children.keys()].every(id=>!base.get(id)))return true;
    if([...f.cuts.keys()].some(id=>base.get(id)))return false;
    for(const [id,prediction] of f.children){
      if(f.cuts.has(id))continue;
      const live=confirmed.get(id);
      if(!live||base.get(id)!==live||live.generation!==1||!live.finished||
         live.author!==prediction.author||live.kind!==prediction.kind||
         live.color!==prediction.color||live.weight!==prediction.weight)return false;
    }
    f.echoed=true;
    return true;
  }
  function visibleFlights(){
    const g=queue[0];
    return g&&!g.invalid?[g.flight,draft?.flight] as const:[] as const;
  }
  function get(id:string){
    const [sent,preview]=visibleFlights();
    if(preview?.cuts.has(id)||sent?.cuts.has(id))return undefined;
    return preview?.children.get(id)??(!sent?.echoed?sent?.children.get(id):undefined)??base.get(id);
  }
  function getIds(){
    const [sent,preview]=visibleFlights();
    if(!sent&&!preview)return base.getIds();
    const ids=new Set(base.getIds());
    if(!sent?.echoed)sent?.children.forEach((_,id)=>ids.add(id));
    preview?.children.forEach((_,id)=>ids.add(id));
    sent?.cuts.forEach((_,id)=>ids.delete(id));preview?.cuts.forEach((_,id)=>ids.delete(id));
    return [...ids];
  }
  function getCutPreview(id:string):readonly ConfirmedStroke[]|undefined{
    const [sent,preview]=visibleFlights();
    const cutFor=(key:string)=>preview?.cuts.get(key)??sent?.cuts.get(key);
    if(!cutFor(id))return;
    if(cutPreviewCache.has(id))return cutPreviewCache.get(id);
    // Each dirty descendant may be queried by the BoardApp layer. Compute
    // the nested preview closure once per published frame, not once per ID.
    const stack=[{id,expanded:false}];
    while(stack.length){
      const step=stack.pop()!;
      if(cutPreviewCache.has(step.id))continue;
      const cut=cutFor(step.id);
      if(!cut){const live=get(step.id);cutPreviewCache.set(step.id,live?[live]:[]);continue}
      if(!step.expanded){stack.push({id:step.id,expanded:true});
        for(let i=cut.children.length-1;i>=0;i--)stack.push({id:cut.children[i].id,expanded:false});
      }else{
        const layers=cut.children.map(child=>cutPreviewCache.get(child.id)??[]);
        cutPreviewCache.set(step.id,layers.length===1?layers[0]:layers.flat());
      }
    }
    return cutPreviewCache.get(id);
  }
  function editTarget(source:ConfirmedStroke,plan:Plan,preview:boolean):ConfirmedStroke|readonly ConfirmedStroke[]|"waiting"|undefined{
    for(const f of [plan.flight,plan.parent]){
      const cut=f?.cuts.get(source.id);
      if(cut&&sameSource(cut.source,source))return cut.children;
    }
    const replacement=retired.get(source);
    if(replacement)return replacement;
    const live=confirmed.get(source.id);
    if(sameSource(live,source)&&base.get(source.id)===live)return live;
    if(plan.flight.children.get(source.id)===source||
       (!plan.parent?.echoed&&plan.parent?.children.get(source.id)===source))return source;
    if(base.get(source.id)===source&&live!==source)return preview?source:"waiting";
  }
  function nextId(plan:Plan){
    const id=uid();
    if(!IDENT.test(id)||plan.used.has(id)||base.get(id)||plan.parent?.children.has(id))
      throw Error("invalid_erase_id");
    plan.used.add(id);
    return id;
  }
  function limit(g:Gesture,code:string){
    if(!g.limited){g.limited=true;report(new EraserLimit(code))}
  }
  function sweepGeometry(stroke:ConfirmedStroke){
    let path=geometry.get(stroke);
    if(path)return path;
    const raw=rawInkPoints(stroke);
    const points=stroke.rotation||stroke.translation[0]||stroke.translation[1]?raw.map(p=>worldInkPoint(stroke,p)):raw;
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const [x,y] of points){
      left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
    path={points,left,top,right,bottom};geometry.set(stroke,path);
    return path;
  }
  function fill(plan:Plan,preview:boolean){
    const {gesture:g,flight:f}=plan;
    while(f.operations.length<(preview?previewLimit():INK_BATCH_MAX)&&!plan.historyFull){
      if(!plan.todo.length){
        if(plan.cursor>=g.pending.length)break;
        plan.todo.push(g.pending[plan.cursor++]);
      }
      const work=plan.todo.pop()!;
      const target=editTarget(work.source,plan,preview);
      if(!target)continue;
      if(target==="waiting"){
        plan.todo.push(work);plan.waitingForDraw=true;break;
      }
      if(!("id" in target)){
        for(let i=target.length-1;i>=0;i--)plan.todo.push({...work,source:target[i]});
        continue;
      }
      if(!options.canEdit(target))continue;
      const {start,end,radius:width}=work.sweep;
      const radius=width+target.weight/2;
      const path=sweepGeometry(target),pad=radius+1e-7;
      if(path.left>Math.max(start[0],end[0])+pad||path.right<Math.min(start[0],end[0])-pad||
         path.top>Math.max(start[1],end[1])+pad||path.bottom<Math.min(start[1],end[1])-pad)continue;
      if(plan.visited&&plan.visited+target.count>POINT_BUDGET){
        plan.todo.push(work);break;
      }
      plan.visited+=target.count;
      const sweep=work.sweep;
      let runs;
      try{
        runs=g.mode==="stroke"?(hitsInkSweep(path.points,start,end,radius)?[]:null):options.areaErase?clipInkArea(path.points,start,end,width,target.weight):clipInkSweep(path.points,start,end,radius);
      }catch(error){
        const code=error&&typeof error==="object"&&"message" in error?error.message:null;
        if(code!=="cut_point_capacity"&&code!=="cut_fragment_capacity")throw error;
        if(!preview)limit(g,code);
        continue;
      }
      if(runs===null)continue;
      const identity=!target.rotation&&!target.translation[0]&&!target.translation[1];
      let masks=identity?(target.masks??[]):transformMasks(target.masks,p=>worldInkPoint(target,p));
      if(options.areaErase&&g.mode==="partial"&&runs.length){
        const mask:InkMask=[start[0],start[1],end[0],end[1],width];
        const next=addInkMask(masks,mask);
        if(next===masks)continue;
        masks=next;
      }
      const trimmed=runs.map(run=>filterInkMasks(masks,run,target.weight));
      if(trimmed.some(list=>!maskPathsFit(list))){if(!preview)limit(g,"ink_mask_capacity");continue}
      // Consecutive edge sweeps on an unchanged centreline can share one
      // transaction identity. Never join separate gestures or a clipping
      // operation. Preserve every vertex, including changes in direction.
      const last=f.operations.at(-1),via=last?.via??[];
      const prior=last&&f.cuts.get(last.stroke_id);
      if(plan.startGesture===g&&options.areaErase&&g.mode==="partial"&&identity&&width<=target.weight/2&&
         last?.area&&last.radius===width&&last.end_x===start[0]&&last.end_y===start[1]&&
         last.children.length===1&&last.children[0]===target.id&&prior&&prior.source.tail===target.tail&&
         via.length+1<MASK_PATH_SEGMENTS&&target.count*(via.length+2)<=POINT_BUDGET){
        const child=fragment(target,target.id,path.points,trimmed[0],true);
        geometry.set(child,path);
        prior.children[0]=child;f.children.set(child.id,child);
        f.operations[f.operations.length-1]=Object.freeze({...last,via:Object.freeze([...via,start]),end_x:end[0],end_y:end[1]});
        continue;
      }
      const children=runs.map((run,i)=>{
        const reuse=identity&&run.length===path.points.length&&run.every((p,j)=>p===path.points[j]);
        const child=fragment(target,nextId(plan),run,trimmed[i],reuse);
        if(reuse)geometry.set(child,path);
        return child;
      });
      const operation=Object.freeze({
        type:g.mode==="stroke"?"cut_whole" as const:"cut_sweep" as const,
        ...(options.areaErase&&g.mode==="partial"?{area:true as const}:{}),
        op_id:nextId(plan),stroke_id:target.id,generation:target.generation,offset:target.count,
        x:sweep.start[0],y:sweep.start[1],end_x:sweep.end[0],end_y:sweep.end[1],radius:sweep.radius,
        children:Object.freeze(children.map(child=>child.id)),
      });
      if(!preview&&options.onCompleted&&!g.budget.add(operation)){
        plan.todo.push(work);plan.historyFull=true;break;
      }
      f.cuts.set(target.id,{source:target,children});
      for(const child of children)f.children.set(child.id,child);
      f.operations.push(operation);
    }
  }
  function newPlan(gesture:Gesture,parent:Flight|null):Plan{
    return {gesture,startGesture:gesture,parent,flight:emptyFlight(),cursor:0,todo:[],visited:0,used:new Set(),historyFull:false,waitingForDraw:false};
  }
  function fillPreview(plan:Plan){
    if(options.areaErase)plan.visited=0;
    while(true){
      plan.waitingForDraw=false;
      fill(plan,true);
      if(plan.todo.length||plan.cursor<plan.gesture.pending.length){
        // A very long stroke may consume a frame's geometry budget. Continue
        // locally on the next frame, without waiting on the socket.
        if(options.areaErase&&!plan.waitingForDraw&&plan.flight.operations.length<previewLimit())
          requestPreview();
        return;
      }
      // Completed input gestures can queue behind a slow network receipt.
      // Keep later gestures visible too, using the same speculative lineage.
      if(!options.areaErase||!plan.gesture.ending||plan.flight.operations.length>=previewLimit())return;
      const next=queue[queue.indexOf(plan.gesture)+1];if(!next)return;
      plan.gesture=next;plan.cursor=0;
    }
  }
  function record(g:Gesture){
    if(!g.history.length)return;
    const steps=Object.freeze(g.history.splice(0));
    g.budget=createCutHistoryBudget();
    try{options.onCompleted?.(steps)}catch(error){report(error)}
  }
  function submit(g:Gesture,f:Flight,dirty:Set<string>){
    g.flight=f;
    // Installing the next durable packet must not reveal geometry that was
    // already masked by the local preview. Rebuild the remaining prediction
    // before notifying the view, even when the pointer has been released.
    if(options.areaErase){
      const next=g.pending.length?g:g.ending?queue[1]:undefined;
      if(next){draft=newPlan(next,f);fillPreview(draft);mark(draft.flight,dirty)}
    }
    mark(f,dirty);publish(dirty);
    void options.enqueue(Object.freeze(f.operations)).then(()=>{f.queued=true},error=>{
      blocked=true;invalidate(g,error);
    });
  }
  function coalesceAreaWork(g:Gesture){
    if(!options.areaErase||g.mode!=="partial"||g.pending.length<2)return;
    const compact:Work[]=[];
    for(const work of g.pending){
      const last=compact.at(-1),a=last?.sweep,b=work.sweep;
      if(last&&a&&last.source===work.source&&a.radius===b.radius&&
         a.end[0]===b.start[0]&&a.end[1]===b.start[1]){
        const dx=a.end[0]-a.start[0],dy=a.end[1]-a.start[1];
        const ex=b.end[0]-b.start[0],ey=b.end[1]-b.start[1];
        // Joining consecutive collinear capsules with equal radius is exact;
        // never approximate the path or merge a changed stroke identity.
        if(dx*ey===dy*ex&&dx*ex+dy*ey>=0){
          compact[compact.length-1]={source:work.source,sweep:Object.freeze({start:a.start,end:b.end,radius:a.radius})};
          continue;
        }
      }
      compact.push(work);
    }
    g.pending=compact;
  }
  function pump(dirty=new Set<string>()){
    let g=queue[0];
    if(!g||disposed||blocked||g.invalid){if(dirty.size)publish(dirty);return}
    try{
      while(g){
        if(g.flight){
          const next=g.pending.length?g:g.ending?queue[1]:undefined;
          if(next){
            if(draft?.startGesture!==next||draft.parent!==g.flight){
              mark(draft?.flight,dirty);
              draft=newPlan(next,g.flight);
            }
            const previous=draft.flight.operations.at(-1);
            fillPreview(draft);
            if(draft.flight.operations.at(-1)!==previous){
              mark(g.flight,dirty);mark(draft.flight,dirty);
            }
          }
          break;
        }
        mark(draft?.flight,dirty);draft=null;
        if(g.pending.length){
          coalesceAreaWork(g);
          const plan=newPlan(g,null);
          fill(plan,false);
          g.pending.splice(0,plan.cursor,...plan.todo.reverse());
          if(plan.flight.operations.length){submit(g,plan.flight,dirty);return}
          if(plan.historyFull){record(g);continue}
          if(plan.waitingForDraw){
            draft=newPlan(g,null);
            fillPreview(draft);mark(draft.flight,dirty);
            break;
          }
        }else if(g.ending){
          record(g);queue.shift();g=queue[0];continue;
        }else break;
      }
      if(dirty.size)publish(dirty);
    }catch(error){invalidate(g,error)}
  }
  const unsubscribe=base.subscribeChanges((changed,snapshot)=>{
    const g=queue[0],f=g?.flight;
    if(!g||g.invalid){publish(changed,snapshot);return}
    const touches=(candidate:Flight|undefined|null)=>candidate&&
      (snapshot||[...changed].some(id=>candidate.cuts.has(id)||candidate.children.has(id)));
    if(touches(f)&&!compatible(f!)){
      invalidate(g,new Error("stream_erase_conflict"));publish(changed,snapshot);return;
    }
    if(touches(f)||touches(draft?.flight)){
      const dirty=new Set(changed);
      mark(f,dirty);mark(draft?.flight,dirty);draft=null;
      if(snapshot)publish(dirty,true);
      pump(dirty);
    }else{
      publish(changed,snapshot);
      if(!f&&g.pending.length)pump();
    }
  });
  function sample(g:Gesture,start:InkPoint,end:InkPoint){
    const sweep=Object.freeze({start,end,radius:g.radius});
    for(const id of new Set(candidatesFor(sweep))){
      const source=base.get(id);
      if(source?.finished&&options.canEdit(source))g.pending.push({sweep,source});
    }
  }
  function canBegin(){return !input&&!disposed&&!blocked&&!queue[0]?.invalid&&confirmed.hasSnapshot()}
  function begin(at:InkPoint,radius:number,mode:StreamingEraserMode="partial"){
    if(!canBegin()||!Number.isFinite(radius)||radius<=0||radius>10000||(mode!=="partial"&&mode!=="stroke"))
      throw Error("stream_erase_unavailable");
    const p=point(at);
    const g:Gesture={last:p,radius,mode,pending:[],flight:null,ending:false,invalid:false,history:[],limited:false,
      budget:createCutHistoryBudget()};
    input=g;queue.push(g);
    sample(g,p,p);pump();
  }
  function updateMany(points:readonly InkPoint[]){
    const g=input;
    if(!g||queue[0]?.invalid||disposed||blocked)throw Error("stream_erase_not_active");
    for(const at of points){
      const p=point(at),last=g.last;
      if(p[0]===last[0]&&p[1]===last[1])continue;
      g.last=p;sample(g,last,p);
    }
    pump();
  }
  const update=(at:InkPoint)=>updateMany([at]);
  function finish(){
    const g=input;
    if(!g||queue[0]?.invalid||disposed||blocked)throw Error("stream_erase_not_active");
    g.ending=true;input=null;pump();
  }
  function resumePath(id:string,sweeps:readonly Sweep[]){
    const source=confirmed.get(id);
    if(!canBegin()||queue.length||!source?.finished||source.generation!==1||
        base.get(id)!==source||!options.canEdit(source)||!options.areaErase||!sweeps.length)
      throw Error("Фрагмент изменён или исходный пакет ещё не подтверждён.");
    const pending=sweeps.map(({start,end,radius})=>{
      if(!Number.isFinite(radius)||radius<=0||radius>10000)throw Error("Некорректный радиус.");
      return {source,sweep:Object.freeze({start:point(start),end:point(end),radius})};
    });
    queue.push({last:pending.at(-1)!.sweep.end,radius:pending[0].sweep.radius,mode:"partial",pending,
      flight:null,ending:true,invalid:false,history:[],limited:false,budget:createCutHistoryBudget()});
    pump();
  }
  function removeSelection(ids:readonly string[]){
    if(!canBegin()||queue.length||!ids.length||ids.length>INK_BATCH_MAX)
      throw Error("Выберите от 1 до 32 штрихов для удаления.");
    const f=emptyFlight();
    const g:Gesture={last:[0,0],radius:1,mode:"stroke",pending:[],flight:null,
      ending:true,invalid:false,history:[],limited:false,budget:createCutHistoryBudget()};
    const plan=newPlan(g,null);
    for(const id of ids){
      const source=confirmed.get(id);
      if(!source?.finished||f.cuts.has(id)||base.get(id)!==source||!options.canEdit(source))
        throw Error("Штрих изменился или защищён от удаления.");
      const at=point(worldInkPoint(source,source.tail.points.at(-1)!));
      f.cuts.set(id,{source,children:[]});
      f.operations.push(Object.freeze({type:"cut_whole",op_id:nextId(plan),stroke_id:id,generation:source.generation,
        offset:source.count,x:at[0],y:at[1],end_x:at[0],end_y:at[1],radius:1,children:Object.freeze([])}));
    }
    queue.push(g);submit(g,f,new Set());
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=queue[0],f=g?.flight;
    if(!f||!matchesQueuedInkIntent(batch,f.operations))return;
    if(g.invalid||!compatible(f)||!f.echoed){invalidate(g,Error("stream_erase_conflict"));return}
    for(const operation of f.operations){
      const {source,children:predicted}=f.cuts.get(operation.stroke_id)!;
      const children=Object.freeze(predicted.map(child=>f.cuts.has(child.id)?child:confirmed.get(child.id)!));
      retired.set(source,children);
      for(let i=0;i<children.length;i++){
        if(children[i]!==predicted[i])retired.set(predicted[i],[children[i]]);
      }
      if(options.onCompleted)g.history.push(Object.freeze({operation,source,children}));
    }
    const dirty=new Set<string>();
    mark(f,dirty);mark(draft?.flight,dirty);draft=null;g.flight=null;
    pump(dirty);
  }
  function onBlocked(reason:string){blocked=true;if(queue.length)invalidate(queue[0],Error(reason))}
  return {get,getIds,getCutPreview,
    subscribeChanges:(fn:Changes)=>{listeners.add(fn);return()=>listeners.delete(fn)},
    canBegin,begin,update,updateMany,finish,resumePath,removeSelection,appliedBatch,onBlocked,
    cancel(){
      const g=queue[0];
      if(!g||g.flight)return false;
      input=null;queue.shift();record(g);pump();return true;
    },
    isBusy:()=>!!queue.length,isInvalid:()=>!!queue[0]?.invalid,isBlocked:()=>blocked,
    hasLockedTarget:(locked:(id:string)=>boolean)=>{
      const ids=new Set<string>();mark(queue[0]?.flight,ids);return [...ids].some(locked);
    },
    recovery:()=>{
      const g=queue[0],f=g?.flight;
      return g?{mode:g.mode,pending:[...new Set(g.pending.map(work=>work.sweep))],
        following:queue.slice(1).map(next=>({mode:next.mode,pending:[...new Set(next.pending.map(work=>work.sweep))]})),
        flight:f?.operations??null,queued:f?.queued??false,invalid:g.invalid,limited:g.limited}:null;
    },
    dispose(){disposed=true;cancelPreview();unsubscribe();index?.dispose();listeners.clear();queue.length=0;input=null;draft=null},
  };
}

