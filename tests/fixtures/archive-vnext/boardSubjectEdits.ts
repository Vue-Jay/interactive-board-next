import type {Item} from "../../../src/boardModel";
import type {BoardAppAuthorityEditor} from "./boardAppAuthorityMove";

type Session=BoardAppAuthorityEditor["session"];
type Edit=Parameters<Session["setObjects"]>[0][number];

// Only coalesce full replacements of the same existing interactive item.
// Creation, deletion, transformations and multi-object commands stay atomic.
export function liveStudyEdit(before:Item|undefined,next:Item|undefined){
  return !!before&&!!next&&before.kind===next.kind&&before.id===next.id&&
    !before.locked&&!next.locked&&!next.hidden&&before.groupId===next.groupId&&
    before.x===next.x&&before.y===next.y&&before.rotation===next.rotation&&
    ["graph","checklist","quiz","flashcard","cover"].includes(next.kind);
}

// Controlled inputs must retain keystrokes while IndexedDB and a round trip
// retire the previous write. Only consecutive changes to the same item merge.
export function createSubjectEdits(){
  let current:{session:Session;item:Item;next?:Edit;done:Promise<void>}|undefined;
  function paint(items:Item[]){
    const draft=current?.item;
    if(!draft)return items;
    const at=items.findIndex(i=>i.id===draft.id);
    if(at<0)return items;
    // A concurrent layer change belongs to the confirmed projection.
    const source=items[at];
    if(source.locked||source.hidden)return items;
    const result=items.slice();
    result[at]=source.groupId===draft.groupId?draft:{...draft,groupId:source.groupId};
    return result;
  }
  function submit(session:Session,item:Item,edit:Edit,publish:()=>void){
    if(current){
      if(current.session!==session||item.id!==current.item.id)
        return Promise.reject(Error("Дождитесь сохранения предыдущего задания."));
      current.item=item;current.next=edit;publish();
      return current.done;
    }
    const job={session,item,next:undefined as Edit|undefined,done:Promise.resolve()};
    current=job;
    async function flush(){
      let request=edit,accepted=false;
      try{
        while(current===job){
          await session.setObjects([request]);
          if(!job.next){accepted=true;return}
          const previous=session.getConfirmedObjectPose(item.id);
          if(!previous||previous.generation!==request.generation+1||previous.body?.locked||previous.body?.hidden||
             session.getLayout?.().data.hidden.includes(item.id))
            throw Error("Задание изменено другим участником. Проверьте последнюю правку.");
          request={...job.next,generation:previous.generation};
          job.next=undefined;
        }
      }finally{
        if(current===job){
          current=undefined;
          // The ACK may arrive before the next animation frame. Keep the
          // accepted text visible until the host publishes its projection.
          if(!accepted)publish();
        }
      }
    }
    job.done=flush();publish();
    return job.done;
  }
  return {paint,submit,busy:()=>!!current,pending:(id:string)=>current?.item.id===id?current.done:undefined,active:(id:string)=>current?.item.id===id,dispose(){current=undefined}};
}
