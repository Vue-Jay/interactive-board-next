import type {Item} from "../../../src/boardModel";
import type {MixedOrderFrame} from "../../../src/inkVNextMixedLiveOrder";
import type {ConfirmedObjectPose,ConfirmedStroke} from "../../../src/inkVNextStore";
import {projectAuthorityStroke} from "./boardAppAuthorityProjection";
import {projectNativeConnectors} from "../../../src/boardConnectorProjection";

type View={
  pose:(key:string)=>ConfirmedObjectPose|undefined;
  stroke:(key:string)=>ConfirmedStroke|undefined;
  confirmed:(key:string)=>ConfirmedStroke|undefined;
  pending:(key:string)=>ConfirmedStroke|undefined;
  ids:()=>readonly string[];
};

// A frame owns immutable BoardApp items. Only membership/order changes and
// snapshots rebuild the index. A point append needs one lookup and at most
// one shallow array copy, even with thousands of unrelated lesson objects.
export function createAuthorityFrame(frozen:ReadonlyMap<string,Item>){
  const cache=new WeakMap<ConfirmedObjectPose|ConfirmedStroke,Item>();
  const previews=new Set<string>(),dirty=new Set<string>();
  let order:MixedOrderFrame["entries"]|undefined;
  let slots=new Map<string,number>(),raw:Item[]=[],display:Item[]=[];
  let rebuild=true;
  function reset(){
    order=undefined;rebuild=true;previews.clear();dirty.clear();slots.clear();raw=[];display=[];
  }
  function change(keys:ReadonlySet<string>,snapshot:boolean){
    if(snapshot)rebuild=true;
    if(!rebuild)for(const id of keys)dirty.add(id);
  }
  function item(id:string,view:View){
    const pose=view.pose(id);
    if(pose){
      if(pose.body?.hidden)return;
      const cached=cache.get(pose);
      if(cached)return cached;
      const source=pose.body??frozen.get(id);
      if(!source)throw Error("imported_pose_missing");
      const next={...source,id,x:pose.x,y:pose.y} as Item;
      cache.set(pose,next);
      return next;
    }
    if(frozen.has(id))throw Error("imported_pose_missing");
    const stroke=view.stroke(id);
    if(!stroke)return;
    const cached=cache.get(stroke);
    if(cached)return cached;
    const next=projectAuthorityStroke(stroke);
    cache.set(stroke,next);
    return next;
  }
  function paint(frame:MixedOrderFrame,view:View){
    if(!rebuild&&order===frame.entries){
      let next=raw,objects=false;
      for(const id of dirty){
        const index=slots.get(id),value=item(id,view);
        if(index===undefined||!value){rebuild=true;break}
        if(raw[index]===value)continue;
        if(next===raw)next=raw.slice();
        next[index]=value;
        if(value.kind!=="pen"&&value.kind!=="marker")objects=true;
      }
      if(!rebuild){
        if(next!==raw){
          if(objects)display=projectNativeConnectors(next);
          else if(display===raw)display=next;
          else{
            display=display.slice();
            for(const id of dirty){const i=slots.get(id)!;if(raw[i]!==next[i])display[i]=next[i]}
          }
          raw=next;
        }
        dirty.clear();
        return display;
      }
    }
    const ordered=new Set(frame.entries.map(e=>e.id));
    // Keep an optimistic identity across its echo until server order arrives.
    // Never append an unrelated confirmed stroke in guessed stacking order.
    for(const id of previews)if(ordered.has(id)||!view.stroke(id))previews.delete(id);
    for(const id of view.ids())if(!ordered.has(id)&&(!view.confirmed(id)||view.pending(id)))previews.add(id);
    const items:Item[]=[],indices=new Map<string,number>();
    function add(id:string){
      const value=item(id,view);
      if(value){indices.set(id,items.length);items.push(value)}
    }
    for(const entry of frame.entries)add(entry.id);
    for(const id of previews)add(id);
    const projected=projectNativeConnectors(items);
    order=frame.entries;raw=items;display=projected;slots=indices;
    rebuild=false;dirty.clear();
    return display;
  }
  return {change,paint,reset};
}
