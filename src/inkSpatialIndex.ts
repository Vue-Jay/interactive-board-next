import type { Item } from "./boardModel";

/** Spatial lookup for immutable ink batches. The Canvas renderer previously
 * tested every stroke on every new viewport tile, even if only a few occupied
 * the tile. Intervals are sorted by left edge with a prefix maximum right edge
 * to stop searching once no earlier stroke can intersect the viewport.
 * Output is restored to original z-order before drawing.
 */
type InkSpan={
  item:Item; order:number; left:number; right:number; top:number; bottom:number;
};
export type InkSpatialIndex={
  spans:InkSpan[];
  maxRightPrefix:number[];
  longSpans:InkSpan[];
};

/** World-space raster extent, including round caps after rotation about
 * the same center as Canvas and the DOM renderer. Ordinary ink stays on
 * the cheap axis-aligned path. */
export function inkRasterBounds(item:Item){
  const pad=(item.weight??3)/2;
  if(!item.rotation)return {left:item.x-pad,right:item.x+item.width+pad,top:item.y-pad,bottom:item.y+item.height+pad};
  const angle=item.rotation*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
  const cx=item.x+item.width/2,cy=item.y+item.height/2;
  const rx=(item.width*c+item.height*s)/2+pad,ry=(item.width*s+item.height*c)/2+pad;
  return {left:cx-rx,right:cx+rx,top:cy-ry,bottom:cy+ry};
}
export function inkRunBounds(strokes:readonly Item[]){
  if(!strokes.length)return null;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const item of strokes){
    // Avoid allocating a separate extent for every ordinary stroke on
    // every pointer frame; only a rotated stroke needs the transform.
    if(!item.rotation){
      const pad=(item.weight??3)/2;
      left=Math.min(left,item.x-pad);top=Math.min(top,item.y-pad);
      right=Math.max(right,item.x+item.width+pad);bottom=Math.max(bottom,item.y+item.height+pad);
    }else{
      const bounds=inkRasterBounds(item);
      left=Math.min(left,bounds.left);top=Math.min(top,bounds.top);
      right=Math.max(right,bounds.right);bottom=Math.max(bottom,bounds.bottom);
    }
  }
  return {x:left,y:top,width:right-left,height:bottom-top};
}
const spanOrder=(a:InkSpan,b:InkSpan)=>a.left-b.left||a.order-b.order;
function inkSpan(item:Item,order:number):InkSpan|null{
  if(item.hidden||!item.points?.length)return null;
  return {item,order,...inkRasterBounds(item)};
}
const isLong=(span:InkSpan)=>span.right-span.left>2048;
function finishIndex(spans:InkSpan[],longSpans:InkSpan[]):InkSpatialIndex{
  let furthest=-Infinity;
  const maxRightPrefix=spans.map(span=>furthest=Math.max(furthest,span.right));
  return {spans,maxRightPrefix,longSpans};
}
export function indexInkStrokes(strokes:readonly Item[]):InkSpatialIndex{
  const spans:InkSpan[]=[],longSpans:InkSpan[]=[];
  strokes.forEach((item,order)=>{
    const span=inkSpan(item,order);
    if(span)(isLong(span)?longSpans:spans).push(span);
  });
  // Very long intervals stay separate so they cannot pin the prefix maximum.
  spans.sort(spanOrder);
  return finishIndex(spans,longSpans);
}

/** A local cut commonly replaces an early stroke with two fragments.
 * Thousands of unchanged suffix strokes then move one z-order slot, although
 * their bounds and relative ordering have not changed. Reuse both matching
 * ends of the old index instead of rebuilding/sorting every span. */
