import type { Item } from "./boardModel";
import {inkRasterBounds} from "./inkSpatialIndex";

export type InkDirtyBounds={left:number;top:number;right:number;bottom:number};
export function changedInkBounds(before:Item|undefined,after:Item|undefined,zoom:number):InkDirtyBounds|null{
  if(before===after)return null;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  const include=(x:number,y:number,pad:number)=>{
    left=Math.min(left,x-pad);top=Math.min(top,y-pad);
    right=Math.max(right,x+pad);bottom=Math.max(bottom,y+pad);
  };
  const full=(item:Item|undefined)=>{
    if(!item||item.hidden)return;
    const pad=3/zoom,bounds=inkRasterBounds(item);
    include(bounds.left,bounds.top,pad);include(bounds.right,bounds.bottom,pad);
  };
  // Compare world coordinates, not bounding-box-relative points: expanding a
  // stroke towards the left can translate every saved local coordinate.
  // The predecessor point is included for the old/new round cap and join.
  if(before&&after&&before.inkMasks===after.inkMasks&&before.id===after.id&&!before.hidden&&!after.hidden&&
    !before.rotation&&!after.rotation&&before.kind===after.kind&&
    before.color===after.color&&before.weight===after.weight&&
    before.points?.length&&after.points?.length){
    const a=before.points,b=after.points;
    let prefix=0;
    while(prefix<Math.min(a.length,b.length)&&
      Math.abs(before.x+a[prefix].x-after.x-b[prefix].x)<1e-8&&
      Math.abs(before.y+a[prefix].y-after.y-b[prefix].y)<1e-8)prefix++;
    if(prefix===a.length&&prefix===b.length)return null;
    const pad=(after.weight??3)/2+3/zoom;
    for(let i=Math.max(0,prefix-1);i<a.length;i++)include(before.x+a[i].x,before.y+a[i].y,pad);
    for(let i=Math.max(0,prefix-1);i<b.length;i++)include(after.x+b[i].x,after.y+b[i].y,pad);
  }else{full(before);full(after)}
  return Number.isFinite(left)?{left,top,right,bottom}:null;
}


/** null means identical pixels; "full" means common z-order changed.
 * Normal checkpoint/append/truncate needs no ID maps or order arrays.
 * General erase/insert/reorder compares common IDs in a single pass. */
export function inkRunDirtyBounds(before:readonly Item[],after:readonly Item[],zoom:number):InkDirtyBounds|null|"full"{
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  const include=(a:Item|undefined,b:Item|undefined)=>{
    if(a===b)return;
    const dirty=changedInkBounds(a,b,zoom);
    if(!dirty)return;
    left=Math.min(left,dirty.left);top=Math.min(top,dirty.top);
    right=Math.max(right,dirty.right);bottom=Math.max(bottom,dirty.bottom);
  };
  const sharedLength=Math.min(before.length,after.length);
  let aligned=true;
  for(let i=0;i<sharedLength;i++){
    if(before[i]===after[i])continue;
    if(before[i].id!==after[i].id){aligned=false;break;}
  }
  if(aligned){
    for(let i=0;i<sharedLength;i++)include(before[i],after[i]);
    for(let i=sharedLength;i<before.length;i++)include(before[i],undefined);
    for(let i=sharedLength;i<after.length;i++)include(undefined,after[i]);
  }else{
    const old=new Map<string,Item>(),next=new Map<string,Item>();
    for(const item of before)old.set(item.id,item);
    for(const item of after)next.set(item.id,item);
    let cursor=0;
    for(const item of after){
      if(!old.has(item.id))continue;
      while(cursor<before.length&&!next.has(before[cursor].id))cursor++;
      if(before[cursor]?.id!==item.id)return "full";
      cursor++;
    }
    for(const item of before)include(item,next.get(item.id));
    for(const item of after)if(!old.has(item.id))include(undefined,item);
  }
  return Number.isFinite(left)?{left,top,right,bottom}:null;
}
