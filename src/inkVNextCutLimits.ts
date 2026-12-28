/** Bounded atomic history batches. Ordinary streamed writes remain at 32.
 * Keep in sync with server/ink_batch_limits.py. */
export const INK_BATCH_MAX=32,INK_CUT_HISTORY_MAX=128;
export const INK_CUT_HISTORY_NODES_MAX=2048;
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
/** Limit an Undo by its roots (one command per root) and retained identities.
 * Redo replays the original commands in bounded FIFO batches. A long lineage
 * consumes the same identity budget as many short independent lineages. */
export function createCutHistoryBudget(){
  const seen=new Set<string>(),leaves=new Set<string>();
  let roots=0;
  return {add(step:Cut){
    const id=step.stroke_id;
    const root=!seen.has(id);
    if((!root&&!leaves.has(id))||(root&&roots===INK_CUT_HISTORY_MAX)||
      seen.size+Number(root)+step.children.length>INK_CUT_HISTORY_NODES_MAX||
      new Set(step.children).size!==step.children.length||step.children.some(child=>child===id||seen.has(child)))return false;
    if(root){seen.add(id);roots++}else leaves.delete(id);
    for(const child of step.children){
      seen.add(child);leaves.add(child);
    }
    return true;
  }};
}
export function cutHistoryFits(steps:readonly Cut[]){
  const budget=createCutHistoryBudget();
  return steps.every(budget.add);
}
