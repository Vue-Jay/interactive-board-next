/** Ordinary BoardApp selection commands bound to the existing authoritative
 * session. No document commit, CAS, alternate socket or speculative write. */
import type {DocumentData,Item} from "../../../src/boardModel";
import type {createInkSession} from "./inkVNextSession";
import type {RemoteCursor} from "../../../src/boardBroadcast";
import type {InkFocusCommand} from "./inkVNextTransport";
type Session=Pick<ReturnType<typeof createInkSession>,
  "getLayout"|"setLayout"|"setObjects"|"getConfirmedObjectPose"|"canStartGesture"|"beginObjectMove"|"updateObjectMove"|
  "finishObjectMove"|"status"|"undo"|"redo"|"canUndo"|"canRedo"|"getConfirmedInk"|"isLockedInk"|
  "insertInk"|"deleteInk"|"beginMove"|"updateMove"|"finishMove"|"startDraw"|"appendDraw"|"finishDraw"|"beginErase"|"updateEraseSamples"|"finishErase">;
type Move={update:(dx:number,dy:number)=>void;finish:()=>void};
export type BoardAppAuthorityEditor={
  board:string;author:string;epoch:number;canWrite:boolean;nativeObjects?:boolean;imported?:boolean;applicationServices?:boolean;
  initialDocument:DocumentData;
  liveInk?:import("./AuthorityLiveInk").LiveInkSource;
  session:Session;
  physicalPreviews?:import("../../../src/inkPhysicalPreview").PhysicalPreviews;
  cursors?:{send:(x:number,y:number)=>void;subscribe:(fn:(rows:RemoteCursor[])=>void)=>()=>void};
  focus?:{available:()=>boolean;send:(targets:readonly string[],x:number,y:number,zoom:number)=>boolean;subscribe:(fn:(command:InkFocusCommand)=>void)=>()=>void};
  recoverPath?:(file:File)=>Promise<void>;
  readTiming?:()=>unknown;
  rendered?:(items:Item[])=>void;
  /** Null means the authenticated projection is not available. The host
   * must not supply a stale legacy document as a fallback. */
  getItems:()=>Item[]|null;
  subscribe:(listener:()=>void)=>()=>void;
  uploadAsset:(id:string,file:File)=>Promise<string>;
  readAsset:(id:string,signal?:AbortSignal)=>Promise<Blob>;
};
/** Pure ink uses its streaming gesture. Mixed selections share the
 * ordinary gesture's coalescing, acknowledgement and history entry. */
