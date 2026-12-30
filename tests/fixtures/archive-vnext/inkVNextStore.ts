/**
 * Experimental confirmed ink projection for lektrus-ink-v1.
 * Not connected to BoardApp. No speculative overlay, TTL or full-map clone
 * on append. A renderer may subscribe to one stroke and to membership only.
 */
import {emptyLayout,readLayout,type BoardLayout} from "./inkVNextLayout";
import {MAX_INK_MASKS,MASK_PATH_SEGMENTS,maskPathsFit,sameMasks,type InkMask} from "../../../src/inkAreaMask";
import {pilotStickerPointCount} from "./inkPilotSourcePartition";
import {validInkEffectBatchTypes,INK_BATCH_MAX,INK_CUT_HISTORY_MAX} from "./inkVNextCutLimits";
export const INK_PROTOCOL="lektrus-ink-v1";
const MAX_POINTS=500_000, MAX_STROKES=10_000, MAX_CHUNK=200, MAX_COORD=10_000_000;
export type InkPoint=readonly [number,number];
export type InkChunk=Readonly<{previous:InkChunk|null;points:readonly InkPoint[]}>;
export type ConfirmedStroke=Readonly<{
  id:string;generation:number;author:string|null;kind:"pen"|"marker";color:string;weight:number;
  count:number;finished:boolean;translation:InkPoint;rotation:number;tail:InkChunk;masks?:readonly InkMask[];
}>;
type Json=Record<string,unknown>;
type Listener=()=>void;
export class InkProtocolError extends Error {}
function requireInk(ok:unknown,reason:string):asserts ok {if(!ok)throw new InkProtocolError(reason)}
function object(value:unknown):Json {
  requireInk(value!==null&&typeof value==="object"&&!Array.isArray(value),"invalid_object");
  return value as Json;
}
function id(value:unknown):string {
  requireInk(typeof value==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(value),"invalid_id");
  return value;
}
function integer(value:unknown,min:number,max:number):number {
  requireInk(typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max,"invalid_integer");
  return value;
}
function number(value:unknown,min:number,max:number):number {
  requireInk(typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max,"invalid_number");
  return value;
}
function pair(value:unknown,max=MAX_COORD):InkPoint {
  requireInk(Array.isArray(value)&&value.length===2,"invalid_point");
  return Object.freeze([number(value[0],-max,max),number(value[1],-max,max)] as [number,number]);
}
function points(value:unknown,max=MAX_CHUNK):readonly InkPoint[] {
  requireInk(Array.isArray(value)&&value.length>=1&&value.length<=max,"invalid_points");
  return Object.freeze(value.map(p=>pair(p)));
}
function chunk(previous:InkChunk|null,p:readonly InkPoint[]):InkChunk {
  return Object.freeze({previous,points:p});
}
function style(raw:Json){
  requireInk(raw.kind==="pen"||raw.kind==="marker","invalid_kind");
  requireInk(typeof raw.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(raw.color),"invalid_color");
  const weight=number(raw.weight,0,100);
  requireInk(weight>0,"invalid_weight");
  let masks:readonly InkMask[]|undefined;
  if(raw.masks!==undefined){
    requireInk(Array.isArray(raw.masks)&&raw.masks.length<=MAX_INK_MASKS*MASK_PATH_SEGMENTS,"invalid_ink_mask");
    masks=Object.freeze(raw.masks.map(entry=>{
      requireInk(Array.isArray(entry)&&entry.length===5,"invalid_ink_mask");
      const a=pair(entry.slice(0,2),3*MAX_COORD),b=pair(entry.slice(2,4),3*MAX_COORD),r=number(entry[4],0,10000);
      requireInk(r>0,"invalid_ink_mask");return Object.freeze([a[0],a[1],b[0],b[1],r] as InkMask);
    }));
    requireInk(maskPathsFit(masks),"invalid_ink_mask");
  }
  return {kind:raw.kind,color:raw.color,weight,...(masks?.length?{masks}:{})} as const;
}
// The reference format can only be used for unrotated, confirmed source
// samples. Validate the entire page before installing any resulting child.
function fragmentPoints(child:Json,source:ConfirmedStroke,raw:()=>InkPoint[],fence:{at:number;total:number}):readonly InkPoint[]{
  if(child.pointRuns===undefined)return points(child.points,400);
  requireInk(child.points===undefined&&source.rotation===0&&Array.isArray(child.pointRuns)&&
    child.pointRuns.length>0&&child.pointRuns.length<=MAX_POINTS,"invalid_fragment_runs");
  const input=raw(),out:InkPoint[]=[];
  for(const entry of child.pointRuns){
    if(Array.isArray(entry)){requireInk(out.length<MAX_POINTS&&fence.total<MAX_POINTS,"ink_capacity");
      out.push(pair(entry));fence.total++;continue}
    const span=object(entry);
    requireInk(Object.keys(span).length===2,"invalid_fragment_span");
    const start=integer(span.start,fence.at,input.length-1),end=integer(span.end,start+1,input.length);
    requireInk(fence.total+end-start<=MAX_POINTS,"ink_capacity");
    for(let i=start;i<end;i++){
      const p=input[i],x=p[0]+source.translation[0],y=p[1]+source.translation[1];
      out.push(pair([x,y]));
    }
    fence.at=end;fence.total+=end-start;
  }
  requireInk(out.length>0,"invalid_fragment_runs");
  return Object.freeze(out);
}
function stroke(raw:Json,key:string,p:readonly InkPoint[],finished:boolean):ConfirmedStroke {
  return Object.freeze({id:key,generation:integer(raw.generation,1,Number.MAX_SAFE_INTEGER),
    author:raw.author===null&&finished?null:id(raw.author),...style(raw),count:p.length,finished,
    translation:pair([0,0]),rotation:0,tail:chunk(null,p)});
}
export function rawInkPoints(s:ConfirmedStroke):InkPoint[]{
  const chunks:InkChunk[]=[];
  for(let tail:InkChunk|null=s.tail;tail;tail=tail.previous)chunks.push(tail);
  const out:InkPoint[]=[];
  for(let i=chunks.length-1;i>=0;i--)for(const p of chunks[i].points)out.push(p);
  return out;
}
const quarterTurns=[[1,0],[0,1],[-1,0],[0,-1]] as const;
// Successive points of the same stroke share an angle. Keep one pair,
// without retaining strokes or building an unbounded angle cache.
let lastAngle=NaN,lastTrig:readonly [number,number]=quarterTurns[0];
function trig(angle:number):readonly [number,number]{
  if(angle%90000===0)return quarterTurns[((angle/90000)%4+4)%4];
  if(angle===lastAngle)return lastTrig;
  const rad=angle*Math.PI/180000;
  lastAngle=angle;
  lastTrig=[Math.cos(rad),Math.sin(rad)];
  return lastTrig;
}
export function worldInkPoint(s:ConfirmedStroke,p:InkPoint):InkPoint{
  if(s.rotation===0)return [p[0]+s.translation[0],p[1]+s.translation[1]];
  const [c,n]=trig(s.rotation);
  return [c*p[0]-n*p[1]+s.translation[0],n*p[0]+c*p[1]+s.translation[1]];
}
export type ConfirmedObjectPose=Readonly<{body?:Readonly<Json>;id:string;generation:number;x:number;y:number}>;
const nestedCounts=new WeakMap<object,number>();
function objectPose(raw:Json,sequence:number,native:boolean):ConfirmedObjectPose{
  const body=raw.body===undefined?undefined:object(raw.body);
  if(body){
    requireInk(native&&["text","shape","image","pdf","formula","sticky","table","frame","connector","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia"].includes(String(body.kind))&&(body.createdBy===undefined||typeof body.createdBy==="string")&&
      typeof body.text==="string"&&(body.locked===undefined||typeof body.locked==="boolean")&&typeof body.width==="number"&&typeof body.height==="number"&&body.width>0&&body.height>0&&
      (!["image","pdf"].includes(String(body.kind))||typeof body.assetId==="string")&&
      (body.kind!=="pdf"||body.mime==="application/pdf"&&(body.pdfPage===undefined||body.pdfPage===null||
        typeof body.pdfPage==="number"&&Number.isInteger(body.pdfPage)&&body.pdfPage>=1&&body.pdfPage<=256)),"invalid_native_body");
    if(body.kind==="instrument"){
      requireInk(["ruler","triangle","protractor"].includes(String(body.instrumentType))&&
        typeof body.instrumentScale==="number"&&body.instrumentScale>=.1&&body.instrumentScale<=5,"invalid_native_instrument");
    }
    if(body.kind==="linkmedia"){
      requireInk(typeof body.mediaUrl==="string"&&/^https?:\/\/[^\s]+$/i.test(body.mediaUrl)&&body.mediaUrl.length<=5000&&
        (body.mediaTitle===undefined||typeof body.mediaTitle==="string"&&body.mediaTitle.length<=500),"invalid_native_media");
    }
    if(body.kind==="comment"){
      requireInk((body.resolved===undefined||typeof body.resolved==="boolean")&&
        (body.commentTargetId===undefined||typeof body.commentTargetId==="string"),"invalid_native_comment");
    }
    if(body.kind==="connector"){
      requireInk(typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color)&&
        typeof body.weight==="number"&&body.weight>0&&body.weight<=32&&
        ["line","arrow","double"].includes(String(body.connectorStyle))&&["straight","elbow"].includes(String(body.connectorRouting))&&
        ["triangle","open","stealth","diamond","oval"].includes(String(body.arrowHeadStyle))&&
        typeof body.arrowHeadSize==="number"&&body.arrowHeadSize>=4&&body.arrowHeadSize<=24,"invalid_native_connector");
      for(const field of ["connectorStartBinding","connectorEndBinding"]){
        if(body[field]===undefined)continue;
        const b=object(body[field]);
        requireInk(Object.keys(b).length===3&&typeof b.itemId==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(b.itemId)&&
          b.itemId!==raw.id&&typeof b.nx==="number"&&b.nx>=0&&b.nx<=1&&typeof b.ny==="number"&&b.ny>=0&&b.ny<=1,"invalid_native_connector_binding");
        Object.freeze(b);
      }
      for(const field of ["connectorStart","connectorEnd"]){
        const p=object(body[field]);
        requireInk(Object.keys(p).length===2&&typeof p.x==="number"&&typeof p.y==="number"&&
          p.x>=0&&p.x<=Number(body.width)&&p.y>=0&&p.y<=Number(body.height),"invalid_native_connector_endpoint");
        Object.freeze(p);
      }
    }
    if(body.kind==="graph"||body.kind==="fraction"){
      const safeInt=(v:unknown,min:number,max:number)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
      requireInk(typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color),"invalid_native_math");
      if(body.kind==="fraction"){
        requireInk(["circle","bar"].includes(String(body.fractionMode))&&safeInt(body.fractionDenominator,1,Number.MAX_SAFE_INTEGER)&&safeInt(body.fractionNumerator,0,Number(body.fractionDenominator)),"invalid_native_math");
      }else if(["physics-forces","physics-optics","physics-circuit-free","chem-atom","chem-periodic"].includes(String(body.graphFigureId))){
        const figure=String(body.graphFigureId);
        if(figure==="chem-periodic"){
          const highlights=body.sciencePeriodicHighlights??[];
          requireInk(Array.isArray(highlights)&&highlights.length<=24&&highlights.every(v=>safeInt(v,1,118))&&
            ["school","long"].includes(String(body.sciencePeriodicLayout??"school"))&&
            (body.sciencePeriodicShowNames===undefined||typeof body.sciencePeriodicShowNames==="boolean"),"invalid_native_science");
        }else if(figure==="chem-atom"){
          const atom=object(body.scienceAtomModel);
          requireInk(safeInt(atom.atomicNumber,1,118)&&["shell","orbit","orbital","nucleus","lewis"].includes(String(atom.mode))&&
            typeof atom.labelX==="number"&&Number.isFinite(atom.labelX)&&typeof atom.labelY==="number"&&Number.isFinite(atom.labelY)&&
            typeof atom.showElectronConfiguration==="boolean","invalid_native_science");
        }else{
          const doc=object(figure==="physics-forces"?body.scienceMechanics:figure==="physics-optics"?body.scienceOptics:body.scienceCircuit);
          const limits=figure==="physics-forces"?[["bodies",60],["supports",60],["forces",180]] as const:
            figure==="physics-optics"?[["elements",80],["rays",160]] as const:[["components",120],["junctions",240],["wires",400]] as const;
          requireInk(doc.version===1&&limits.every(([k,max])=>{const values=doc[k];return Array.isArray(values)&&values.length<=max&&values.every(v=>v!==null&&typeof v==="object"&&!Array.isArray(v))}),"invalid_native_science");
        }
      }else if(typeof body.graphFigureId==="string"&&body.graphFigureId.startsWith("subject-board-")){
        requireInk(body.graphPurpose==="geometry"&&Array.isArray(body.subjectBoardEntries)&&
          body.subjectBoardEntries.length<=48&&body.subjectBoardEntries.every(value=>{
            const entry=object(value);
            return typeof entry.id==="string"&&["equation","task"].includes(String(entry.kind))&&
              typeof entry.prompt==="string"&&typeof entry.answer==="string"&&typeof entry.solution==="string"&&
              typeof entry.revealed==="boolean";
          }),"invalid_worksheet");
      }else if(body.schoolDiagram!==undefined){
        const diagram=object(body.schoolDiagram);
        requireInk(body.graphPurpose==="geometry"&&typeof diagram.title==="string"&&typeof diagram.kind==="string",
          "invalid_school_diagram");
      }else if(["chem-organic-free","chem-formula-free","chem-experiment-free"].includes(String(body.graphFigureId))){
        requireInk(body.graphPurpose==="geometry"&&body.graphAxisMode==="none","invalid_chemistry");
        if(body.graphFigureId==="chem-experiment-free"){
          const lab=object(body.scienceLabBench);
          requireInk(Array.isArray(lab.vessels)&&lab.vessels.length<=6,"invalid_lab");
        }
      }else if(body.graphFigureId==="lektrus-chart"){
        const entries=body.chartEntries;
        requireInk(["bar","line","pie"].includes(String(body.chartStyle))&&Array.isArray(entries)&&entries.length>=1&&entries.length<=12&&entries.every(v=>{
          const e=object(v);return typeof e.label==="string"&&e.label.length<=160&&typeof e.value==="number"&&Number.isFinite(e.value)&&Math.abs(e.value)<=1e9;
        }),"invalid_native_math");
      }else{
        requireInk(["free","blank","linear","quadratic","hyperbola","sine","cosine","number-line","triangle","quadrilateral","angle","circle","unit-circle","cube","prism","pyramid","cone","cylinder","triangle-right","triangle-equilateral","triangle-isosceles","square","rectangle","parallelogram","rhombus","kite","trapezoid","trapezoid-isosceles","trapezoid-right","pentagon","hexagon","octagon","segment","ray","line","parallel","perpendicular","rectangular-prism","triangular-pyramid","sphere","physics-motion","physics-speed","physics-accelerated-speed","physics-acceleration","physics-braking","physics-rest",""].includes(String(body.graphFigureId??""))&&
          ["function","coordinates","geometry","unit-circle","number-line"].includes(String(body.graphPurpose)),"invalid_native_math");
        const pts=body.graphPoints??[];
        requireInk(Array.isArray(pts)&&pts.length<=80&&pts.every(v=>{
          const p=object(v);return typeof p.x==="number"&&Number.isFinite(p.x)&&Math.abs(p.x)<=1e6&&typeof p.y==="number"&&Number.isFinite(p.y)&&Math.abs(p.y)<=1e6;
        }),"invalid_native_math");
        if(["physics-motion","physics-speed","physics-accelerated-speed","physics-acceleration","physics-braking","physics-rest"].includes(String(body.graphFigureId))){
          const motionPoints=pts.map(v=>object(v));
          requireInk(body.graphPurpose==="coordinates"&&body.graphAxisMode==="both"&&body.graphXMin===0&&
            typeof body.graphXMax==="number"&&body.graphXMax>=1&&body.graphXMax<=10000&&
            body.graphShowCurve!==true&&!body.graphExpression&&
            motionPoints.every(p=>Number(p.x)>=0&&Number(p.x)<=10000)&&
            new Set(motionPoints.map(p=>p.x)).size===motionPoints.length&&
            new Set(motionPoints.filter(p=>p.id).map(p=>p.id)).size===motionPoints.filter(p=>p.id).length,
            "invalid_native_math");
        }
      }
      const freezeMath=(v:unknown):void=>{if(v&&typeof v==="object"){for(const child of Object.values(v))freezeMath(child);Object.freeze(v)}};
      freezeMath(body);
    }
    if(body.kind==="quiz"){
      const options=body.quizOptions;
      requireInk(Array.isArray(options)&&options.length>=2&&options.length<=8&&
        options.every(v=>typeof v==="string"&&v.length<=4000)&&
        typeof body.quizCorrect==="number"&&Number.isInteger(body.quizCorrect)&&body.quizCorrect>=0&&body.quizCorrect<options.length&&
        (body.quizSelected===undefined||typeof body.quizSelected==="number"&&Number.isInteger(body.quizSelected)&&body.quizSelected>=0&&body.quizSelected<options.length)&&
        (body.quizRevealed===undefined||typeof body.quizRevealed==="boolean")&&
        (body.quizExplanation===undefined||typeof body.quizExplanation==="string"&&body.quizExplanation.length<=10000)&&
        typeof body.text==="string"&&body.text.length<=4000&&
        typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color)&&
        (body.fontSize===undefined||typeof body.fontSize==="number"&&body.fontSize>=10&&body.fontSize<=32),"invalid_native_quiz");
      Object.freeze(options);
    }
    if(body.kind==="flashcard"){
      requireInk(typeof body.flashcardBack==="string"&&body.flashcardBack.length<=10000&&
        typeof body.text==="string"&&body.text.length<=10000&&
        (body.flashcardFlipped===undefined||typeof body.flashcardFlipped==="boolean")&&
        (body.flashcardMastery===undefined||body.flashcardMastery==="again"||body.flashcardMastery==="known")&&
        typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color)&&
        (body.fontSize===undefined||typeof body.fontSize==="number"&&body.fontSize>=10&&body.fontSize<=48),"invalid_native_flashcard");
    }
    if(body.kind==="checklist"){
      const entries=body.checklistItems,done=body.checklistDone;
      requireInk(Array.isArray(entries)&&entries.length>=1&&entries.length<=40&&
        entries.every(value=>typeof value==="string"&&value.length<=4000)&&
        Array.isArray(done)&&done.length===entries.length&&done.every(value=>typeof value==="boolean")&&
        typeof body.text==="string"&&body.text.length<=400&&
        typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color)&&
        (body.fontSize===undefined||typeof body.fontSize==="number"&&body.fontSize>=10&&body.fontSize<=32),"invalid_native_checklist");
      Object.freeze(entries);Object.freeze(done);
    }
    if(body.kind==="cover"){
      requireInk(typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color)&&
        (body.coverOpen===undefined||typeof body.coverOpen==="boolean")&&
        (body.coverOpacity===undefined||typeof body.coverOpacity==="number"&&Number.isFinite(body.coverOpacity)&&body.coverOpacity>=0&&body.coverOpacity<=1)&&
        (body.fontSize===undefined||typeof body.fontSize==="number"&&body.fontSize>=10&&body.fontSize<=48),"invalid_native_cover");
    }
    if(body.kind==="frame"){
      requireInk(typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color)&&
        typeof body.text==="string"&&body.text.length<=240&&
        (body.presentationOrder===undefined||typeof body.presentationOrder==="number"&&Number.isSafeInteger(body.presentationOrder)&&body.presentationOrder>=0)&&
        (body.notes===undefined||typeof body.notes==="string"&&body.notes.length<=40000),"invalid_native_frame");
    }
    if(body.kind==="table"){
      const rows=body.tableRows,cols=body.tableCols,cells=body.tableCells;
      requireInk((body.name===undefined||typeof body.name==="string"&&body.name.length<=1000)&&
        (body.color===undefined||typeof body.color==="string"&&/^#[a-fA-F0-9]{6}$/.test(body.color))&&
        typeof rows==="number"&&Number.isInteger(rows)&&rows>=1&&rows<=20&&
        typeof cols==="number"&&Number.isInteger(cols)&&cols>=1&&cols<=12&&Array.isArray(cells)&&
        cells.length===rows*cols&&cells.every(cell=>typeof cell==="string"&&cell.length<=4000)&&
        ["tableHeader","tableStripe","tableCompact"].every(key=>body[key]===undefined||typeof body[key]==="boolean")&&
        (body.tableAlign===undefined||["left","center","right"].includes(String(body.tableAlign)))&&
        (body.fontSize===undefined||typeof body.fontSize==="number"&&Number.isFinite(body.fontSize)&&body.fontSize>=9&&body.fontSize<=32),"invalid_native_table");
      Object.freeze(cells);
    }
    if(body.stickerInk!==undefined){
      requireInk(body.kind==="sticky"&&Array.isArray(body.stickerInk),"invalid_sticker_ink");
      const count=pilotStickerPointCount({...body,id:id(raw.id),kind:"sticky",x:raw.x,y:raw.y});
      for(const ink of body.stickerInk){
        for(const point of ink.points)Object.freeze(point);
        Object.freeze(ink.points);Object.freeze(ink);
      }
      Object.freeze(body.stickerInk);
      nestedCounts.set(body,count);
    }
    if(body.imageCrop)Object.freeze(body.imageCrop);
    Object.freeze(body);
  }
  return Object.freeze({...(body?{body}:{}),id:id(raw.id),generation:integer(raw.generation,1,sequence),
    x:number(raw.x,-MAX_COORD,MAX_COORD),y:number(raw.y,-MAX_COORD,MAX_COORD)});
}
type StagedSnapshot={maskParts?:{key:string;capsules:unknown[]};layout:BoardLayout;sequence:number;expected:number;total:number;items:Map<string,ConfirmedStroke>;counts:Map<string,number>;
  expectedObjects:number;nested:number;poses:Map<string,ConfirmedObjectPose>};
