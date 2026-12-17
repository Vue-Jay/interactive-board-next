import type {Item} from "./boardModel";

// A live slot belongs to a particular immutable projection, not to an ID
// (undo, reconnect or a finished stroke can reuse that ID). No metadata is
// written to the document, clipboard, history or journal.
const live=new WeakSet<Item>();
export const isLiveSlot=(item:Item)=>live.has(item);

function createTail(){
  let ids:readonly string[]=[];
  const listeners=new Set<()=>void>();
  return {
    subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    getSnapshot:()=>ids,
    set(next:string[]){
      if(next.length===ids.length&&next.every((id,i)=>id===ids[i]))return;
      ids=next;
      for(const listener of listeners)listener();
    }
  };
}
const tails=new WeakMap<Item[],ReturnType<typeof createTail>>();
export const liveTailFor=(items:Item[])=>tails.get(items);

// Called only after the authority projection has ordered both the committed
// entries and this writer's own pending entries. A new trailing stroke needs
// no board/minimap/raster invalidation. An interleaved stroke stays at its
// actual slot. Changing the prefix publishes a NEW tail with it, so React
// replaces the old SVG and installs the final canvas in the very same commit.
export function splitLiveFrame(painted:Item[],previous:Item[]|null,active:ReadonlySet<string>){
  let end=painted.length;
  while(end&&active.has(painted[end-1].id))end--;
  // Keep the first slot on empty boards to dismiss the welcome card.
  if(end===0&&painted.length)end=1;
  let same=previous!==null&&end===previous.length;
  for(let i=0;i<end;i++){
    const item=painted[i];
    if(active.has(item.id))live.add(item);
    if(same&&item!==previous![i])same=false;
  }
  const prefix=same?previous!:end===painted.length?painted:painted.slice(0,end);
  let tail=tails.get(prefix);
  if(!tail){tail=createTail();tails.set(prefix,tail)}
  tail.set(painted.slice(end).map(item=>item.id));
  return prefix;
}

// Feed a display-rate tip along confirmed segments, including the corners
// of coalesced packets. The intermediate coordinate exists only in the SVG.
// At most one packet is staged: the next arrival, a finish or a missed
// deadline drains the exact original samples before progressing.
type XY=readonly [number,number];
export function createInkPlayback(commit:(p:XY)=>void){
  let queue:XY[]=[],at=0,base:XY|undefined;
  let received:number|undefined,start=0,duration=0,recentGap=0;
  function take(){base=queue[at++];commit(base)}
  function reset(){queue=[];at=0;base=undefined;received=undefined;recentGap=0}
  function feed(points:XY[],time:number,smooth:boolean){
    while(at<queue.length)take();
    const gap=received===undefined?0:time-received;
    received=time;
    queue=points;at=0;start=time;
    // Two batches can arrive together after a delayed packet. A near-zero
    // gap then gives a poor estimate for the next arrival. Keep a short
    // memory of the spacing, bounded to about three frames of playback.
    // A finish, snapshot, local pen or long pause never waits for it.
    recentGap=smooth&&base&&gap>=0&&gap<180?
      Math.min(66,Math.max(gap,recentGap*.75+gap*.25)):0;
    duration=recentGap>18?recentGap-12:0;
  }
  function sample(time:number,finish=false):XY|undefined{
    if(!queue.length)return;
    const through=finish||!duration||time-start>=duration-1?queue.length:
      queue.length*(12+Math.max(0,time-start))/(12+duration);
    while(at<Math.floor(through))take();
    if(at===queue.length){queue=[];at=0;return}
    const a=base!,b=queue[at],t=through-at;
    return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  }
  return {feed,sample,reset,busy:()=>queue.length>0};
}

// A local partial erasure replaces the source at its current depth. The
// preview cannot reorder other objects or grant admission. Drop it when
// the authoritative frame has already replaced that source.
type Order=import("./inkVNextMixedLiveOrder").MixedOrderFrame;
export function previewCuts(order:Order,cuts:ReadonlyMap<string,readonly string[]>):Order{
  if(!cuts.size)return order;
  let changed=false;
  const entries:Order["entries"][number][]=[];
  for(const entry of order.entries){
    const children=entry.layer==="ink"&&cuts.get(entry.id);
    if(!children)entries.push(entry);
    else{
      changed=true;
      for(const id of children)entries.push({id,layer:"ink"});
    }
  }
  return changed?{...order,entries}:order;
}
