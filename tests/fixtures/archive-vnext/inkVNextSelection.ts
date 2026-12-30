/** Ink side of a selection in the ordinary-object history. A revision is
 * rebound only after the whole transaction has retired from the outbox. */
import {sameMasks,type InkMask} from "../../../src/inkAreaMask";
import {rawInkPoints} from "./inkVNextStore";
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "./inkVNextStore";

export type StrokeChange={id:string;before?:ConfirmedStroke;after?:ConfirmedStroke;reshape?:boolean};
export type SelectionEdit={id:string;generation:number;reshape?:boolean;kind:"pen"|"marker";color:string;weight:number;points:InkPoint[];masks?:readonly InkMask[]};
type Side={translation:InkPoint;token:object;shape?:ConfirmedStroke};
type RecordItem={id:string;before?:Side;after?:Side;generation:number;
  author:string|null;kind:string;color:string;weight:number;count:number;rotation:number};
type Target={item:RecordItem;generation:number;side?:Side};
type Direction="undo"|"redo";
type Operation=Record<string,unknown>;

export function selectionPackets(edit:SelectionEdit,uid:()=>string):Operation[]{
  const {id:stroke_id,generation,kind,color,weight,points,masks}=edit;
  const masked=masks?.length?{masks}:{};
  if(generation&&!edit.reshape)return [{type:"erase",stroke_id,generation,op_id:uid()}];
  if(!points.length||points.length>6200||!/^#[0-9a-f]{6}$/i.test(color)||!(weight>0&&weight<=100)||
    points.some(p=>p.some(v=>!Number.isFinite(v)||Math.abs(v)>1e7)))throw Error("Проверьте размер и параметры штриха.");
  if(edit.reshape)return [{type:"reshape",stroke_id,generation,op_id:uid(),kind,color,weight,...masked,points,translation:[0,0],rotation:0}];
  const operations:Operation[]=[];
  for(let offset=0;offset<points.length;offset+=200){
    operations.push({...(offset?{type:"append",offset}:{type:"begin",kind,color,weight,...masked}),
      stroke_id,generation:1,op_id:uid(),points:points.slice(offset,offset+200)});
  }
  operations.push({type:"finish",stroke_id,generation:1,op_id:uid(),offset:points.length});
  return operations;
}

export function selectionHistory(store:ConfirmedInkStore,revisions:WeakMap<ConfirmedStroke,object>,
  canEdit:(stroke:ConfirmedStroke,kind:"cut"|"move")=>boolean,uid:()=>string){
  function side(s?:ConfirmedStroke,reshape=false){
    if(!s)return;
    const token=revisions.get(s)??{};
    revisions.set(s,token);
    return {token,translation:s.translation,shape:reshape?s:undefined};
  }
  function record(changes:readonly StrokeChange[]):RecordItem[]{
    const entries:RecordItem[]=[];
    for(const {id,before,after,reshape} of changes){
      const s=after??before;
      if(!s?.finished||s.id!==id||store.get(id)!==after||
          (before&&after&&!reshape&&(before.tail!==after.tail||before.rotation!==after.rotation)))
        throw Error("selection_record_conflict");
      if(!reshape&&before&&after&&before.translation.every((v,i)=>v===after.translation[i])){
        revisions.set(after,side(before)!.token);continue;
      }
      const {generation,author,kind,color,weight,count,rotation}=s;
      entries.push({id,generation,author,kind,color,weight,count,rotation,before:side(before,reshape),after:side(after,reshape)});
    }
    return entries;
  }
  function available(items:RecordItem[],direction:Direction){
    return items.every(item=>{
      const current=store.get(item.id);
      const source=direction==="undo"?item.after:item.before;
      const target=direction==="undo"?item.before:item.after;
      if(!source)return !current&&item.generation<Number.MAX_SAFE_INTEGER;
      return !!current&&revisions.get(current)===source.token&&current.generation<Number.MAX_SAFE_INTEGER&&
        canEdit(current,target?"move":"cut")&&(!target||target.shape||target.translation.every((v,i)=>Math.abs(v-current.translation[i])<=1e7));
    });
  }
  function prepare(items:RecordItem[],direction:Direction,operations:Operation[]):Target[]{
    return items.map(item=>{
      const s=store.get(item.id),side=direction==="undo"?item.before:item.after;
      const op={stroke_id:item.id,op_id:uid()};
      if(!s){
        operations.push({...op,type:"restore",erased_generation:item.generation,generation:item.generation+1});
        return {item,side,generation:item.generation+1};
      }
      if(!side){
        operations.push({...op,type:"erase",generation:s.generation});
        return {item,generation:s.generation};
      }
      if(side.shape){
        const {kind,color,weight,translation,rotation,masks}=side.shape;
        operations.push({...op,type:"reshape",generation:s.generation,kind,color,weight,
          translation,rotation,points:rawInkPoints(side.shape),...(masks?.length?{masks}:{})});
      }else operations.push({...op,type:"translate",generation:s.generation,
        dx:side.translation[0]-s.translation[0],dy:side.translation[1]-s.translation[1]});
      return {item,side,generation:s.generation+1};
    });
  }
  function confirm(targets:Target[]){
    for(const {item,side,generation} of targets){
      const s=store.get(item.id);
      if(!side){if(s)return false;continue}
      if(!s?.finished||s.generation!==generation||s.author!==item.author||s.kind!==item.kind||
        s.color!==(side.shape??item).color||s.weight!==(side.shape??item).weight||s.count!==item.count||
        s.rotation!==(side.shape??item).rotation||side.shape&&!sameMasks(s.masks,side.shape.masks)||
        !s.translation.every((v,i)=>Math.abs(v-side.translation[i])<=1e-7))return false;
    }
    for(const {item,side,generation} of targets){
      item.generation=generation;
      if(side)revisions.set(store.get(item.id)!,side.token);
    }
    return true;
  }
  return {record,available,prepare,confirm};
}