function updateShiftedInkIndex(previous:InkSpatialIndex,before:readonly Item[],after:readonly Item[],maxChanges:number):InkSpatialIndex{
  let prefix=0;
  while(prefix<before.length&&prefix<after.length&&before[prefix]===after[prefix])prefix++;
  let oldEnd=before.length,newEnd=after.length;
  while(oldEnd>prefix&&newEnd>prefix&&before[oldEnd-1]===after[newEnd-1]){oldEnd--;newEnd--;}
  if(oldEnd-prefix>maxChanges||newEnd-prefix>maxChanges)return indexInkStrokes(after);
  const shift=newEnd-oldEnd;
  const kept=(span:InkSpan):InkSpan|null=>{
    if(span.order<prefix)return span;
    if(span.order<oldEnd)return null;
    return shift?{...span,order:span.order+shift}:span;
  };
  const added:InkSpan[]=[],longSpans:InkSpan[]=[];
  for(let order=prefix;order<newEnd;order++){
    const span=inkSpan(after[order],order);
    if(span)(isLong(span)?longSpans:added).push(span);
  }
  for(const old of previous.longSpans){const span=kept(old);if(span)longSpans.push(span);}
  longSpans.sort((a,b)=>a.order-b.order);
  added.sort(spanOrder);
  const spans:InkSpan[]=[];
  let cursor=0;
  for(const old of previous.spans){
    const span=kept(old);if(!span)continue;
    while(cursor<added.length&&spanOrder(added[cursor],span)<0)spans.push(added[cursor++]);
    spans.push(span);
  }
  while(cursor<added.length)spans.push(added[cursor++]);
  return finishIndex(spans,longSpans);
}

/** Successive committed ink runs usually replace one growing stroke or append
 * a handful of strokes. Reuse unchanged spans at their exact z-order slot,
 * or across a small contiguous insertion/removal that shifts their slots.
 * Large reorder/erase/import changes take the established full-build path.
 * Never mutate the previous committed index, including during React effects.
 */
export function updateInkSpatialIndex(previous:InkSpatialIndex,before:readonly Item[],after:readonly Item[]):InkSpatialIndex{
  if(before===after)return previous;
  const maxChanges=64;
  if(Math.abs(before.length-after.length)>maxChanges)return indexInkStrokes(after);
  const changed:number[]=[];
  for(let i=0;i<after.length;i++){
    if(before[i]===after[i])continue;
    changed.push(i);
    if(changed.length>maxChanges)return updateShiftedInkIndex(previous,before,after,maxChanges);
  }
  if(!changed.length&&before.length===after.length)return previous;
  const added:InkSpan[]=[],longSpans:InkSpan[]=[];
  for(const order of changed){
    const span=inkSpan(after[order],order);
    if(span)(isLong(span)?longSpans:added).push(span);
  }
  // Old positions beyond after.length and replaced/moved identities are gone.
  const survives=(span:InkSpan)=>after[span.order]===span.item;
  for(const span of previous.longSpans)if(survives(span))longSpans.push(span);
  // Long spans are queried independently; draw order is always restored by
  // queryInkStrokes. Keep the same canonical ordering as a full index.
  longSpans.sort((a,b)=>a.order-b.order);
  added.sort(spanOrder);
  const spans:InkSpan[]=[];
  let cursor=0;
  for(const span of previous.spans){
    if(!survives(span))continue;
    while(cursor<added.length&&spanOrder(added[cursor],span)<0)spans.push(added[cursor++]);
    spans.push(span);
  }
  while(cursor<added.length)spans.push(added[cursor++]);
  return finishIndex(spans,longSpans);
}

/** Same inclusion semantics as the previous Canvas bounding-box checks.
 * A candidate may still be rejected by Canvas' own pixel clip. */
export function queryInkStrokes(index:InkSpatialIndex,left:number,top:number,
  right:number,bottom:number):Item[]{
  if(right<=left||bottom<=top)return [];
  const {spans,maxRightPrefix,longSpans}=index;
  let lo=0,hi=spans.length;
  // First interval whose left edge exceeds the visible right boundary.
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(spans[mid].left<=right)lo=mid+1;
    else hi=mid;
  }
  const hits:InkSpan[]=[];
  for(let i=lo-1;i>=0&&maxRightPrefix[i]>=left;i--){
    const span=spans[i];
    if(span.right<left||span.bottom<top||span.top>bottom)continue;
    hits.push(span);
  }
  for(const span of longSpans){
    if(span.left>right||span.right<left||span.bottom<top||span.top>bottom)continue;
    hits.push(span);
  }
  hits.sort((a,b)=>a.order-b.order);
  return hits.map(hit=>hit.item);
}
