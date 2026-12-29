import type {ImageCropRect,Item} from "./boardModel";

/** Reframe a visible image against the SAME untouched source asset.
 * Crop coordinates are normalized to the original, not to the last crop.
 * The object may be rotated; its center shifts in the rotated local axes. */
export function placeImageCrop(
 item: Pick<Item,"x"|"y"|"width"|"height"|"rotation"|"imageCrop">,
 crop: ImageCropRect
): Pick<Item,"x"|"y"|"width"|"height"|"imageCrop"> {
 const previous=item.imageCrop??{x:0,y:0,width:1,height:1};
 const rawWidth=item.width*crop.width/previous.width;
 const rawHeight=item.height*crop.height/previous.height;
 const scale=Math.max(1,24/Math.max(rawWidth,rawHeight));
 const nextWidth=rawWidth*scale,nextHeight=rawHeight*scale;
 const localDx=(crop.x+crop.width/2-previous.x-previous.width/2)*item.width/previous.width;
 const localDy=(crop.y+crop.height/2-previous.y-previous.height/2)*item.height/previous.height;
 const angle=(item.rotation??0)*Math.PI/180;
 const rotatedDx=localDx*Math.cos(angle)-localDy*Math.sin(angle);
 const rotatedDy=localDx*Math.sin(angle)+localDy*Math.cos(angle);
 return {
  imageCrop:{...crop},width:nextWidth,height:nextHeight,
  x:item.x+item.width/2+rotatedDx-nextWidth/2,
  y:item.y+item.height/2+rotatedDy-nextHeight/2,
 };
}

/** A crop changes both original-pixel bounds and the visible world frame.
 * Do not merge those fields independently: two individually valid crops can
 * produce x + width > 1, or a valid rectangle with a stretched world frame. */
export const imageCropFrameFields=["imageCrop","x","y","width","height","rotation"] as const;
type CropFrame=Pick<Item,typeof imageCropFrameFields[number]>;
type ImageSource=Pick<Item,"assetId"|"name"|"mime"|"imageSourceAspect">;
const fullCrop:ImageCropRect={x:0,y:0,width:1,height:1};
const cropOf=(item:CropFrame)=>item.imageCrop??fullCrop;
export const sameImageCrop=(a:CropFrame,b:CropFrame)=>
 (["x","y","width","height"] as const).every(k=>cropOf(a)[k]===cropOf(b)[k]);
const near=(a:number,b:number)=>Math.abs(a-b)<=1e-7+16*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b));
const frameOf=(item:CropFrame):CropFrame=>({x:item.x,y:item.y,width:item.width,height:item.height,rotation:item.rotation,imageCrop:item.imageCrop});
const sourceOf=(item:Item):ImageSource=>({assetId:item.assetId,name:item.name,mime:item.mime,imageSourceAspect:item.imageSourceAspect});
const sameVisibleFrame=(a:CropFrame,b:CropFrame)=>sameImageCrop(a,b)&&
 near(a.x,b.x)&&near(a.y,b.y)&&near(a.width,b.width)&&near(a.height,b.height)&&near(a.rotation??0,b.rotation??0);
// Recover the world transform of the complete source, without actually
// restoring/showing hidden pixels or removing any crop from the document.
type FullFrame={cx:number;cy:number;width:number;height:number;rotation?:number};
function fullFrame(item:CropFrame):FullFrame|null{
 const crop=cropOf(item),width=item.width/crop.width,height=item.height/crop.height;
 const angle=(item.rotation??0)*Math.PI/180,dx=(crop.x+crop.width/2-.5)*width,dy=(crop.y+crop.height/2-.5)*height;
 const cx=item.x+item.width/2-dx*Math.cos(angle)+dy*Math.sin(angle);
 const cy=item.y+item.height/2-dx*Math.sin(angle)-dy*Math.cos(angle);
 if(![cx,cy,width,height].every(Number.isFinite)||width<=0||height<=0)return null;
 return {cx,cy,width,height,rotation:item.rotation};
}
const sameFullShape=(a:FullFrame,b:FullFrame)=>near(a.width,b.width)&&near(a.height,b.height)&&near(a.rotation??0,b.rotation??0);
const sameFullPose=(a:FullFrame,b:FullFrame)=>sameFullShape(a,b)&&near(a.cx,b.cx)&&near(a.cy,b.cy);
function reframe(full:FullFrame,item:CropFrame):CropFrame|null{
 const result:CropFrame={...placeImageCrop({x:full.cx-full.width/2,y:full.cy-full.height/2,width:full.width,height:full.height,rotation:full.rotation},cropOf(item)),rotation:full.rotation,imageCrop:item.imageCrop};
 return [result.x,result.y,result.width,result.height].every(Number.isFinite)&&result.width>0&&result.height>0?result:null;
}
/** Choose the local crop as an atomic value when both writers change it
 * (existing last-writer policy), but keep an independent peer transform.
 * Concurrent incompatible full-frame transforms choose one coherent pose;
 * translations can compose with a separate resize/rotation. */
