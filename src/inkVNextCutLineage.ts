import type {ConfirmedStroke} from "./inkVNextStore";

// A short-lived witness for active eraser intents only. Never infer ancestry
// from author, points, proximity or a replacement snapshot.
export type InkLineageChange = Readonly<
  {type:"changed";id:string} |
  {type:"cut";source:ConfirmedStroke;children:readonly ConfirmedStroke[]}
>;
const MAX_WATCHES=4, MAX_ROOTS=32, MAX_NODES=128;
type Tree={leaves:Map<string,ConfirmedStroke>;retired:Set<string>;nodes:number;valid:boolean};
type Watch={trees:Map<string,Tree>;owners:Map<string,Tree>};

export function createInkCutLineage(read:(id:string)=>ConfirmedStroke|undefined){
  const watches=new Set<Watch>();
  function watch(roots:readonly ConfirmedStroke[]){
    if(watches.size>=MAX_WATCHES||!roots.length||roots.length>MAX_ROOTS||
       new Set(roots.map(s=>s.id)).size!==roots.length||roots.some(s=>!s.finished||read(s.id)!==s))return null;
    const trees=new Map(roots.map(s=>[s.id,{leaves:new Map([[s.id,s]]),retired:new Set<string>(),nodes:1,valid:true}]));
    const w={trees,owners:new Map(trees)};watches.add(w);
    return {
      leaves(id:string):readonly ConfirmedStroke[]|null{
        const tree=trees.get(id);
        if(!watches.has(w)||!tree?.valid||[...tree.leaves].some(([key,s])=>read(key)!==s))return null;
        return Object.freeze([...tree.leaves.values()]);
      },
      close(){watches.delete(w)},
    };
  }
  function apply(changes:readonly InkLineageChange[]){
    for(const entry of changes){
      const key=entry.type==="cut"?entry.source.id:entry.id;
      // Most confirmations belong to unrelated simultaneous input. Only
      // consult the one owning tree in each watch, not every root in the batch.
      for(const {owners} of watches){
        const tree=owners.get(key);
        if(!tree?.valid)continue;
        if(tree.retired.has(key)){tree.valid=false;continue}
        const leaf=tree.leaves.get(key);
        if(!leaf)continue;
        if(entry.type!=="cut"||leaf!==entry.source||tree.nodes+entry.children.length>MAX_NODES||
           new Set(entry.children.map(child=>child.id)).size!==entry.children.length||
           entry.children.some(child=>!child.finished||child.generation!==1||child.author!==leaf.author||
             child.kind!==leaf.kind||child.color!==leaf.color||child.weight!==leaf.weight||
             owners.has(child.id))){
          tree.valid=false;
          if(entry.type==="cut")for(const child of entry.children){
            const conflict=owners.get(child.id);
            if(conflict)conflict.valid=false;
          }
          continue;
        }
        tree.nodes+=entry.children.length;
        tree.leaves.delete(key);tree.retired.add(key);
        for(const child of entry.children){tree.leaves.set(child.id,child);owners.set(child.id,tree)}
      }
    }
  }
  return {watch,hasWatches:()=>watches.size>0,apply,clear:()=>watches.clear()};
}