export function beginBoardAppAuthorityMove(session:Session,items:readonly Item[],ids:readonly string[],
  canTransform:(item:Item)=>boolean):Move{
  if(!session.status().writable||
    !ids.length||ids.length>32||new Set(ids).size!==ids.length)throw Error("boardapp_authority_move_unavailable");
  const byId=new Map(items.map(item=>[item.id,item] as const));
  const ink=ids.every(id=>{const item=byId.get(id);return item?.kind==="pen"||item?.kind==="marker"});
  if(!session.canStartGesture(ink?"move":"objectMove"))throw Error("boardapp_authority_move_unavailable");
  const selected=new Set(ids);
  // A stale local group must never move only part of its current family.
  const layout=session.getLayout?.().data;
  const groups=new Set(ids.map(id=>byId.get(id)?.groupId).filter(Boolean));
  if(layout?.hidden.some(id=>selected.has(id)))throw Error("boardapp_authority_move_target");
  if(groups.size||layout?.groups.length){
    const members=new Map(layout?.groups??[]);
    if(ids.some(id=>members.get(id)!==byId.get(id)?.groupId)||
      layout?.groups.some(([id,group])=>groups.has(group)&&byId.has(id)&&!selected.has(id))||
      items.some(item=>item.groupId&&groups.has(item.groupId)&&!selected.has(item.id)))
      throw Error("boardapp_authority_move_target");
  }
  const moving:string[]=[];
  for(const id of ids){
    const item=byId.get(id),pose=session.getConfirmedObjectPose(id);
    if(item?.kind==="pen"||item?.kind==="marker"){
      if(item.hidden||item.locked||!canTransform(item)||session.isLockedInk(id)||!session.getConfirmedInk(id)?.finished)
        throw Error("boardapp_authority_move_target");
      moving.push(id);
      continue;
    }
    if(!item||!pose||item.hidden||item.locked||
      (!["text","shape","image"].includes(item.kind)&&
        (!pose.body||!["pdf","formula","sticky","table","frame","connector","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia"].includes(item.kind)))||
      !canTransform(item))throw Error("boardapp_authority_move_target");
    if(item.kind==="connector"&&(item.connectorStartBinding||item.connectorEndBinding)){
      // A fully attached line moves by projection when BOTH selected anchors
      // move. Never submit a separate translation for the line or detach it.
      // A lone/partially attached line still needs explicit endpoint editing.
      const raw=pose.body as unknown as Partial<Item>|undefined;
      const follows=(binding:Item["connectorStartBinding"],confirmed:Item["connectorStartBinding"])=>{
        const target=binding&&byId.get(binding.itemId);
        return !!binding&&!!confirmed&&binding.itemId===confirmed.itemId&&
          binding.nx===confirmed.nx&&binding.ny===confirmed.ny&&
          !!target&&!target.hidden&&selected.has(target.id)&&
          ["text","shape","image","pdf","formula","sticky","table"].includes(target.kind);
      };
      if(raw?.kind!=="connector"||
        !follows(item.connectorStartBinding,raw.connectorStartBinding)||
        !follows(item.connectorEndBinding,raw.connectorEndBinding))
        throw Error("boardapp_authority_move_target");
      continue;
    }
    if(item.x!==pose.x||item.y!==pose.y)throw Error("boardapp_authority_move_target");
    moving.push(id);
  }
  if(ink)session.beginMove(ids);
  else{
    if(!moving.length)throw Error("boardapp_authority_move_target");
    session.beginObjectMove(moving);
  }
  let finished=false;
  return {
    update(dx,dy){if(finished)throw Error("boardapp_authority_move_finished");if(ink)session.updateMove(dx,dy);else session.updateObjectMove(dx,dy)},
    // Cancellation has the same semantics as the existing SVG pointer
    // adapter: finish the sampled intent, never synthesize an inverse write.
    finish(){if(!finished){finished=true;if(ink)session.finishMove();else session.finishObjectMove()}}
  };
}

/** Keyboard placement uses the same admitted move intent and personal
 * history as a pointer gesture. Never fall back to a native body edit. */
export function nudgeBoardAppAuthoritySelection(session:Session,items:readonly Item[],ids:readonly string[],
  canTransform:(item:Item)=>boolean,dx:number,dy:number):void{
  if(!Number.isFinite(dx)||!Number.isFinite(dy))throw Error("boardapp_authority_move_unavailable");
  if(dx===0&&dy===0)return;
  const move=beginBoardAppAuthorityMove(session,items,ids,canTransform);
  try{move.update(dx,dy)}finally{move.finish()}
}

/** Resize is an existing native body edit, not a translation. */
export function canResizeNativeBoardObject(item:Item,student:boolean,author:string):boolean{
  return !item.hidden&&!item.locked&&
    ["pen","marker","text","shape","sticky","image","pdf","formula","table","frame","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia"].includes(item.kind)&&
    (!student||(item.createdBy===author&&["pen","marker","text","shape","sticky"].includes(item.kind)));
}
export function finishNativeBoardResize(base:Item,latest:Item|undefined,candidate:Item|undefined,
  capturedGeneration:number|undefined,pose:ReturnType<Session["getConfirmedObjectPose"]>,
  student:boolean,author:string):Item|null{
  if(!latest||!candidate||!pose?.body||capturedGeneration===undefined||pose.generation!==capturedGeneration||
    latest.id!==base.id||candidate.id!==base.id||pose.id!==base.id||latest.kind!==base.kind||latest.groupId!==base.groupId||
    !canResizeNativeBoardObject(latest,student,author)||latest.x!==pose.x||latest.y!==pose.y||
    (["x","y","width","height","rotation"] as const).some(key=>latest[key]!==base[key]))return null;
  const {x,y,width,height}=candidate;
  if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0)return null;
  if(x===latest.x&&y===latest.y&&width===latest.width&&height===latest.height)return null;
  return {...latest,x,y,width,height,...(candidate.stickerInk?{stickerInk:candidate.stickerInk}:{})};
}

