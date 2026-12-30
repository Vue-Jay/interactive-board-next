/** Local hint only: the journal still enforces the authoritative guard policy,
 * including reserved non-ink IDs and implicit lineage on every transaction. */
export type InkLockLookup=(id:string)=>boolean;
export function hasLockedInkTarget(operations:readonly Record<string,unknown>[],locked:InkLockLookup):boolean{
  const hit=(value:unknown)=>typeof value==="string"&&locked(value);
  for(const op of operations){
    if(hit(op.stroke_id))return true;
    for(const field of ["children","descendants"]){
      const ids=op[field];
      if(Array.isArray(ids)&&ids.some(hit))return true;
    }
    if(Array.isArray(op.fragments)&&op.fragments.some(f=>f&&typeof f==="object"&&hit(f.id)))return true;
  }
  return false;
}