export function mergeImageCropFrame(base:Item,local:Item,peer:Item):(CropFrame&Partial<ImageSource>)|null{
 if(base.kind!=="image"||local.kind!=="image"||peer.kind!=="image"||base.id!==local.id||base.id!==peer.id)return null;
 const localCrop=!sameImageCrop(base,local),peerCrop=!sameImageCrop(base,peer);
 if(!localCrop&&!peerCrop)return null;
 // A stale crop of an unavailable original must not be grafted onto a
 // locked object or an unrelated replacement asset.
 if(peer.locked===true&&localCrop)return {...frameOf(peer),...sourceOf(peer)};
 if(base.assetId!==local.assetId||base.assetId!==peer.assetId){
  const chosen=base.assetId!==local.assetId?local:peer;
  return {...frameOf(chosen),...sourceOf(chosen)};
 }
 const chosen=localCrop?local:peer;
 const b=fullFrame(base),l=fullFrame(local),r=fullFrame(peer);
 if(!b||!l||!r)return frameOf(chosen);
 let combined:FullFrame;
 const localMoved=!sameFullPose(b,l),peerMoved=!sameFullPose(b,r);
 if(!localMoved)combined=r;
 else if(!peerMoved)combined=l;
 else if(sameFullShape(b,l)&&sameFullShape(b,r)){
  // Separate-axis translations keep the same existing field-level rule.
  combined={...l,cx:near(b.cx,l.cx)?r.cx:l.cx,cy:near(b.cy,l.cy)?r.cy:l.cy};
 }else if(sameFullShape(b,l))combined={...r,cx:r.cx+l.cx-b.cx,cy:r.cy+l.cy-b.cy};
 else if(sameFullShape(b,r))combined={...l,cx:l.cx+r.cx-b.cx,cy:l.cy+r.cy-b.cy};
 else combined=l;
 // Prefer the exact chosen frame when no additional transform is needed:
 // repeatedly rebasing valid crops must not accumulate floating-point drift.
 const chosenFull=localCrop?l:r;
 if(sameFullPose(chosenFull,combined))return frameOf(chosen);
 return reframe(combined,chosen)??frameOf(chosen);
}

/** Undo/Redo of a crop must be atomic, not an inverse per rectangle member.
 * A new peer crop blocks the stale geometry inverse. A peer-only transform
 * of the same crop can survive a reversible crop operation. */
export function undoImageCropFrame(expected:Item,desired:Item,live:Item,direction:"undo"|"redo"):
 {frame:CropFrame|null;conflict:boolean}|null{
 if(expected.kind!=="image"||desired.kind!=="image"||live.kind!=="image"||expected.id!==desired.id||expected.id!==live.id)return null;
 const ownCrop=!sameImageCrop(expected,desired),peerCrop=!sameImageCrop(expected,live);
 const ownGeometry=(["x","y","width","height","rotation"] as const).some(k=>(expected[k]??0)!==(desired[k]??0));
 if(!ownCrop&&!(peerCrop&&ownGeometry))return null;
 if(expected.assetId!==desired.assetId||expected.assetId!==live.assetId||live.locked||peerCrop)return {frame:null,conflict:true};
 if(!ownCrop)return {frame:null,conflict:true};
 if(sameVisibleFrame(expected,live))return {frame:frameOf(desired),conflict:false};
 // Only commute a pure crop inverse with a later peer transform. An auto
 // fit/resize combined with the original crop is not safely invertible
 // against another writer's transform, so keep that peer geometry intact.
 const from=direction==="undo"?desired:expected,to=direction==="undo"?expected:desired;
 const pure:CropFrame={...placeImageCrop(from,cropOf(to)),rotation:from.rotation,imageCrop:to.imageCrop};
 if(!sameVisibleFrame(pure,to))return {frame:null,conflict:true};
 const full=fullFrame(live),frame=full&&reframe(full,desired);
 return frame?{frame,conflict:false}:{frame:null,conflict:true};
}
