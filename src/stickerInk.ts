import { simplifyStrokePath, stroke, type Item, type Point, type StickerInk } from "./boardModel";
import { eraseInkAlongPath, type EraserMode } from "./inkEraser";

/** Undo the object's rotation before converting to sticker-local coordinates. */
export function stickerLocalPoint(item: Item, p: Point): Point {
  const dx=p.x-item.x-item.width/2, dy=p.y-item.y-item.height/2;
  const angle=-(item.rotation??0)*Math.PI/180, c=Math.cos(angle), s=Math.sin(angle);
  return {x:dx*c-dy*s+item.width/2,y:dx*s+dy*c+item.height/2};
}

export function stickerAt(items: readonly Item[], p: Point): Item | undefined {
  // Ink itself doesn't prevent drawing on the underlying card. Other opaque
  // objects above a card do, and frames are transparent background containers.
  for(let i=items.length-1;i>=0;i--){
    const item=items[i];
    if(item.hidden||["pen","marker","frame","connector"].includes(item.kind))continue;
    const local=stickerLocalPoint(item,p);
    if(local.x>=0&&local.x<=item.width&&local.y>=0&&local.y<=item.height)
      return item.kind==="sticky"?item:undefined;
  }
}

export function makeStickerInk(item: Item, ink: Omit<StickerInk,"points">, path: readonly Point[], zoom: number, alreadySimplified=false): StickerInk {
  return {...ink,weight:ink.weight/Math.min(item.width,item.height),
    points:(alreadySimplified?path:simplifyStrokePath(path,zoom)).map(p=>{
      const local=stickerLocalPoint(item,p);
      return {x:local.x/item.width,y:local.y/item.height};
    })};
}

export function stickerInkPixels(item: Item, ink: StickerInk) {
  return {weight:ink.weight*Math.min(item.width,item.height),
    points:ink.points.map(p=>({x:p.x*item.width,y:p.y*item.height}))};
}

// Sticker strokes and their point arrays are immutable snapshots. Keep only
// one size variant per stroke (weak keys cannot keep removed/undone strokes
// alive). The SVG geometry is independent of the card's position/rotation:
// its enclosing board object already owns the world transform.
type StickerSvgGeometry={kind:"dot";cx:number;cy:number;weight:number}|{kind:"line";points:string;weight:number};
const stickerSvgCache=new WeakMap<StickerInk,{width:number;height:number;geometry:StickerSvgGeometry}>();
export function stickerInkSvgGeometry(width:number,height:number,ink:StickerInk):StickerSvgGeometry {
  const cached=stickerSvgCache.get(ink);
  if(cached&&cached.width===width&&cached.height===height)return cached.geometry;
  const weight=ink.weight*Math.min(width,height);
  const geometry:StickerSvgGeometry=ink.points.length===1
    ?{kind:"dot",cx:ink.points[0].x*width,cy:ink.points[0].y*height,weight}
    :{kind:"line",points:ink.points.map(p=>`${p.x*width},${p.y*height}`).join(" "),weight};
  stickerSvgCache.set(ink,{width,height,geometry});
  return geometry;
}

// Erasing used to allocate and simplify EVERY historical line on EACH sweep
// in the card, even when the line was outside the swept segment. The old
// conversion is deterministic and read-only; preserve its exact semantics.
const stickerEraserCache=new WeakMap<StickerInk,{width:number;height:number;item:Item}>();
function stickerEraserStroke(item:Item,ink:StickerInk):Item{
  const {width,height}=item,cached=stickerEraserCache.get(ink);
  if(cached&&cached.width===width&&cached.height===height)return cached.item;
  const pixels=stickerInkPixels(item,ink);
  const converted=stroke(ink.id,ink.kind,pixels.points,ink.color,pixels.weight,8);
  stickerEraserCache.set(ink,{width,height,item:converted});
  return converted;
}

/** Keep the original ink size when the paper itself is resized. Normalized
 * storage remains compatible with existing documents and older clients. */
export function resizeStickerInk(base: Item, next: Item, keepWorldPosition=false): Item {
  if(!base.stickerInk?.length||base.width===next.width&&base.height===next.height)return next;
  const origin=keepWorldPosition?stickerLocalPoint(next,{
    x:base.x+base.width/2-Math.cos((base.rotation??0)*Math.PI/180)*base.width/2+
      Math.sin((base.rotation??0)*Math.PI/180)*base.height/2,
    y:base.y+base.height/2-Math.sin((base.rotation??0)*Math.PI/180)*base.width/2-
      Math.cos((base.rotation??0)*Math.PI/180)*base.height/2
  }):{x:0,y:0};
  return {...next,stickerInk:base.stickerInk.map(ink=>{
    const pixels=stickerInkPixels(base,ink);
    return {...ink,weight:pixels.weight/Math.min(next.width,next.height),
      points:pixels.points.map(p=>({x:(p.x+origin.x)/next.width,y:(p.y+origin.y)/next.height}))};
  })};
}