/** Rotate only the geometry field of a confirmed native body. */
export function finishNativeBoardRotation(base:Item,latest:Item|undefined,rotation:number,
  capturedGeneration:number|undefined,pose:ReturnType<Session["getConfirmedObjectPose"]>,
  student:boolean,author:string):Item|null{
  if(!latest||!pose?.body||capturedGeneration===undefined||pose.generation!==capturedGeneration||
    latest.id!==base.id||pose.id!==base.id||latest.kind!==base.kind||latest.groupId!==base.groupId||
    !canResizeNativeBoardObject(latest,student,author)||latest.x!==pose.x||latest.y!==pose.y||
    (["x","y","width","height","rotation"] as const).some(key=>latest[key]!==base[key])||
    !Number.isFinite(rotation))return null;
  const normalized=((rotation%360)+360)%360;
  if(normalized===(((latest.rotation??0)%360)+360)%360)return null;
  return {...latest,rotation:normalized};
}

/** Group transforms are one object_set batch, never partial writes. */
export function captureNativeBoardGroup(session:Session,items:readonly Item[],student:boolean,author:string):Map<string,number>|null{
  if(items.length<2||items.length>32||!session.canStartGesture("objectMove"))return null;
  const generations=new Map<string,number>();
  for(const item of items){
    if(item.kind==="pen"||item.kind==="marker"){
      const stroke=session.getConfirmedInk(item.id);
      if(generations.has(item.id)||!canResizeNativeBoardObject(item,student,author)||!stroke?.finished||
        session.isLockedInk(item.id)||item.points?.length!==stroke.count)return null;
      generations.set(item.id,stroke.generation);
      continue;
    }
    const pose=session.getConfirmedObjectPose(item.id);
    if(generations.has(item.id)||!canResizeNativeBoardObject(item,student,author)||!pose?.body||
      pose.x!==item.x||pose.y!==item.y)return null;
    generations.set(item.id,pose.generation);
  }
  return generations;
}
export function finishNativeBoardGroup(session:Session,bases:readonly Item[],latest:readonly Item[],candidates:readonly Item[],
  generations:ReadonlyMap<string,number>,mode:"resize"|"rotate",student:boolean,author:string):Item[]|null{
  if(bases.length<2||bases.length>32||generations.size!==bases.length||candidates.length!==bases.length||
    !session.canStartGesture("objectMove"))return null;
  const byId=new Map(latest.map(item=>[item.id,item])),proposed=new Map(candidates.map(item=>[item.id,item]));
  if(proposed.size!==bases.length)return null;
  const seen=new Set<string>(),next:Item[]=[];
  for(const base of bases){
    const item=byId.get(base.id),candidate=proposed.get(base.id),pose=session.getConfirmedObjectPose(base.id);
    if(base.kind==="pen"||base.kind==="marker"){
      const stroke=session.getConfirmedInk(base.id);
      if(seen.has(base.id)||!item||!candidate||candidate.kind!==base.kind||item.kind!==base.kind||item.groupId!==base.groupId||
        !stroke?.finished||stroke.generation!==generations.get(base.id)||session.isLockedInk(base.id)||
        !canResizeNativeBoardObject(item,student,author)||candidate.points?.length!==stroke.count||
        ![candidate.x,candidate.y,candidate.width,candidate.height,candidate.rotation??0].every(Number.isFinite))return null;
      seen.add(base.id);
      next.push(candidate);
      continue;
    }
    if(seen.has(base.id)||!item||!candidate||candidate.kind!==base.kind||item.kind!==base.kind||item.groupId!==base.groupId||
      !pose?.body||pose.generation!==generations.get(base.id)||!canResizeNativeBoardObject(item,student,author)||
      item.x!==pose.x||item.y!==pose.y||
      (["x","y","width","height","rotation"] as const).some(key=>item[key]!==base[key]))return null;
    seen.add(base.id);
    const {x,y,width,height}=candidate;
    if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0)return null;
    const angle=candidate.rotation??0;
    if(!Number.isFinite(angle))return null;
    const rotation=((angle%360)+360)%360;
    const transformed=mode==="resize"?{...item,x,y,width,height,...(candidate.stickerInk?{stickerInk:candidate.stickerInk}:{})}:{...item,x,y,rotation};
    if((["x","y","width","height","rotation"] as const).some(key=>transformed[key]!==item[key]))next.push(transformed);
  }
  return next;
}

