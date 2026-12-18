import {rawInkPoints,worldInkPoint} from "./inkVNextStore";
import type {ConfirmedStroke,InkPoint} from "./inkVNextStore";
import type {InkCutCommand} from "./inkVNextCutHistory";
import {clipInkSweep} from "./inkVNextClipping";
import {cutHistoryFits,INK_BATCH_MAX} from "./inkVNextCutLimits";

const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_POINTS=500_000;
type Context={
  leaves:(initialId:string)=>readonly ConfirmedStroke[]|null;
  read:(id:string)=>ConfirmedStroke|undefined;
  canEdit:(stroke:ConfirmedStroke)=>boolean;
  idInUse:(id:string)=>boolean;
  newId:()=>string;
};
type Plan=Readonly<{operation:InkCutCommand;source:ConfirmedStroke;runs:readonly (readonly InkPoint[])[]}>;

/** Compute only a new intent; this neither retries nor removes an outbox row.
 * Callers must establish explicit non-commit of the original request first.
 * Null means a bounded, safe retry cannot be constructed; an empty list
 * means the original swipes no longer hit any confirmed remaining pieces.
 */
export function planRebasedInkSweep(commands:readonly InkCutCommand[],ctx:Context):readonly Plan[]|null{
  if(!commands.length||commands.length>INK_BATCH_MAX||commands.some(op=>op.type!=="cut_sweep")||
     new Set(commands.map(op=>op.stroke_id)).size!==commands.length)return null;
  const forbidden=new Set(commands.flatMap(op=>[op.op_id,op.stroke_id,...op.children]));
  const assigned=new Set<string>(),targets=new Set<string>();
  const out:Plan[]=[];
  let visited=0;
  const claim=()=>{
    const id=ctx.newId();
    if(!IDENT.test(id)||forbidden.has(id)||assigned.has(id)||ctx.idInUse(id)||ctx.read(id))return null;
    assigned.add(id);return id;
  };
  try{
    for(const op of commands){
      const leaves=ctx.leaves(op.stroke_id);
      if(!leaves)return null;
      for(const source of leaves){
        if(targets.has(source.id)||!source.finished||ctx.read(source.id)!==source||!ctx.canEdit(source))return null;
        targets.add(source.id);visited+=source.count;
        if(visited>MAX_POINTS)return null;
        const runs=clipInkSweep(rawInkPoints(source).map(p=>worldInkPoint(source,p)),[op.x,op.y],
          [op.end_x,op.end_y],op.radius+source.weight/2);
        if(runs===null)continue;
        if(out.length>=INK_BATCH_MAX)return null;
        const id=claim();if(!id)return null;
        const children:string[]=[];
        for(const _ of runs){const child=claim();if(!child)return null;children.push(child)}
        const operation:InkCutCommand=Object.freeze({...op,op_id:id,stroke_id:source.id,
          generation:source.generation,offset:source.count,children:Object.freeze(children)});
        const immutableRuns=Object.freeze(runs.map(run=>Object.freeze(run.map(([x,y])=>
          Object.freeze([x,y] as const)))));
        out.push(Object.freeze({source,operation,runs:immutableRuns}));
      }
    }
  }catch{return null}
  if(!cutHistoryFits(out.map(item=>item.operation)))return null;
  return Object.freeze(out);
}
