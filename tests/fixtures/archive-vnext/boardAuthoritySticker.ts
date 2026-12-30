import {stroke,type Item,type Point} from "../../../src/boardModel";
import {durableStrokePath,writeDurableInk,type InkStyle} from "../../../src/boardDurableInk";
import {eraseStickerInk,eraserSweepBounds,stickerAt} from "../../../src/stickerInk";
import type {EraserMode} from "../../../src/inkEraser";
import type {BoardAppAuthorityEditor} from "./boardAppAuthorityMove";

type Session=BoardAppAuthorityEditor["session"];
type Note={item:Item;generation:number};
type Mode={draw:InkStyle;zoom:number}|{radius:number;eraser:EraserMode};
export function fitsAuthorityObject(body:Record<string,unknown>){
  const encoder=new TextEncoder();
  const {stickerInk,...fields}=body;
  if(encoder.encode(JSON.stringify(fields)).length>(body.kind==="graph"?384*1024:8192))return false;
  return stickerInk===undefined||body.kind==="sticky"&&Array.isArray(stickerInk)&&
    encoder.encode(JSON.stringify(body)).length<=384*1024;
}

// The paper and the strokes on it share a generation. Never edit a new
// revision, or turn the same gesture into a second standalone pen stroke.
export function beginStickerGesture(session:Session,items:Item[],notes:Item[],point:Point,mode:Mode){
  if(!notes.length)return;
  const draw="draw" in mode;
  const target=draw?stickerAt(items,point):undefined;
  const captured:Note[]=[];
  for(const item of notes){
    if(draw?item!==target:!item.stickerInk?.length)continue;
    const pose=session.getConfirmedObjectPose(item.id);
    if(!pose?.body||pose.body.kind!=="sticky"||pose.body.hidden||pose.body.locked||
       pose.x!==item.x||pose.y!==item.y||pose.body.width!==item.width||pose.body.height!==item.height||
       pose.body.rotation!==item.rotation||pose.body.stickerInk!==item.stickerInk)
      throw Error("Стикер изменился. Повторите движение.");
    captured.push({item,generation:pose.generation});
  }
  if(!captured.length)return;
  const epoch=session.status().connectionEpoch;
  const path=[point];
  let cancelled=false;
  return {
    draw,
    cancel(){cancelled=true},
    append(points:readonly (readonly [number,number])[]){
      if(path.length+points.length>16000){cancelled=true;throw Error("Слишком длинное движение на стикере.")}
      for(const [x,y] of points)path.push({x,y});
    },
    preview(){
      if(!draw||cancelled)return null;
      const {id,kind,color,weight}=mode.draw;
      return stroke(id,kind,durableStrokePath(path,mode.zoom),color,weight,mode.zoom,true);
    },
    async save(){
      if(cancelled)return;
      const sweep=draw?undefined:eraserSweepBounds(path);
      const edits=[];
      for(const {item,generation} of captured){
        const changed=draw?writeDurableInk([item],mode.draw,path,mode.zoom,"",item.id)[0]:
          eraseStickerInk(item,path,mode.radius,mode.eraser,sweep);
        if(changed===item)continue;
        const {id,x,y,...body}=changed;
        if(!fitsAuthorityObject(body))throw Error("Слишком большой рисунок на стикере.");
        edits.push({id,generation,x,y,body});
      }
      if(!edits.length)return;
      // The ordinary eraser owns the stream until its last cut is retired.
      // Abort on a new gesture or a lost connection, including a fast rejoin.
      const deadline=performance.now()+1200;
      while(!cancelled){
        const state=session.status();
        if(!state.writable||state.connectionEpoch!==epoch||state.pointer||state.move||state.history.pending||
          performance.now()>=deadline)throw Error("Изменения стикера не сохранены. Повторите движение.");
        if(session.canStartGesture("objectMove")){
          if(edits.some(edit=>session.getConfirmedObjectPose(edit.id)?.generation!==edit.generation))
            throw Error("Стикер изменился. Повторите движение.");
          return await session.setObjects(edits);
        }
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      }
    }
  };
}
