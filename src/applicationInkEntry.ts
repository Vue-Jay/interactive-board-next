import {cachedSelfhostSession,selfhostSession,SelfhostHttpError} from "./selfhostApi";

export async function applicationInkToken(author:string){
  const session=await selfhostSession();
  if(!session||session.user.id!==author||cachedSelfhostSession()?.user.id!==author)
    throw new SelfhostHttpError(401,"Аккаунт изменился.");
  return session.access_token;
}
