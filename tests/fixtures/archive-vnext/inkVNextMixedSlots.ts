/** Experimental committed mixed-order SVG slots. Not a network or input surface.
 * Call at coordinated membership/order boundaries, not on every pen sample.
 * The caller supplies immutable, authenticated inventories from the same fence.
 */
import {createMixedLiveOrder,type MixedOrderFrame,type MixedOwner} from "../../../src/inkVNextMixedLiveOrder";
const NS="http://www.w3.org/2000/svg";
type Body=Readonly<{id:string}>;
export type MixedSlotBody=Readonly<{body:Body;hidden:boolean;groupId:string|null}>;
export type MixedSlotInventory=Readonly<{inkSequence:number;legacyVersion:number;
  ink:ReadonlyMap<string,MixedSlotBody>;legacy:ReadonlyMap<string,MixedSlotBody>}>;
type Slot={layer:MixedOwner;entry:MixedSlotBody;node:SVGGElement;content:SVGElement|null;preview?:SVGGElement};
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
export function mountMixedSlots(world:SVGGElement,render:(layer:MixedOwner,body:Body,doc:Document)=>SVGElement,pendingRoot?:SVGGElement){
  check(!world.childNodes.length,"mixed_slots_requires_empty_group");
  const doc=world.ownerDocument,root=doc.createElementNS(NS,"g");
  root.setAttribute("data-mixed-live-slots","true");
  root.setAttribute("pointer-events","none");
  const order=createMixedLiveOrder();
  let slots=new Map<string,Slot>(),disposed=false,busy=false;
  check(!pendingRoot||(pendingRoot.ownerDocument===doc&&!pendingRoot.parentNode),"mixed_pending_root");
  world.appendChild(root);
  if(pendingRoot)world.appendChild(pendingRoot);
  function assertOwnership(){
    check(world.childNodes.length===(pendingRoot?2:1)&&world.firstChild===root&&
      (!pendingRoot||world.lastChild===pendingRoot)&&root.childNodes.length===slots.size,"mixed_slots_ownership");
    let index=0;
    for(const slot of slots.values()){
      check(root.childNodes[index++]===slot.node&&slot.node.childNodes.length===Number(!!slot.content)+Number(!!slot.preview)&&
        (!slot.content||slot.node.firstChild===slot.content)&&(!slot.preview||slot.node.lastChild===slot.preview),"mixed_slots_ownership");
    }
  }
  function reconcile(frame:MixedOrderFrame,inventory:MixedSlotInventory){
    check(!disposed&&!busy,"mixed_slots_unavailable");busy=true;
    try{
      assertOwnership();
      const previous=order.get();
      const ink=new Map(inventory.ink),legacy=new Map(inventory.legacy);
      // Reject changes to an immutable inventory at an unchanged watermark,
      // including a replay that would otherwise bypass the preparation hook.
      if(previous)for(const [id,slot] of slots){
        const same=slot.layer==="ink"?frame.inkSequence===previous.inkSequence:frame.legacyVersion===previous.legacyVersion;
        if(same)check((slot.layer==="ink"?ink:legacy).get(id)===slot.entry,"mixed_slots_body_conflict");
      }
      return order.install(frame,{inkSequence:inventory.inkSequence,legacyVersion:inventory.legacyVersion,
        inkIds:[...ink.keys()],legacyIds:[...legacy.keys()]},next=>{
        const staged=new Map<string,Slot>(),newContent=new Set<SVGElement>();
        for(const {id,layer} of next.entries){
          const entry=(layer==="ink"?ink:legacy).get(id)!;
          check(entry?.body?.id===id&&typeof entry.hidden==="boolean"&&
            (entry.groupId===null||typeof entry.groupId==="string"&&entry.groupId.length>0&&entry.groupId.length<=128)&&
            (layer!=="ink"||!entry.hidden&&entry.groupId===null),"mixed_slots_metadata");
          const old=slots.get(id);
          if(old?.entry===entry){staged.set(id,old);continue}
          const node=old?.node??doc.createElementNS(NS,"g");
          let content:SVGElement|null=null;
          if(!entry.hidden){
            content=render(layer,entry.body,doc);
            check(content&&content.namespaceURI===NS&&content.ownerDocument===doc&&(!content.parentNode||(!old&&layer==="ink"&&pendingRoot&&content.parentNode===pendingRoot))&&
              content!==world&&content!==root&&!content.contains(world)&&!newContent.has(content),"mixed_slots_detached_content");
            newContent.add(content);
          }
          staged.set(id,{layer,entry,node,content});
        }
        // Rendering can throw; no owned DOM has changed before this boundary.
        assertOwnership();
        for(const content of newContent)check((!content.parentNode||(pendingRoot&&content.parentNode===pendingRoot))&&!content.contains(world),"mixed_slots_detached_content");
        for(const [id,slot] of slots)if(!staged.has(id))slot.node.remove();
        for(const [id,slot] of staged){
          if(slots.get(id)===slot)continue;
          slot.node.setAttribute("data-mixed-id",id);
          slot.node.setAttribute("data-mixed-layer",slot.layer);
          if(slot.entry.groupId===null)slot.node.removeAttribute("data-mixed-group");
          else slot.node.setAttribute("data-mixed-group",slot.entry.groupId);
          if(slot.entry.hidden)slot.node.setAttribute("display","none");
          else slot.node.removeAttribute("display");
          if(slot.content)slot.node.replaceChildren(slot.content);else slot.node.replaceChildren();
        }
        // Move only out-of-order nodes; unchanged geometry stays attached.
        let cursor=root.firstChild;
        for(const slot of staged.values()){
          if(slot.node===cursor)cursor=cursor.nextSibling;
          else root.insertBefore(slot.node,cursor);
        }
        slots=staged;
      });
    }finally{busy=false}
  }
  // A local cut temporarily substitutes geometry inside its exact ink slot.
  // Never alter the committed membership or accept a foreign DOM parent.
  function setInkPreview(id:string,preview:SVGGElement|null){
    check(!disposed&&!busy,"mixed_slots_unavailable");
    const slot=slots.get(id);
    check(slot&&slot.layer==="ink"&&slot.content&&slot.node.parentNode===root&&
      slot.node.firstChild===slot.content&&slot.node.childNodes.length===1+Number(!!slot.preview)&&
      (!slot.preview||slot.node.lastChild===slot.preview),"mixed_preview_slot");
    if(preview===slot.preview)return;
    if(preview)check(preview.ownerDocument===doc&&preview.namespaceURI===NS&&!preview.parentNode&&
      !preview.contains(world),"mixed_preview_detached");
    slot.preview?.remove();slot.preview=preview??undefined;
    if(preview){
      slot.content.setAttribute("display","none");slot.node.appendChild(preview);
    }else slot.content.removeAttribute("display");
  }
  // Translate the existing legacy slot in world space, outside its original
  // rotation/content transform. Do not rebuild its HTML or move its z-slot.
  function setObjectOffset(id:string,dx:number,dy:number){
    check(!disposed&&!busy&&Number.isFinite(dx)&&Number.isFinite(dy),"mixed_pose_unavailable");
    const slot=slots.get(id);
    check(slot&&slot.layer==="legacy"&&!slot.entry.hidden&&slot.entry.groupId===null&&
      slot.content&&slot.node.parentNode===root,"mixed_pose_slot");
    slot.node.setAttribute("data-mixed-motion","true");
    if(dx===0&&dy===0)slot.node.removeAttribute("transform");
    else slot.node.setAttribute("transform","translate("+dx+" "+dy+")");
  }
  return {reconcile,get:order.get,setInkPreview,setObjectOffset,dispose(){
    if(disposed)return;
    check(!busy,"mixed_slots_unavailable");disposed=true;root.remove();pendingRoot?.remove();slots.clear();
  }};
}