/** Visual extent including ink beyond the paper. Do not use this for resize
 * handles or for determining the surface on which a new stroke starts. */
const stickerMarkBounds=new WeakMap<StickerInk,{x:number;y:number;width:number;height:number;rotation:number;left:number;right:number;top:number;bottom:number}>();
export function stickerVisualBounds(item: Item) {
  const angle=(item.rotation??0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const cx=item.x+item.width/2,cy=item.y+item.height/2;
  const halfW=(Math.abs(c)*item.width+Math.abs(s)*item.height)/2;
  const halfH=(Math.abs(s)*item.width+Math.abs(c)*item.height)/2;
  let left=cx-halfW,right=cx+halfW,top=cy-halfH,bottom=cy+halfH;
  for(const ink of item.stickerInk??[]){
    // A growing stroke replaces only its identity. Reuse the unchanged marks
    // of this same card, while a move/rotation/resize changes the cache pose.
    // Keeping world-pose values also avoids changing the old rounding/order.
    let extent=stickerMarkBounds.get(ink);
    if(!extent||extent.x!==item.x||extent.y!==item.y||extent.width!==item.width||
       extent.height!==item.height||extent.rotation!==(item.rotation??0)){
      const radius=ink.weight*Math.min(item.width,item.height)/2;
      let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
      for(const point of ink.points){
        const dx=point.x*item.width-item.width/2,dy=point.y*item.height-item.height/2;
        const x=cx+dx*c-dy*s,y=cy+dx*s+dy*c;
        l=Math.min(l,x-radius);r=Math.max(r,x+radius);
        t=Math.min(t,y-radius);b=Math.max(b,y+radius);
      }
      extent={x:item.x,y:item.y,width:item.width,height:item.height,rotation:item.rotation??0,left:l,right:r,top:t,bottom:b};
      stickerMarkBounds.set(ink,extent);
    }
    left=Math.min(left,extent.left);right=Math.max(right,extent.right);
    top=Math.min(top,extent.top);bottom=Math.max(bottom,extent.bottom);
  }
  return {x:left,y:top,width:right-left,height:bottom-top,rotation:0};
}

// Board item snapshots are immutable. Reuse the full visual extent
// across render, minimap and eraser frames; moving/resizing/inking a card
// creates a new item identity, and weak keys do not retain deleted cards.
const stickerBoundsCache=new WeakMap<Item,ReturnType<typeof stickerVisualBounds>>();
export function cachedStickerVisualBounds(item:Item){
  let bounds=stickerBoundsCache.get(item);
  if(!bounds){bounds=stickerVisualBounds(item);stickerBoundsCache.set(item,bounds);}
  return bounds;
}
export type EraserSweepBounds={left:number;top:number;right:number;bottom:number};
export function eraserSweepBounds(path:readonly Point[]):EraserSweepBounds{
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const p of path){
    left=Math.min(left,p.x);top=Math.min(top,p.y);right=Math.max(right,p.x);bottom=Math.max(bottom,p.y);
  }
  return {left,top,right,bottom};
}
/** Apply the ordinary partial-stroke eraser in the sticker's own geometry. */
export function eraseStickerInk(item: Item, path: Point[], radius: number, mode:EraserMode="partial",
  sweep?:EraserSweepBounds): Item {
  if(!item.stickerInk?.length||!path.length||radius<=0)return item;
  // Include all ink beyond the paper, and the complete swept segment even
  // if neither endpoint is on the card. The tiny extra margin covers the
  // existing stroke conversion's hundredth-pixel coordinate rounding.
  const extent=cachedStickerVisualBounds(item),box=sweep??eraserSweepBounds(path),pad=radius+.05;
  if(extent.x>box.right+pad||extent.x+extent.width<box.left-pad||
     extent.y>box.bottom+pad||extent.y+extent.height<box.top-pad)return item;
  const localPath=path.map(p=>stickerLocalPoint(item,p));
  const strokes=item.stickerInk.map(ink=>stickerEraserStroke(item,ink));
  const fragments=eraseInkAlongPath(strokes,localPath,radius,()=>true,mode);
  if(fragments===strokes)return item;
  const originals=new Map(strokes.map((s,i)=>[s,item.stickerInk![i]]));
  return {...item,stickerInk:fragments.map(fragment=>originals.get(fragment)??{
    id:fragment.id,kind:fragment.kind as "pen"|"marker",color:fragment.color!,
    weight:fragment.weight!/Math.min(item.width,item.height),
    points:fragment.points!.map(p=>({x:(p.x+fragment.x)/item.width,y:(p.y+fragment.y)/item.height})),
  })};
}
