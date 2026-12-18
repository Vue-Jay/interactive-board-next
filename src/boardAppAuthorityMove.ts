/** Ordinary BoardApp selection commands bound to the existing authoritative
 * session. No document commit, CAS, alternate socket or speculative write. */
import type {DocumentData,Item} from "./boardModel";
import type {createInkSession} from "./inkVNextSession";
import type {RemoteCursor} from "./boardBroadcast";
import type {InkFocusCommand} from "./inkVNextTransport";
type Session=Pick<ReturnType<typeof createInkSession>,
  "setObjects"|"getConfirmedObjectPose"|"canStartGesture"|"beginObjectMove"|"updateObjectMove"|
  "finishObjectMove"|"beginMixedMove"|"updateMixedMove"|"finishMixedMove"|"status"|"undo"|"redo"|"canUndo"|"canRedo"|"getConfirmedInk"|"isLockedInk"|
  "captureEraseFence"|"insertInk"|"deleteInk"|"beginMove"|"updateMove"|"finishMove"|"startDraw"|"appendDraw"|"finishDraw"|"beginErase"|"updateErase"|"finishErase">;
type Move={update:(dx:number,dy:number)=>void;finish:()=>void};
export type BoardAppAuthorityEditor={
  board:string;author:string;epoch:number;canWrite:boolean;nativeObjects?:boolean;imported?:boolean;applicationServices?:boolean;
  initialDocument:DocumentData;
  liveInk?:import("./AuthorityLiveInk").LiveInkSource;
  session:Session;
  retainRejectedTextDraft?:(text:string)=>void;
  cursors?:{send:(x:number,y:number)=>void;subscribe:(fn:(rows:RemoteCursor[])=>void)=>()=>void};
  focus?:{available:()=>boolean;send:(targets:readonly string[],x:number,y:number,zoom:number)=>boolean;subscribe:(fn:(command:InkFocusCommand)=>void)=>()=>void};
  /** Null means the authenticated projection is not available. The host
   * must not supply a stale legacy document as a fallback. */
  getItems:()=>Item[]|null;
  subscribe:(listener:()=>void)=>()=>void;
  uploadAsset:(id:string,file:File)=>Promise<string>;
  readAsset:(id:string,signal?:AbortSignal)=>Promise<Blob>;
};
/** Admission never drops a selected member. Mixed moves require the
 * negotiated atomic journal path; other edits do not share that capability. */
export function beginBoardAppAuthorityMove(session:Session,items:readonly Item[],ids:readonly string[],
  canTransform:(item:Item)=>boolean):Move{
  if(!session.status().writable||
    !ids.length||ids.length>32||new Set(ids).size!==ids.length)throw Error("boardapp_authority_move_unavailable");
  const byId=new Map(items.map(item=>[item.id,item] as const));
  const inkIds=ids.filter(id=>{const item=byId.get(id);return item?.kind==="pen"||item?.kind==="marker"});
  const ink=inkIds.length===ids.length,mixed=inkIds.length>0&&!ink;
  const inkSet=new Set(inkIds);
  if(!session.canStartGesture(ink?"move":mixed?"mixedMove":"objectMove"))throw Error("boardapp_authority_move_unavailable");
  const selected=new Set(ids);
  const moving:string[]=[];
  for(const id of ids){
    const item=byId.get(id),pose=session.getConfirmedObjectPose(id);
    if(inkSet.has(id)){
      if(!item||item.hidden||item.locked||item.groupId||!canTransform(item)||session.isLockedInk(id)||!session.getConfirmedInk(id)?.finished)
        throw Error("boardapp_authority_move_target");
      continue;
    }
    if(!item||!pose||item.hidden||item.locked||item.groupId||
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
    if(mixed)session.beginMixedMove({ink:inkIds,objects:moving});
    else session.beginObjectMove(moving);
  }
  let finished=false;
  return {
    update(dx,dy){if(finished)throw Error("boardapp_authority_move_finished");if(ink)session.updateMove(dx,dy);else if(mixed)session.updateMixedMove(dx,dy);else session.updateObjectMove(dx,dy)},
    // Cancellation has the same semantics as the existing SVG pointer
    // adapter: finish the sampled intent, never synthesize an inverse write.
    finish(){if(!finished){finished=true;if(ink)session.finishMove();else if(mixed)session.finishMixedMove();else session.finishObjectMove()}}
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
  return !item.hidden&&!item.locked&&!item.groupId&&
    ["text","shape","sticky","image","pdf","formula","table","frame","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia"].includes(item.kind)&&
    (!student||(item.createdBy===author&&["text","shape","sticky"].includes(item.kind)));
}
export function finishNativeBoardResize(base:Item,latest:Item|undefined,candidate:Item|undefined,
  capturedGeneration:number|undefined,pose:ReturnType<Session["getConfirmedObjectPose"]>,
  student:boolean,author:string):Item|null{
  if(!latest||!candidate||!pose?.body||capturedGeneration===undefined||pose.generation!==capturedGeneration||
    latest.id!==base.id||candidate.id!==base.id||pose.id!==base.id||latest.kind!==base.kind||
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
    latest.id!==base.id||pose.id!==base.id||latest.kind!==base.kind||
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
    if(seen.has(base.id)||!item||!candidate||candidate.kind!==base.kind||item.kind!==base.kind||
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
