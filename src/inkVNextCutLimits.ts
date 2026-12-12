/** Bounded atomic history batches. Ordinary streamed writes remain at 32.
 * Keep in sync with server/ink_batch_limits.py. */
export const INK_BATCH_MAX=32,INK_CUT_HISTORY_MAX=128;
export const INK_CUT_TREE_MAX=128,INK_CUT_HISTORY_NODES_MAX=2048;
export function validInkBatchTypes(types:readonly unknown[]){
  return types.length>=1&&(types.length<=INK_BATCH_MAX||
    (types.length<=INK_CUT_HISTORY_MAX&&
      (types.every(t=>t==="cut_sweep"||t==="cut_whole")||types.every(t=>t==="undo_cut"||t==="undo_cut_tree"))));
}
export function validInkEffectBatchTypes(types:readonly unknown[]){
  return types.length>=1&&(types.length<=INK_BATCH_MAX||
    (types.length<=INK_CUT_HISTORY_MAX&&
      (types.every(t=>t==="replace_fragments")||types.every(t=>t==="restore_stroke"))));
}
type Cut=Readonly<{stroke_id:string;children:readonly string[]}>;
/** Check before projecting or submitting another sweep. Bound both the
 * total retained ID budget (including future redo IDs) and each lineage. */
export function cutHistoryFits(steps:readonly Cut[]){
  if(steps.length>INK_CUT_HISTORY_MAX)return false;
  const owner=new Map<string,string>(),counts=new Map<string,number>(),leaves=new Set<string>();
  let total=0;
  for(const step of steps){
    const id=step.stroke_id;
    let root=owner.get(id);
    if(root===undefined){root=id;owner.set(id,root);counts.set(root,1);total++}
    else if(!leaves.delete(id))return false;
    for(const child of step.children){
      if(owner.has(child))return false;
      owner.set(child,root);leaves.add(child);total++;
      const count=counts.get(root)!+1;
      counts.set(root,count);
      if(count>INK_CUT_TREE_MAX)return false;
    }
    if(total>INK_CUT_HISTORY_NODES_MAX)return false;
  }
  return true;
}
