import type {BoardAppAuthorityEditor} from "./boardAppAuthorityMove";
import type {InkPoint} from "./inkVNextStore";

type Session=Pick<BoardAppAuthorityEditor["session"],"captureEraseFence"|"status"|"canStartGesture"|"beginErase"|"updateErase"|"finishErase">;
type Mode=Parameters<Session["beginErase"]>[2];

// Wait only across the preceding ACK and only while the editable
// geometry along the buffered path, admission and connection stay current.
export function waitForErase(session:Session,point:InkPoint,radius:number,mode:Mode,
  done:(error?:string)=>void){
  const points:InkPoint[]=[point];
  const epoch=session.status().connectionEpoch;
  const deadline=performance.now()+1200;
  const unchanged=session.captureEraseFence();
  let frame=0,waiting=true,released=false;
  const cancel=()=>{
    waiting=false;
    if(frame)cancelAnimationFrame(frame);
    frame=0;
  };
  function check(){
    frame=0;
    if(!waiting)return;
    const state=session.status();
    if(state.connectionEpoch!==epoch||!state.writable||state.pointer||state.move||state.history.pending||performance.now()>=deadline){
      cancel();done("Ластик остановлен. Дождитесь сохранения изменений и повторите движение.");return;
    }
    if(!session.canStartGesture("cut")){
      frame=requestAnimationFrame(check);return;
    }
    cancel();
    if(!unchanged({points,radius})){
      done("За время ожидания штрихи изменились. Повторите стирание.");return;
    }
    try{session.beginErase(points[0],radius,mode)}
    catch{done("Не удалось начать стирание. Повторите движение.");return}
    try{
      for(let i=1;i<points.length;i++)session.updateErase(points[i]);
    }catch{
      try{session.finishErase()}catch{/* session retains uncertain operations */}
      done("Стирание прервано. Проверьте соединение.");return;
    }
    if(released){
      try{session.finishErase()}
      catch{done("Не удалось завершить стирание. Проверьте соединение.");return}
    }
    done();
  }
  frame=requestAnimationFrame(check);
  return {cancel,release:()=>{released=true},append:(next:readonly InkPoint[])=>{
    if(!waiting||released)return;
    if(points.length+next.length>256){
      cancel();done("Слишком длинное движение до подтверждения. Повторите стирание.");return;
    }
    points.push(...next);
  }};
}
