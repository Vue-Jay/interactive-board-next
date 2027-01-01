import type {Item} from "./boardModel";
import {boardLiveContent} from "./boardLiveObjectEdits";
import {renderedObjectResponseTarget} from "./aiBoardObjectResponse";

/** A selected image is unavailable if another displayed object can obscure
 * part of it. Deliberately over-omit overlapping transparent/ink objects;
 * neither a hidden pixel nor a covered image becomes an OCR input. */
export function visibleOcrImageTarget(displayed:readonly Item[],live:Readonly<Record<string,Item|undefined>>,poses:Readonly<Record<string,unknown>>,id:string|undefined):Item|undefined{
 const target=renderedObjectResponseTarget(displayed,live,poses,id);
 if(!target||target.kind!=="image"||!target.assetId||target.locked||target.hidden)return;
 const index=displayed.findIndex(item=>item.id===id);
 const bounds=(item:Item)=>{
  const angle=(item.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(angle))*item.width+Math.abs(Math.sin(angle))*item.height,h=Math.abs(Math.sin(angle))*item.width+Math.abs(Math.cos(angle))*item.height;
  return {x:item.x+(item.width-w)/2,y:item.y+(item.height-h)/2,w,h};
 };
 const a=bounds(target);
 if(![a.x,a.y,a.w,a.h].every(Number.isFinite)||a.w<=0||a.h<=0)return;
 for(const stored of displayed.slice(index+1)){
  const item=boardLiveContent(stored,live[stored.id]);
  if(item.hidden||(item.kind==="cover"&&item.coverOpen))continue;
  // Unsettled geometry may move over the source; do not infer its bounds.
  if(poses[item.id])return;
  const b=bounds(item);
  if(![b.x,b.y,b.w,b.h].every(Number.isFinite))return;
  if(b.x<a.x+a.w&&b.x+b.w>a.x&&b.y<a.y+a.h&&b.y+b.h>a.y)return;
 }
 return target;
}
