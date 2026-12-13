/** Ordinary BoardApp selection commands bound to the existing authoritative
 * session. No document commit, CAS, alternate socket or speculative write. */
import type {DocumentData,Item} from "./boardModel";
import type {createInkSession} from "./inkVNextSession";
type Session=Pick<ReturnType<typeof createInkSession>,
  "getConfirmedObjectPose"|"canStartGesture"|"beginObjectMove"|"updateObjectMove"|
  "finishObjectMove"|"status"|"undo"|"redo"|"canUndo"|"canRedo">;
type Move={update:(dx:number,dy:number)=>void;finish:()=>void};
export type BoardAppAuthorityEditor={
  board:string;author:string;epoch:number;canWrite:boolean;
  initialDocument:DocumentData;
  session:Session;
  /** Null means the authenticated projection is not available. The host
   * must not supply a stale legacy document as a fallback. */
  getItems:()=>Item[]|null;
  subscribe:(listener:()=>void)=>()=>void;
  readAsset:(id:string,signal?:AbortSignal)=>Promise<Blob>;
};
/** Only the existing negotiated ordinary-object translation contract is
 * admitted here. Mixed ink/ordinary groups and other commands must fail
 * closed until they have an equivalent journal operation. */
export function beginBoardAppAuthorityMove(session:Session,items:readonly Item[],ids:readonly string[],
  canTransform:(item:Item)=>boolean):Move{
  if(!session.status().writable||!session.canStartGesture("objectMove")||
    !ids.length||ids.length>32||new Set(ids).size!==ids.length)throw Error("boardapp_authority_move_unavailable");
  const byId=new Map(items.map(item=>[item.id,item] as const));
  for(const id of ids){
    const item=byId.get(id),pose=session.getConfirmedObjectPose(id);
    if(!item||!pose||item.hidden||item.locked||item.groupId||
      !["text","shape","image"].includes(item.kind)||!canTransform(item)||
      item.x!==pose.x||item.y!==pose.y)throw Error("boardapp_authority_move_target");
  }
  session.beginObjectMove(ids);
  let finished=false;
  return {
    update(dx,dy){if(finished)throw Error("boardapp_authority_move_finished");session.updateObjectMove(dx,dy)},
    // Cancellation has the same semantics as the existing SVG pointer
    // adapter: finish the sampled intent, never synthesize an inverse write.
    finish(){if(!finished){finished=true;session.finishObjectMove()}}
  };
}