export type InkApplyResult=Readonly<{sequence:number;ownOperations:readonly string[];snapshotInstalled:boolean}>;
/** Preserve a reference only for an identical snapshot at the exact same
 * journal sequence. At a later sequence an intervening operation may have
 * restored the exact same coordinates, but it is still a different revision. */
function equalSnapshotStroke(a:ConfirmedStroke,b:ConfirmedStroke):boolean{
  if(a.id!==b.id||a.generation!==b.generation||a.author!==b.author||a.kind!==b.kind||
    a.color!==b.color||a.weight!==b.weight||a.count!==b.count||a.finished!==b.finished||
    a.rotation!==b.rotation||a.translation[0]!==b.translation[0]||a.translation[1]!==b.translation[1]||!sameMasks(a.masks,b.masks))return false;
  if(a.tail===b.tail)return true;
  const x=rawInkPoints(a),y=rawInkPoints(b);
  return x.length===y.length&&x.every((p,i)=>p[0]===y[i][0]&&p[1]===y[i][1]);
}
export function createConfirmedInkStore(onListenerError:(error:unknown)=>void=()=>{},objectMotion=false,native=false){
  let poses=new Map<string,ConfirmedObjectPose>();
  let poseIds:readonly string[]=Object.freeze([]);
  const poseChanges=new Set<(keys:ReadonlySet<string>,snapshot:boolean)=>void>();
  function publishPoses(keys:Set<string>,snapshot:boolean){
    if(!keys.size&&!snapshot)return;
    for(const cb of [...poseChanges])try{cb(keys,snapshot)}catch(error){try{onListenerError(error)}catch{/* observer only */}}
  }
  let items=new Map<string,ConfirmedStroke>();
  let seq=0, total=0, nested=0, initialized=false;
  let layout=emptyLayout;
  let stage:StagedSnapshot|null=null;
  let ids:readonly string[]=Object.freeze([]);
  const membership=new Set<Listener>();
  const changes=new Set<(keys:ReadonlySet<string>,snapshot:boolean)=>void>();
  const byId=new Map<string,Set<Listener>>();
  function notify(listeners:Set<Listener>|undefined){
    if(!listeners)return;
    for(const cb of [...listeners])try{cb()}catch(error){try{onListenerError(error)}catch{/* observer cannot roll back commit */}}
  }
  function publish(changed:Set<string>,membersChanged:boolean,snapshot=false){
    if(membersChanged)ids=Object.freeze([...items.keys()]);
    // All state is committed before the first callback, including group moves.
    for(const key of changed)notify(byId.get(key));
    if(membersChanged)notify(membership);
    for(const cb of [...changes])try{cb(changed,snapshot)}catch(error){try{onListenerError(error)}catch{/* observer only */}}
  }
  function subscribe(key:string,listener:Listener){
    let set=byId.get(key);
    if(!set){set=new Set();byId.set(key,set)}
    set.add(listener);
    return ()=>{set.delete(listener);if(!set.size&&byId.get(key)===set)byId.delete(key)};
  }
  function apply(frameValue:unknown):InkApplyResult{
    const frame=object(frameValue);
    const result=(ownOperations:readonly string[]=[],snapshotInstalled=false)=>({sequence:seq,ownOperations,snapshotInstalled});
    if(frame.type==="snapshot_begin"){
      requireInk(stage===null,"snapshot_already_open");
      const sequence=integer(frame.sequence,0,Number.MAX_SAFE_INTEGER);
      requireInk(!initialized||sequence>=seq,"snapshot_regressed");
      requireInk(objectMotion?frame.object_count!==undefined:frame.object_count===undefined,"object_motion_capability_mismatch");
      const expected=integer(frame.stroke_count,0,MAX_STROKES);
      const expectedObjects=objectMotion?integer(frame.object_count,0,MAX_STROKES):0;
      requireInk(expected+expectedObjects<=MAX_STROKES,"snapshot_capacity");
      requireInk(frame.layout===undefined||objectMotion&&native,"unexpected_layout");
      stage={layout:frame.layout===undefined?emptyLayout:readLayout(frame.layout,sequence),sequence,expected,total:0,nested:0,items:new Map(),counts:new Map(),expectedObjects,poses:new Map()};
      return result();
    }
    if(frame.type==="snapshot_part"){
      const current=stage;
      requireInk(current!==null&&frame.sequence===current.sequence&&Array.isArray(frame.records)&&frame.records.length>=1&&frame.records.length<=1024,"invalid_snapshot_part");
      // A damaged snapshot is never visible. Any error discards staging.
      try{
        for(const value of frame.records){
          const part=object(value),key=id(part.id);
          if(part.maskOffset!==undefined){
            const parts=current.maskParts??={key,capsules:[]};
            requireInk(key===parts.key&&part.maskOffset===parts.capsules.length&&Array.isArray(part.capsules)&&
              part.capsules.length>0&&part.capsules.length<=256&&
              parts.capsules.length+part.capsules.length<=MAX_INK_MASKS*MASK_PATH_SEGMENTS,"invalid_mask_parts");
            parts.capsules.push(...part.capsules);continue;
          }
          const p=points(part.points);
          const offset=integer(part.offset,0,MAX_POINTS-1);
          const old=current.items.get(key);
          let next:ConfirmedStroke;
          if(offset===0){
            requireInk(!old&&!current.poses.has(key)&&current.items.size<current.expected,"duplicate_snapshot_stroke");
            let raw=object(part.stroke);
            if(current.maskParts||raw.maskCount!==undefined){
              requireInk(current.maskParts?.key===key&&raw.masks===undefined&&
                raw.maskCount===current.maskParts.capsules.length,"snapshot_mask_gap");
              raw={...raw,masks:current.maskParts.capsules};current.maskParts=undefined;
            }
            requireInk(typeof raw.finished==="boolean","invalid_finished");
            const count=integer(raw.count,1,MAX_POINTS);
            const translation=pair(raw.translation,3*MAX_COORD);
            const rotation=integer(raw.rotation,0,359999);
            requireInk(raw.finished||(!rotation&&!translation[0]&&!translation[1]),"unfinished_transform");
            current.counts.set(key,count);
            next=Object.freeze({...stroke(raw,key,p,raw.finished),translation,rotation});
          }else{
            requireInk(old&&old.count===offset&&part.stroke===undefined,"snapshot_offset");
            next=Object.freeze({...old,count:old.count+p.length,tail:chunk(old.tail,p)});
          }
          current.total+=p.length;
          requireInk(current.total+current.nested<=MAX_POINTS&&next.count<=current.counts.get(key)!,"snapshot_capacity");
          current.items.set(key,next);
        }
      }catch(error){stage=null;throw error}
      return result();
    }
    if(frame.type==="object_pose_part"){
      const current=stage;
      try{
        requireInk(objectMotion&&current&&frame.sequence===current.sequence&&Array.isArray(frame.records)&&
          frame.records.length>=1&&frame.records.length<=128,"invalid_object_pose_part");
        for(const value of frame.records){
          const raw=object(value);
          requireInk(Object.keys(raw).length===(raw.body?5:4),"invalid_object_pose_fields");
          const pose=objectPose(raw,current.sequence,native);
          requireInk(!current.poses.has(pose.id)&&!current.items.has(pose.id)&&
            current.poses.size<current.expectedObjects,"object_pose_identity");
          const previous=poses.get(pose.id);
          if(initialized)requireInk(!previous?!!pose.body&&pose.generation<=current.sequence-seq:pose.generation>=previous.generation&&
            pose.generation-previous.generation<=current.sequence-seq&&
            (pose.generation!==previous.generation||(pose.x===previous.x&&pose.y===previous.y&&JSON.stringify(pose.body)===JSON.stringify(previous.body))),"object_pose_regressed");
          if(pose.body)current.nested+=nestedCounts.get(pose.body)??0;
          requireInk(current.total+current.nested<=MAX_POINTS,"snapshot_capacity");
          current.poses.set(pose.id,pose);
        }
      }catch(error){stage=null;throw error}
      return result();
    }
    if(frame.type==="snapshot_end"){
      const current=stage;
      stage=null;
      requireInk(current&&!current.maskParts&&frame.sequence===current.sequence&&current.items.size===current.expected,"incomplete_snapshot");
      for(const [key,s] of current.items)requireInk(s.count===current.counts.get(key),"snapshot_point_gap");
      requireInk(current.poses.size===current.expectedObjects&&
        (!initialized||poseIds.every(key=>current.poses.has(key))),"incomplete_object_snapshot");
      // Reauthorizing an unchanged stream must not manufacture foreign
      // stroke revisions, which would invalidate a durably retired cut's
      // lineage and undo tokens. Never reuse across an advancing watermark.
      if(initialized&&current.sequence===seq){
        for(const [key,fresh] of current.items){
          const previous=items.get(key);
          if(previous&&equalSnapshotStroke(previous,fresh))current.items.set(key,previous);
        }
      }
      const changed=new Set([...items.keys(),...current.items.keys()]);
      const changedPoses=new Set([...poses.keys(),...current.poses.keys()]);
      layout=current.layout;
      poses=current.poses;poseIds=Object.freeze([...poses.keys()]);
      items=current.items;total=current.total;nested=current.nested;seq=current.sequence;initialized=true;
      publish(changed,true,true);
      if(objectMotion)publishPoses(changedPoses,true);
      return result([],true);
    }
    requireInk(frame.type==="operations"&&initialized&&stage===null,"unexpected_operations");
    const head=integer(frame.head,0,Number.MAX_SAFE_INTEGER),through=integer(frame.through,0,head);
    requireInk(Array.isArray(frame.batches)&&frame.batches.length>=1&&frame.batches.length<=128,"invalid_batches");
    // Transaction overlay: validation of the whole page before any mutation.
    // Lookup touches only changed keys; unrelated strokes retain identity.
    const writes=new Map<string,ConfirmedStroke|null>();
    const poseWrites=new Map<string,ConfirmedObjectPose>();
    const get=(key:string)=>writes.has(key)?writes.get(key):items.get(key);
    let nextLayout=layout;
    let poseCount=poses.size;
    let count=total,attached=nested,size=items.size,cursor=seq,records=0;
    const own:string[]=[];
    const put=(key:string,value:ConfirmedStroke|null)=>{
      const old=get(key);
      count+=(value?.count??0)-(old?.count??0);
      size+=Number(!!value)-Number(!!old);
      requireInk(!poses.has(key)&&!poseWrites.has(key)&&count>=0&&count+attached<=MAX_POINTS&&size>=0&&size+poseCount<=MAX_STROKES,"ink_capacity");
      writes.set(key,value);
    };
    for(const batch of frame.batches){
      requireInk(Array.isArray(batch)&&batch.length>=1&&batch.length<=INK_CUT_HISTORY_MAX&&
        (batch.length<=INK_BATCH_MAX||validInkEffectBatchTypes(batch.map(value=>object(object(value).effect).type))),"invalid_batch");
      for(const value of batch){
        requireInk(++records<=159,"page_capacity");
        const record=object(value),sequence=integer(record.sequence,1,head);
        const effect=object(record.effect);
        if(effect.own_op_id!==undefined)id(effect.own_op_id);
        requireInk(sequence===cursor+1,"sequence_gap");
        cursor=sequence;
        if(effect.own_op_id!==undefined)own.push(effect.own_op_id as string);
        if(effect.type==="noop")continue;
        if(effect.type==="layout"){
          requireInk(objectMotion&&native&&effect.revision===nextLayout.revision,"stale_layout");
          nextLayout=readLayout({revision:sequence,data:effect.layout},sequence);
          continue;
        }
        if(effect.type==="object_pose"){
          requireInk(objectMotion&&Object.keys(effect).length===(effect.own_op_id===undefined?5:6)+(effect.body?1:0),"invalid_object_pose_fields");
          const next=objectPose(effect,sequence,native);
          const old=poseWrites.get(next.id)??poses.get(next.id);
          if(!old)requireInk(next.body&&typeof next.body.createdBy==="string"&&next.generation===1&&!get(next.id)&&size+(++poseCount)<=MAX_STROKES,"stale_object_pose");
          else requireInk(next.generation===old.generation+1&&(next.body?
            old.body&&next.body.kind===old.body.kind&&next.body.createdBy===old.body.createdBy&&next.body.assetId===old.body.assetId:
            next.x!==old.x||next.y!==old.y),"stale_object_pose");
          if(next.body){
            attached+=(nestedCounts.get(next.body)??0)-(old?.body?nestedCounts.get(old.body)??0:0);
            requireInk(attached>=0&&attached+count<=MAX_POINTS,"ink_capacity");
          }
          poseWrites.set(next.id,!next.body&&old?.body?Object.freeze({...next,body:old.body}):next);continue;
        }
        const key=id(effect.stroke_id);
        const old=get(key);
        if(effect.type==="begin"){
          requireInk(!old&&effect.generation===1,"begin_conflict");
          put(key,stroke(effect,key,points(effect.points),false));continue;
        }
        if(effect.type==="restore_stroke"){
          requireInk(!old&&Array.isArray(effect.removed)&&effect.removed.length<=32,"invalid_restore");
          const raw=object(effect.stroke);
          requireInk(raw.id===key&&raw.finished===true,"invalid_restored_stroke");
          const restored=stroke(raw,key,points(raw.points,400),true);
          requireInk(restored.generation>=2,"invalid_restore_generation");
          const translation=pair(raw.translation,3*MAX_COORD);
          const rotation=integer(raw.rotation,0,359999);
          const seen=new Set<string>([key]);
          for(const value of effect.removed){
            const childId=id(value),child=get(childId);
            requireInk(!seen.has(childId)&&child&&child.generation===1&&child.finished&&
              child.author===restored.author,"invalid_restore_child");
            seen.add(childId);
            put(childId,null);
          }
          put(key,Object.freeze({...restored,translation,rotation}));
          continue;
        }
        requireInk(old,"missing_stroke");
        if(effect.type==="replace_fragments"){
          requireInk(Array.isArray(effect.children)&&effect.children.length<=32,"invalid_children");
          put(key,null);
          const seen=new Set<string>([key]);
          let sourcePoints:InkPoint[]|undefined;
          const fence={at:0,total:0};
          for(const value of effect.children){
            const child=object(value),childId=id(child.id);
            requireInk(!seen.has(childId)&&!get(childId)&&child.author===old.author&&child.generation===1&&child.finished===true,"fragment_conflict");
            seen.add(childId);
            if(child.samePoints===true){
              requireInk(effect.children.length===1&&child.points===undefined&&child.pointRuns===undefined&&
                old.rotation===0&&!old.translation[0]&&!old.translation[1]&&old.masks&&
                Array.isArray(child.maskTail)&&child.maskTail.length<=MAX_INK_MASKS*MASK_PATH_SEGMENTS,"invalid_mask_delta");
              const prefix=integer(child.maskPrefix,1,old.masks.length);
              const suffix=style({kind:old.kind,color:old.color,weight:old.weight,masks:child.maskTail}).masks??[];
              const masks=Object.freeze([...old.masks.slice(0,prefix),...suffix]);
              requireInk(maskPathsFit(masks),"invalid_mask_delta");
              put(childId,Object.freeze({...old,id:childId,generation:1,finished:true,masks}));
              continue;
            }
            put(childId,stroke(child,childId,fragmentPoints(child,old,()=>sourcePoints??=rawInkPoints(old),fence),true));
          }
          continue;
        }
        requireInk(effect.generation===old.generation,"stale_generation");
        if(effect.type==="append"||effect.type==="finish"){
          requireInk(!old.finished&&effect.offset===old.count,"stroke_offset_or_finished");
          if(effect.type==="finish")put(key,Object.freeze({...old,finished:true}));
          else{
            const p=points(effect.points);
            put(key,Object.freeze({...old,count:old.count+p.length,tail:chunk(old.tail,p)}));
          }
        }else if(effect.type==="erase")put(key,null);
        else if(effect.type==="reshape"){
          const raw=points(effect.points,6200);
          requireInk(old.finished&&old.generation<Number.MAX_SAFE_INTEGER&&raw.length===old.count&&
            effect.kind===old.kind,"invalid_reshape");
          let tail:InkChunk|null=null;
          for(let i=0;i<raw.length;i+=MAX_CHUNK)tail=chunk(tail,Object.freeze(raw.slice(i,i+MAX_CHUNK)));
          const nextStyle=style(effect);
          requireInk(Boolean(old.masks?.length)===Boolean(nextStyle.masks?.length),"invalid_masked_reshape");
          put(key,Object.freeze({...old,...nextStyle,tail:tail!,generation:old.generation+1,
            translation:pair(effect.translation,3*MAX_COORD),rotation:integer(effect.rotation,0,359999)}));
        }
        else if(effect.type==="transform_stroke"){
          requireInk(old.finished&&old.generation<Number.MAX_SAFE_INTEGER,"invalid_transform");
          put(key,Object.freeze({...old,generation:old.generation+1,
            translation:pair(effect.translation,3*MAX_COORD),rotation:integer(effect.rotation,0,359999)}));
        }else if(effect.type==="translate"||effect.type==="rotate"){
          requireInk(old.finished&&old.generation<Number.MAX_SAFE_INTEGER,"invalid_transform");
          let rotation=old.rotation;
          let translation:InkPoint;
          const [dx,dy]=old.translation;
          if(effect.type==="translate"){
            translation=pair([dx+number(effect.dx,-MAX_COORD,MAX_COORD),dy+number(effect.dy,-MAX_COORD,MAX_COORD)],3*MAX_COORD);
          }else{
            const x=number(effect.x,-MAX_COORD,MAX_COORD),y=number(effect.y,-MAX_COORD,MAX_COORD);
            const angle=integer(effect.millidegrees,-359999,359999);
            requireInk(angle!==0,"empty_rotation");
            const [c,s]=trig(angle);
            translation=pair([c*(dx-x)-s*(dy-y)+x,s*(dx-x)+c*(dy-y)+y],3*MAX_COORD);
            rotation=((rotation+angle)%360000+360000)%360000;
          }
          put(key,Object.freeze({...old,generation:old.generation+1,translation,rotation}));
        }else throw new InkProtocolError("unknown_effect");
      }
    }
    requireInk(cursor===through,"page_watermark");
    let membersChanged=false;
    for(const [key,value] of writes){
      if(items.has(key)!==!!value)membersChanged=true;
      if(value)items.set(key,value);else items.delete(key);
    }
    for(const [key,value] of poseWrites)poses.set(key,value);
    if(poseIds.length!==poses.size)poseIds=Object.freeze([...poses.keys()]);
    total=count;nested=attached;seq=cursor;layout=nextLayout;
    publish(new Set(writes.keys()),membersChanged);
    if(objectMotion)publishPoses(new Set(poseWrites.keys()),false);
    return result(Object.freeze(own));
  }
  return {
    apply,getLayout:()=>layout,get:(key:string)=>items.get(key),getIds:()=>ids,getSequence:()=>seq,
    hasSnapshot:()=>initialized,getPointCount:()=>total,
    objectMotion:()=>objectMotion,getObjectPose:(key:string)=>poses.get(key),getObjectPoseIds:()=>poseIds,
    subscribeObjectPoses:(fn:(keys:ReadonlySet<string>,snapshot:boolean)=>void)=>{poseChanges.add(fn);return()=>poseChanges.delete(fn)},
    subscribe,subscribeMembership:(listener:Listener)=>{membership.add(listener);return()=>membership.delete(listener)},
    subscribeChanges:(listener:(keys:ReadonlySet<string>,snapshot:boolean)=>void)=>{changes.add(listener);return()=>changes.delete(listener)},
    abortSnapshot:()=>{stage=null},
  };
}
export type ConfirmedInkStore=ReturnType<typeof createConfirmedInkStore>;