/** Lock edits take canonical bodies (including derived connectors), not
 * rendered geometry. This also preserves absent/false fields for history. */
export function nativeBoardLockEdits(session:Session,items:readonly Item[],ids:readonly string[],locked:boolean){
  if(!session.canStartGesture("objectMove")||!ids.length||ids.length>32||new Set(ids).size!==ids.length)return null;
  const byId=new Map(items.map(item=>[item.id,item])),edits=[];
  for(const id of ids){
    const item=byId.get(id),pose=session.getConfirmedObjectPose(id);
    if(!item||item.hidden||!pose?.body||pose.body.hidden||item.kind!==pose.body.kind||
      !!item.locked!==(pose.body.locked===true)||
      !["text","shape","image","pdf","formula","sticky","table","frame","connector","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia"].includes(item.kind))return null;
    if((pose.body.locked===true)===locked)continue;
    edits.push({id,generation:pose.generation,x:pose.x,y:pose.y,body:{...pose.body,locked}});
  }
  return edits;
}

/** Alt-drag owns only a preview until release. A copy must never start a move
 * on its source or submit a stale selection after a concurrent edit. */
export function captureAuthorityCopy(session:Session,items:readonly Item[],ids:readonly string[],
  nativeObjects:boolean,canTransform:(item:Item)=>boolean){
  const wanted=new Set(ids);
  const sources=items.filter(item=>wanted.has(item.id));
  if(!sources.length||sources.length!==ids.length||wanted.size!==ids.length||ids.length>32)
    throw Error("Выберите от 1 до 32 объектов.");
  const ink=sources.every(item=>item.kind==="pen"||item.kind==="marker");
  if(!ink&&!nativeObjects)throw Error("На перенесённой доске можно копировать только штрихи.");
  const validate=(item:Item)=>{
    if(!session.status().writable||!session.canStartGesture(ink?"draw":"objectMove"))
      throw Error("Дождитесь сохранения предыдущего изменения.");
    if(item.hidden||item.locked||!canTransform(item))
      throw Error("Защищённые объекты нельзя копировать перетаскиванием.");
    if(item.kind==="pen"||item.kind==="marker"){
      const stroke=session.getConfirmedInk(item.id);
      if(!stroke?.finished||session.isLockedInk(item.id))throw Error("Штрих недоступен.");
      return stroke.generation;
    }
    const pose=session.getConfirmedObjectPose(item.id);
    if(!pose?.body)throw Error("Объект недоступен.");
    return pose.generation;
  };
  const generations=sources.map(validate);
  let offset:{dx:number;dy:number}|undefined;
  return {
    preview(dx:number,dy:number){
      offset={dx,dy};
      return sources.map(item=>({...item,x:item.x+dx,y:item.y+dy}));
    },
    finish(latest:readonly Item[],clone:(items:Item[],offset:number)=>Item[]){
      const delta=offset;
      offset=undefined;
      if(!delta||!Number.isFinite(delta.dx)||!Number.isFinite(delta.dy))return [];
      const current=latest.filter(item=>wanted.has(item.id));
      if(current.length!==sources.length||current.some((item,i)=>item.id!==sources[i].id||
        validate(item)!==generations[i]||item.x!==sources[i].x||item.y!==sources[i].y))
        throw Error("Выделение изменилось. Повторите копирование.");
      return clone(current,0).map(item=>({...item,x:item.x+delta.dx,y:item.y+delta.dy}));
    },
  };
}
