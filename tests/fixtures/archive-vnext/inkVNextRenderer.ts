/**
 * Experimental imperative renderer. Owns ONE SVG world group; not an overlay
 * on the legacy drawing. Coordinates are raw world points, not screen pixels.
 * Stable group per logical stroke, bounded mutable tail, sealed path segments.
 */
import {rawInkPoints} from "../../../src/inkVNextStore";
import {sameMasks,type InkMask} from "../../../src/inkAreaMask";
import type {ConfirmedInkStore,ConfirmedStroke,InkChunk,InkPoint} from "../../../src/inkVNextStore";
const NS="http://www.w3.org/2000/svg";
export const RENDER_SEGMENT_POINTS=128;
type Clock={request:(cb:()=>void)=>number;cancel:(id:number)=>void};
const defaultClock:Clock={request:cb=>requestAnimationFrame(cb),cancel:id=>cancelAnimationFrame(id)};
type NodeState={
  group:SVGGElement;path:SVGPathElement;commands:string[];previous:InkPoint|null;
  tail:InkChunk|null;count:number;style:string;transform:string;maskId:string;masks?:readonly InkMask[];defs?:SVGDefsElement;
};
function create<K extends keyof SVGElementTagNameMap>(doc:Document,name:K):SVGElementTagNameMap[K]{
  return doc.createElementNS(NS,name);
}
function coordinate(p:InkPoint){return p[0]+" "+p[1]}
function newPath(doc:Document,group:SVGGElement){
  const path=create(doc,"path");
  group.appendChild(path);
  return path;
}
let maskSerial=0;
function makeState(doc:Document,key:string):NodeState{
  const group=create(doc,"g");
  group.setAttribute("data-ink-id",key);
  group.setAttribute("fill","none");
  group.setAttribute("stroke-linecap","round");
  group.setAttribute("stroke-linejoin","round");
  return {group,path:newPath(doc,group),commands:[],previous:null,tail:null,count:0,style:"",transform:"",maskId:"vnext-area-mask-"+(++maskSerial)};
}
function flushTail(state:NodeState){
  if(state.commands.length===1){
    // SVG's zero-length segment with round caps paints a real pen dot.
    state.path.setAttribute("d",state.commands[0]+" L"+coordinate(state.previous!));
  }else if(state.commands.length)state.path.setAttribute("d",state.commands.join(" "));
}
function appendPoint(doc:Document,state:NodeState,p:InkPoint){
  if(state.commands.length>=RENDER_SEGMENT_POINTS){
    flushTail(state);
    state.path=newPath(doc,state.group);
    state.commands=["M"+coordinate(state.previous!)];
  }
  state.commands.push((state.commands.length?"L":"M")+coordinate(p));
  state.previous=p;
  state.count++;
}
function syncMask(doc:Document,state:NodeState,s:ConfirmedStroke){
  state.defs?.remove();state.defs=undefined;state.masks=s.masks;
  if(!s.masks?.length){state.group.removeAttribute("mask");return}
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  for(const [x,y] of rawInkPoints(s)){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
  const pad=s.weight/2+2;l-=pad;t-=pad;r+=pad;b+=pad;
  const defs=create(doc,"defs"),mask=create(doc,"mask"),rect=create(doc,"rect");
  const attr=(node:SVGElement,values:Record<string,string|number>)=>{for(const [k,v] of Object.entries(values))node.setAttribute(k,String(v))};
  attr(mask,{id:state.maskId,maskUnits:"userSpaceOnUse",x:l,y:t,width:r-l,height:b-t});
  attr(rect,{x:l,y:t,width:r-l,height:b-t,fill:"white",stroke:"none"});mask.appendChild(rect);
  for(const [x,y,u,v,radius] of s.masks){
    if(x===u&&y===v){const dot=create(doc,"circle");attr(dot,{cx:x,cy:y,r:radius,fill:"black",stroke:"none"});mask.appendChild(dot)}
    else{const line=create(doc,"line");attr(line,{x1:x,y1:y,x2:u,y2:v,stroke:"black","stroke-width":2*radius,"stroke-linecap":"round"});mask.appendChild(line)}
  }
  defs.appendChild(mask);state.group.appendChild(defs);state.defs=defs;state.group.setAttribute("mask","url(#"+state.maskId+")");
}
function syncStroke(doc:Document,state:NodeState,s:ConfirmedStroke){
  const style=s.kind+":"+s.color+":"+s.weight;
  if(state.style!==style){
    state.group.setAttribute("stroke",s.color);
    state.group.setAttribute("stroke-width",String(s.weight));
    // Composite the entire logical stroke once. Overlapping round segment
    // caps must not double-darken a translucent marker at every boundary.
    state.group.setAttribute("opacity",s.kind==="marker"?"0.32":"1");
    state.style=style;
  }
  const transform="translate("+coordinate(s.translation)+") rotate("+s.rotation/1000+")";
  if(state.transform!==transform){
    state.group.setAttribute("transform",transform);
    state.transform=transform;
  }
  if(state.tail===s.tail){if(!sameMasks(state.masks,s.masks))syncMask(doc,state,s);return}
  // Find only the unseen immutable chunks. Existing paths are never visited
  // on the append fast path. Snapshot replacement may break prefix identity.
  const chunks:InkChunk[]=[];
  let cursor:InkChunk|null=s.tail;
  while(cursor&&cursor!==state.tail){chunks.push(cursor);cursor=cursor.previous}
  if(cursor!==state.tail||s.count<state.count){
    state.group.replaceChildren();
    state.path=newPath(doc,state.group);
    state.commands=[];state.previous=null;state.tail=null;state.count=0;
    chunks.length=0;
    for(cursor=s.tail;cursor;cursor=cursor.previous)chunks.push(cursor);
  }
  for(let i=chunks.length-1;i>=0;i--)for(const p of chunks[i].points)appendPoint(doc,state,p);
  flushTail(state);
  state.tail=s.tail;
  if(s.masks?.length||state.masks?.length)syncMask(doc,state,s);
}
/** Build one detached stroke node for the offline mixed baseline adapter.
 * Reuse the exact streaming SVG path construction, with no live subscription.
 */
export function createFrozenInkNode(doc:Document,stroke:ConfirmedStroke):SVGGElement{
  const state=makeState(doc,stroke.id);
  syncStroke(doc,state,stroke);
  return state.group;
}
/** One independently owned segmented node; mixed order owns its placement. */
export function createStreamingInkNode(doc:Document,stroke:ConfirmedStroke){
  const state=makeState(doc,stroke.id),id=stroke.id;
  syncStroke(doc,state,stroke);
  return {node:state.group,update(next:ConfirmedStroke){
    if(next.id!==id)throw new Error("ink_renderer_identity");
    syncStroke(doc,state,next);
  }};
}
/** Mount into an otherwise empty dedicated SVG world group. All DOM updates
 * happen synchronously within one animation-frame callback; no React root
 * rerender, no intermediate group state between paints, no expiration timer.
 * Z order is currently the insertion order of this ink-only store.
 */
export function mountInkRenderer(world:SVGGElement,store:Pick<ConfirmedInkStore,"get"|"getIds"|"subscribeChanges">,clock:Clock=defaultClock){
  if(world.childNodes.length)throw new Error("ink_renderer_requires_empty_group");
  const doc=world.ownerDocument;
  const nodes=new Map<string,NodeState>();
  const dirty=new Set<string>(store.getIds());
  let reorder=true,scheduled:number|undefined,disposed=false;
  let frames=0,updates=0;
  function flush(){
    scheduled=undefined;
    if(disposed)return;
    // Snapshot means the complete visible projection was replaced. Its dirty
    // hints may omit optimistic fragments removed during conflict handling.
    // Reconcile both the owned nodes and current IDs once, only on snapshots.
    const order=reorder?store.getIds():null;
    if(order){
      for(const key of nodes.keys())dirty.add(key);
      for(const key of order)dirty.add(key);
    }
    const keys=[...dirty];dirty.clear();
    for(const key of keys){
      const stroke=store.get(key);
      let node=nodes.get(key);
      if(!stroke){
        if(node){node.group.remove();nodes.delete(key)}
        continue;
      }
      if(!node){
        node=makeState(doc,key);nodes.set(key,node);world.appendChild(node.group);
      }
      syncStroke(doc,node,stroke);updates++;
    }
    if(order){
      // A replacement snapshot may have a different authoritative order.
      // Move only during replacement/initial mount, not on normal appends.
      for(const key of order){
        const node=nodes.get(key);
        if(node)world.appendChild(node.group);
      }
      reorder=false;
    }
    frames++;
  }
  function schedule(){
    if(!disposed&&scheduled===undefined)scheduled=clock.request(flush);
  }
  const unsubscribe=store.subscribeChanges((keys,snapshot)=>{
    for(const key of keys)dirty.add(key);
    reorder ||= snapshot;
    if(dirty.size||reorder)schedule();
  });
  schedule();
  return {
    setCamera(x:number,y:number,zoom:number){
      if(disposed)return;
      if(![x,y,zoom].every(Number.isFinite)||zoom<=0)throw new Error("invalid_camera");
      world.setAttribute("transform","translate("+x+" "+y+") scale("+zoom+")");
    },
    metrics:()=>({frames,updates,strokes:nodes.size}),
    dispose(){
      if(disposed)return;
      disposed=true;unsubscribe();
      if(scheduled!==undefined)clock.cancel(scheduled);
      dirty.clear();
      for(const node of nodes.values())node.group.remove();
      nodes.clear();
    },
  };
}

