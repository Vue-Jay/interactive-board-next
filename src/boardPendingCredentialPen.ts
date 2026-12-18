import type {InkPoint} from "./inkVNextStore";
import type {BoardAppAuthorityEditor} from "./boardAppAuthorityMove";

type Session=Pick<BoardAppAuthorityEditor["session"],"status"|"canStartGesture"|"startDraw"|"appendDraw"|"finishDraw">;
type Style=Parameters<Session["startDraw"]>[0];
const timeBudget=1800,pointBudget=128;
type Clock={now:()=>number;frame:(fn:()=>void)=>number;cancel:(n:number)=>void};

/** Hold one pen gesture only in memory across a known credential renewal.
 * Nothing is projected, persisted, or sent before fresh admission in the
 * same mounted board session. Non-credential failures do not qualify. */
export function waitForCredentialPen(session:Session,style:Style,first:InkPoint,done:(message?:string)=>void,
  stillHere:()=>boolean,clock:Clock={now:()=>performance.now(),frame:fn=>requestAnimationFrame(fn),cancel:id=>cancelAnimationFrame(id)}){
  const firstStatus=session.status();
  const candidate=firstStatus.credentialRecoveryEpoch;
  if(candidate===null||firstStatus.connectionEpoch>=candidate||firstStatus.writable)return null;
  const admittedEpoch:number=candidate;
  const deadline=clock.now()+timeBudget,points:InkPoint[]=[first];
  let pending=true,released=false,frame=0;
  const stop=()=>{
    pending=false;if(frame)clock.cancel(frame);frame=0;points.length=0;
  };
  const rejected="Штрих не сохранён. Дождитесь подключения и повторите движение.";
  function check(){
    frame=0;
    if(!pending)return;
    const state=session.status();
    if(!stillHere()||state.credentialRecoveryEpoch!==admittedEpoch||
      state.connectionEpoch>admittedEpoch||clock.now()>=deadline||state.state==="blocked"||state.state==="closed"){
      stop();done(rejected);return;
    }
    if(state.connectionEpoch!==admittedEpoch||!state.writable||!session.canStartGesture("draw")){
      frame=clock.frame(check);return;
    }
    const [start,...rest]=points;stop();
    try{
      session.startDraw(style,start);
    }catch{done(rejected);return;}
    try{
      if(rest.length)session.appendDraw(rest);
      if(released)void session.finishDraw().catch(()=>done(rejected));
    }catch{
      void session.finishDraw().catch(()=>{});
      done(rejected);return;
    }
    done();
  }
  frame=clock.frame(check);
  return {cancel:stop,release:()=>{released=true},append:(next:readonly InkPoint[])=>{
    if(!pending||released)return;
    if(points.length+next.length>pointBudget){stop();done(rejected);return;}
    points.push(...next);
  }};
}
