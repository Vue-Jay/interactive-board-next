import {memo} from "react";
import {isInkItem,type Item} from "./boardModel";

const MARKER_LIMIT=400;

/** The caller already supplies visible objects in board z-order. Stop after
 * the visible marker cap; ink and later objects are irrelevant to this SVG. */
export function collectMinimapObjects(visible:readonly Item[]):Item[]{
  const objects:Item[]=[];
  for(const item of visible){
    if(isInkItem(item))continue;
    objects.push(item);
    if(objects.length===MARKER_LIMIT)break;
  }
  return objects;
}

type Props={objects:readonly Item[];selectedIds:ReadonlySet<string>};

/** Only card geometry and marker selection affect the navigator, never
 * embedded handwriting, text, media source bytes or the board camera.
 * Keep the exact existing rect DOM, order and pointer behavior. */
export const BoardMinimapMarkers=memo(function BoardMinimapMarkers({objects,selectedIds}:Props){
  return <>{objects.map(item=><rect
    key={item.id}
    className={`minimap-item ${selectedIds.has(item.id) ? "selected" : ""}`}
    x={item.x} y={item.y} width={Math.max(0,item.width)} height={Math.max(0,item.height)}
    transform={item.rotation ? `rotate(${item.rotation} ${item.x + item.width / 2} ${item.y + item.height / 2})` : undefined}
    vectorEffect="non-scaling-stroke"
  />)}</>;
},(previous,next)=>{
  if(previous.objects===next.objects&&previous.selectedIds===next.selectedIds)return true;
  if(previous.objects.length!==next.objects.length)return false;
  for(let i=0;i<previous.objects.length;i++){
    const a=previous.objects[i],b=next.objects[i];
    if(a!==b&&(a.id!==b.id||a.x!==b.x||a.y!==b.y||a.width!==b.width||a.height!==b.height||a.rotation!==b.rotation))return false;
    if(previous.selectedIds.has(a.id)!==next.selectedIds.has(b.id))return false;
  }
  return true;
});
