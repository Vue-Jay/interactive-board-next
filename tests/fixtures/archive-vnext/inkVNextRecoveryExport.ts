/** Explicit, non-replayable diagnostic export of local blocked-session intent.
 * Flatten the persistent chunk chain: a long stroke can have tens of thousands
 * of linked chunks, and recursive JSON serialization would overflow the stack.
 * The point array is already the complete original input, not a reconstruction.
 */
import type {ConfirmedStroke,InkPoint} from "./inkVNextStore";

export function flattenRecoveryDraw(rows:readonly {stroke:ConfirmedStroke;points:readonly InkPoint[];queued:number;hidden:boolean}[]){
  return rows.map(({stroke,points,queued,hidden})=>{
    const {tail: _tail,...metadata}=stroke;
    return {stroke:metadata,points:points.map(p=>[p[0],p[1]]),queued,hidden};
  });
}
