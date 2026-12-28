/** Exact swept-disc subtraction for a stroke: coordinates are in the same
 * raw coordinate system as its samples, with an unexpanded eraser radius. */
export type InkMask=readonly [number,number,number,number,number];
export const MAX_INK_MASKS=256;
export const sameMasks=(a:readonly InkMask[]|undefined,b:readonly InkMask[]|undefined)=>{
  const x=a??[],y=b??[];
  return x===y||(x.length===y.length&&x.every((m,i)=>m.every((v,k)=>v===y[i][k])));
};
export function transformMasks(masks:readonly InkMask[]|undefined,transform:(p:readonly [number,number])=>readonly [number,number],scale=1):readonly InkMask[]{
  return Object.freeze((masks??[]).map(([x,y,u,v,r])=>{
    const a=transform([x,y]),b=transform([u,v]);
    return Object.freeze([a[0],a[1],b[0],b[1],r*scale] as InkMask);
  }));
}
// Consecutive collinear sweeps with the same radius are exactly the same
// capsule after joining. This keeps long straight drags bounded.
export function addInkMask(masks:readonly InkMask[],mask:InkMask):readonly InkMask[]{
  if(masks.some(old=>old.every((v,i)=>v===mask[i])))return masks;
  const last=masks.at(-1),[x,y,u,v,r]=mask;
  if(last&&last[4]===r&&last[2]===x&&last[3]===y){
    const dx=x-last[0],dy=y-last[1],ex=u-x,ey=v-y;
    if(dx*ey===dy*ex&&dx*ex+dy*ey>=0)
      return Object.freeze([...masks.slice(0,-1),Object.freeze([last[0],last[1],u,v,r] as InkMask)]);
  }
  return Object.freeze([...masks,Object.freeze(mask)]);
}

/** An excluded capsule cannot touch any point of the round brush. */
export function filterInkMasks(masks:readonly InkMask[],run:readonly (readonly [number,number])[],weight:number):readonly InkMask[]{
  if(!masks.length)return masks;
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  for(const [x,y] of run){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
  const pad=weight/2+1e-7;
  return Object.freeze(masks.filter(([x,y,u,v,radius])=>Math.max(x,u)+radius>=l-pad&&Math.min(x,u)-radius<=r+pad&&Math.max(y,v)+radius>=t-pad&&Math.min(y,v)-radius<=b+pad));
}
