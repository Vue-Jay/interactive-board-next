import type {BoardInkPilotProps} from "./BoardInkPilotApp";
import {applicationSocketUrl,classifyApplicationEntry,controlledAdmissionUrl} from "./controlledWriterEntry";
import {cachedSelfhostSession,selfhostSession,selfhostOrigin,SelfhostHttpError} from "./selfhostApi";

export type ApplicationInkEntry=Omit<BoardInkPilotProps,"token"|"onExit">&{applicationOrigin:string};
export async function applicationInkToken(author:string){
  const session=await selfhostSession();
  if(!session||session.user.id!==author||cachedSelfhostSession()?.user.id!==author)
    throw new SelfhostHttpError(401,"Аккаунт изменился.");
  return session.access_token;
}
export async function readApplicationInkEntry(board:string,author:string,signal:AbortSignal):Promise<ApplicationInkEntry>{
  const origin=selfhostOrigin(),url=applicationSocketUrl(origin,board);
  const target=controlledAdmissionUrl(url,location.hostname,board,origin);
  const controller=new AbortController(),abort=()=>controller.abort();
  if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});
  const timer=setTimeout(abort,120000);
  try{
    if(controller.signal.aborted)throw Error("application_ink_cancelled");
    const token=await applicationInkToken(author);
    if(controller.signal.aborted)throw Error("application_ink_cancelled");
    const response=await fetch(target,{headers:{Authorization:"Bearer "+token},credentials:"omit",
      redirect:"error",cache:"no-store",signal:controller.signal});
    if(!response.ok)throw new SelfhostHttpError(response.status,"Новый режим синхронизации недоступен.");
    const raw:unknown=await response.json();
    if(controller.signal.aborted||cachedSelfhostSession()?.user.id!==author)throw Error("application_ink_cancelled");
    return classifyApplicationEntry(raw,board,author,origin);
  }finally{clearTimeout(timer);signal.removeEventListener("abort",abort)}
}
