/** Read-only bridge from an admitted mixed vNext frame to the ordinary
 * BoardApp item model. It does not grant admission, open a socket, save
 * a legacy document or replace the incremental ink renderer's hot path.
 * Only call at an exact committed frame, not for individual pointer samples.
 */
import {transformMasks} from "../../../src/inkAreaMask";
import type {Item} from "../../../src/boardModel";
import {syncBoundConnectors} from "../../../src/boardConnectorProjection";
import {worldInkPoint,type ConfirmedInkStore,type ConfirmedStroke} from "../../../src/inkVNextStore";
import {createMixedLiveOrder,type MixedOrderFrame} from "../../../src/inkVNextMixedLiveOrder";
type Store=Pick<ConfirmedInkStore,"get"|"getIds"|"getSequence"|"hasSnapshot"|"objectMotion"|"getObjectPoseIds"|"getObjectPose">;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const ink=(item:Item)=>item.kind==="pen"||item.kind==="marker";
function requireState(ok:unknown,reason:string):asserts ok {if(!ok)throw Error(reason)}
export function projectAuthorityStroke(s:ConfirmedStroke):Item{
  const points=new Array<{x:number;y:number}>(s.count);
  let index=s.count,left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  // Chunks already point backwards. Fill the final buffer from the end
  // instead of flattening and allocating a second array of world points.
  for(let chunk:typeof s.tail|null=s.tail;chunk;chunk=chunk.previous){
    for(let i=chunk.points.length-1;i>=0;i--){
      const p=chunk.points[i];
      const world=s.rotation?worldInkPoint(s,p):p;
      const x=s.rotation?world[0]:p[0]+s.translation[0];
      const y=s.rotation?world[1]:p[1]+s.translation[1];
      points[--index]={x,y};
      left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
  }
  requireState(index===0&&s.count>0,"boardapp_ink_points");
  const x=left-s.weight/2,y=top-s.weight/2;
  for(const point of points){point.x-=x;point.y-=y}
  return {id:s.id,kind:s.kind,x,y,width:right-left+s.weight,height:bottom-top+s.weight,
    text:"",color:s.color,weight:s.weight,points,
    ...(s.masks?.length?{inkMasks:transformMasks(s.masks,p=>{const [u,v]=worldInkPoint(s,p);return [u-x,v-y]})}:{}),
    ...(s.author===null?{}:{createdBy:s.author})};
}
/** The caller supplies parsed, authenticated frozen items and the exact
 * imported identity set from the activation grant. Non-ink kinds use the
 * ordinary model, including instrument and connector; this is deliberately
 * NOT the pilot static-kind admission policy.
 */
export function createBoardAppAuthorityProjection(legacyVersion:number,source:readonly Item[],importedIds:readonly string[],store:Store){
  requireState(Number.isSafeInteger(legacyVersion)&&legacyVersion>=1,"boardapp_source_version");
  const imported=new Set(importedIds),legacy=new Map<string,Item>(),seen=new Set<string>();
  requireState(imported.size===importedIds.length,"boardapp_import_identity");
  for(const item of source){
    requireState(IDENT.test(item.id)&&!seen.has(item.id),"boardapp_source_identity");
    seen.add(item.id);
    if(imported.has(item.id)){
      requireState(ink(item)&&!item.hidden&&!item.groupId,"boardapp_import_identity");
      imported.delete(item.id);
    }else{
      requireState(!ink(item)||item.hidden||item.groupId,"boardapp_unowned_ink");
      legacy.set(item.id,item);
    }
  }
  requireState(!imported.size,"boardapp_import_identity");
  const order=createMixedLiveOrder();
  const strokeCache=new WeakMap<ConfirmedStroke,Item>();
  let current:Item[]|null=null;
  function install(frame:MixedOrderFrame):Item[]{
    requireState(store.hasSnapshot()&&store.getSequence()===frame.inkSequence,"boardapp_authority_fence");
    const poses=new Map<string,Item>();
    if(store.objectMotion())for(const id of store.getObjectPoseIds()){
      const item=legacy.get(id),pose=store.getObjectPose(id);
      requireState(item&&pose&&pose.id===id&&!item.hidden&&!item.groupId&&
        (item.kind==="text"||item.kind==="shape"||item.kind==="image"),"boardapp_pose_source");
      const radius=(item.width+item.height)/2;
      requireState(Number.isFinite(item.width)&&Number.isFinite(item.height)&&item.width>0&&item.height>0&&
        Number.isFinite(pose.x)&&Number.isFinite(pose.y)&&Math.abs(pose.x+item.width/2)+radius<=10000000&&
        Math.abs(pose.y+item.height/2)+radius<=10000000&&
        (!item.locked||pose.generation===1)&&(pose.generation!==1||(pose.x===item.x&&pose.y===item.y)),"boardapp_pose_geometry");
      poses.set(id,pose.x===item.x&&pose.y===item.y?item:{...item,x:pose.x,y:pose.y});
    }
    const inkIds=store.getIds();
    order.install(frame,{legacyVersion,inkSequence:store.getSequence(),legacyIds:[...legacy.keys()],inkIds},accepted=>{
      const items=accepted.entries.map(entry=>{
        if(entry.layer==="legacy"){
          const item=poses.get(entry.id)??legacy.get(entry.id);
          requireState(item,"boardapp_missing_object");return item;
        }
        const stroke=store.get(entry.id);
        requireState(stroke,"boardapp_missing_stroke");
        let projected=strokeCache.get(stroke);
        if(!projected){projected=projectAuthorityStroke(stroke);strokeCache.set(stroke,projected)}
        return projected;
      });
      // Resolve bindings only against a complete admitted inventory, never
      // against a partial snapshot or a guessed/frozen target position.
      const resolved=syncBoundConnectors(items);
      requireState(store.getSequence()===accepted.inkSequence&&store.getIds()===inkIds,"boardapp_authority_changed");
      current=resolved;
    });
    requireState(current,"boardapp_authority_missing");
    return current;
  }
  return {install};
}

