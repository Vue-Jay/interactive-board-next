/** Native group resize's world-space affine placement before each kind's
 * existing fitItemToRect adapter. Keep the minima and arithmetic identical
 * for pointer gestures; the exact assistant path rejects any clamped result. */
export type GroupAffineBounds={x:number;y:number;width:number;height:number};
export type GroupAffineItem=GroupAffineBounds&{kind:string};
export function groupAffineRects<T extends GroupAffineItem>(bases:readonly T[],baseBounds:GroupAffineBounds,nextBounds:GroupAffineBounds):{base:T;rect:GroupAffineBounds}[]{
 const sx=nextBounds.width/Math.max(1,baseBounds.width),sy=nextBounds.height/Math.max(1,baseBounds.height);
 return bases.map(base=>({base,rect:{x:nextBounds.x+(base.x-baseBounds.x)*sx,y:nextBounds.y+(base.y-baseBounds.y)*sy,width:Math.max(base.kind==='image'?0.001:8,base.width*sx),height:Math.max(base.kind==='image'?0.001:8,base.height*sy)}}));
}
