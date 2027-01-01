import type {Item} from "./boardModel";
import {boardLiveContent} from "./boardLiveObjectEdits";
import {renderedObjectResponseTarget} from "./aiBoardObjectResponse";

type Rect={x:number;y:number;w:number;h:number};
const intersects=(a:Rect,b:Rect)=>b.x<a.x+a.w&&b.x+b.w>a.x&&b.y<a.y+a.h&&b.y+b.h>a.y;
const valid=(a:Rect)=>[a.x,a.y,a.w,a.h].every(Number.isFinite)&&a.w>0&&a.h>0;
function bounds(item:Item):Rect{
 // Shared instruments use center anchors, native fixed SVG dimensions and
 // an independent scale, unlike ordinary top-left board objects.
 const size=item.kind==="instrument"?({ruler:[410,88],triangle:[340,260],protractor:[360,205]} as const)[item.instrumentType??"ruler"]:null;
 const width=size?size[0]*(item.instrumentScale??1):item.width,height=size?size[1]*(item.instrumentScale??1):item.height;
 const angle=(item.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(angle))*width+Math.abs(Math.sin(angle))*height,h=Math.abs(Math.sin(angle))*width+Math.abs(Math.cos(angle))*height;
 return {x:item.x+(size?-w/2:(width-w)/2),y:item.y+(size?-h/2:(height-h)/2),w,h};
}
/** Deliberately over-omit overlapping transparent/ink objects. Shared
 * instruments are rendered above the document regardless of storage order. */
export function visibleOcrImageTarget(displayed:readonly Item[],live:Readonly<Record<string,Item|undefined>>,poses:Readonly<Record<string,unknown>>,id:string|undefined):Item|undefined{
 const target=renderedObjectResponseTarget(displayed,live,poses,id);
 if(!target||target.kind!=="image"||!target.assetId||target.locked||target.hidden)return;
 const index=displayed.findIndex(item=>item.id===id),a=bounds(target);
 if(!valid(a))return;
 for(const [i,stored] of displayed.entries()){
  if(i<=index&&stored.kind!=="instrument")continue;
  const item=boardLiveContent(stored,live[stored.id]);
  if(item.kind!=="instrument"&&(item.hidden||(item.kind==="cover"&&item.coverOpen)))continue;
  if(poses[item.id])return;
  const b=bounds(item);
  if(!valid(b)||intersects(a,b))return;
 }
 return target;
}
/** Model visibility is insufficient for lazy images, partial viewport clips
 * and the independent instrument portal. Verify the actual rendered host,
 * decoded image and instrument bodies before reading original bytes. */
export function renderedOcrImageVisible(board:HTMLElement|null,id:string):boolean{
 if(!board||!board.isConnected||typeof window==="undefined"||document.visibilityState!=="visible")return false;
 const nodes=Array.from(board.querySelectorAll<HTMLElement>(".board-object[data-object]")).filter(node=>node.dataset.object===id);
 if(nodes.length!==1)return false;
 const host=nodes[0].querySelector<HTMLElement>(".media-host"),image=host?.querySelector<HTMLImageElement>("img.media-image");
 if(!host||!image||!image.complete||!image.naturalWidth||!image.naturalHeight)return false;
 const rect=(node:Element):Rect=>{const r=node.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};};
 const a=rect(host),b=rect(board);
 if(!valid(a)||!valid(b)||a.x<Math.max(0,b.x)||a.y<Math.max(0,b.y)||a.x+a.w>Math.min(window.innerWidth,b.x+b.w)||a.y+a.h>Math.min(window.innerHeight,b.y+b.h))return false;
 for(const node of [board,nodes[0],host,image]){
  const style=window.getComputedStyle(node);if(style.visibility!=="visible"||style.display==="none"||Number(style.opacity)===0)return false;
 }
 for(const node of board.querySelectorAll(".geometry-instrument-body,.geometry-instrument-actions")){
  const overlay=rect(node);if(valid(overlay)&&intersects(a,overlay))return false;
 }
 return true;
}
