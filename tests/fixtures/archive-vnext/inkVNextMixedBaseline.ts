/** Read-only client adapter for an authenticated frozen mixed baseline.
 * No production route, gesture surface or second writer is mounted here.
 */
import {decodeFrozenMixedOrder} from "./inkVNextMixedOrder";
import {createConfirmedInkStore} from "../../../src/inkVNextStore";
import {createFrozenInkNode} from "./inkVNextRenderer";
const NS="http://www.w3.org/2000/svg";
type LegacyRenderer=(item:Readonly<Record<string,unknown>>,document:Document)=>SVGElement;
export function mountFrozenMixedBaseline(world:SVGGElement,initial:unknown,renderLegacy:LegacyRenderer){
  if(world.childNodes.length)throw new Error("mixed_renderer_requires_empty_group");
  const doc=world.ownerDocument;
  let owned:SVGGElement|null=null,disposed=false,building=false;
  let version=0,digest="";
  function replace(value:unknown){
    if(disposed||building)throw new Error("mixed_renderer_unavailable");
    building=true;
    try{
      const baseline=decodeFrozenMixedOrder(value);
      if(baseline.sourceVersion<version||baseline.sourceVersion===version&&baseline.sourceDigest!==digest)
        throw new Error("mixed_source_regressed");
      const store=createConfirmedInkStore();
      const ink=baseline.entries.filter(e=>e.layer==="ink");
      store.apply({type:"snapshot_begin",sequence:1,stroke_count:ink.length});
      for(const entry of ink){
        const {points,...stroke}=entry.body;
        const path=points as unknown[];
        for(let offset=0;offset<path.length;offset+=200){
          const record={id:entry.id,offset,points:path.slice(offset,offset+200),
            ...(offset===0?{stroke:{...stroke,count:path.length}}:{})};
          store.apply({type:"snapshot_part",sequence:1,records:[record]});
        }
      }
      store.apply({type:"snapshot_end",sequence:1});
      // No DOM changes until both decoding and all renderer callbacks succeed.
      // Shared stroke node construction uses the same segmented SVG geometry
      // as streaming ink, without subscribing to any live session.
      const next=doc.createElementNS(NS,"g");
      next.setAttribute("data-frozen-mixed-baseline","true");
      next.setAttribute("pointer-events","none");
      for(const entry of baseline.entries){
        const slot=doc.createElementNS(NS,"g");
        slot.setAttribute("data-mixed-id",entry.id);
        slot.setAttribute("data-mixed-layer",entry.layer);
        if(entry.groupId!==null)slot.setAttribute("data-mixed-group",entry.groupId);
        if(entry.hidden){
          // Do not invoke the renderer or expose hidden geometry in the DOM.
          slot.setAttribute("display","none");
        }else{
          const node=entry.layer==="ink"?createFrozenInkNode(doc,store.get(entry.id)!):renderLegacy(entry.body,doc);
          if(!node||node.namespaceURI!==NS||node.ownerDocument!==doc||node.parentNode)
            throw new Error("mixed_renderer_requires_detached_svg");
          slot.appendChild(node);
        }
        next.appendChild(slot);
      }
      if(disposed||world.childNodes.length!==Number(!!owned)||owned&&world.firstChild!==owned)
        throw new Error("mixed_renderer_ownership_changed");
      world.replaceChildren(next);
      owned=next;version=baseline.sourceVersion;digest=baseline.sourceDigest;
      return {sourceVersion:version,sourceDigest:digest,entries:baseline.entries.length,ink:ink.length};
    }finally{building=false}
  }
  replace(initial);
  return {replace,dispose(){
    if(disposed)return;
    disposed=true;owned?.remove();owned=null;
  }};
}
