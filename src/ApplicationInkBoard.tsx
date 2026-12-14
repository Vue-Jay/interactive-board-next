import {lazy,Suspense,useMemo,useRef} from "react";
import {applicationInkToken,applicationInkCredentialLease,type ApplicationInkEntry} from "./applicationInkEntry";
import {applicationSocketUrl} from "./controlledWriterEntry";
import {cachedSelfhostSession,selfhostOrigin} from "./selfhostApi";
import {BoardLoadingScreen} from "./BrowserBoardLandscape";
const Pilot=lazy(()=>import("./BoardInkPilotApp"));
const Native=lazy(()=>import("./NativeAuthorityBoard"));
export default function ApplicationInkBoard({entry,onExit}:{entry:ApplicationInkEntry;onExit:()=>void}){
  const exit=useRef(onExit);exit.current=onExit;
  const config=useMemo(()=>({...entry,token:()=>applicationInkToken(entry.author),credentialLease:applicationInkCredentialLease(entry.author),onExit:()=>exit.current()}),[entry]);
  // The frame receives only data. Never accept a token or arbitrary origin
  // from a message or the remote document.
  let valid=false;
  try{valid=entry.applicationOrigin===selfhostOrigin()&&entry.url===applicationSocketUrl(entry.applicationOrigin,entry.board)&&
    cachedSelfhostSession()?.user.id===entry.author}catch{}
  if(!valid)return <main role="alert">Доступ к доске закрыт. <button onClick={onExit}>К доскам</button></main>;
  return <Suspense fallback={<BoardLoadingScreen/>}>{entry.nativeBoard||entry.importedEditor?<Native config={config}/>:<Pilot config={config}/>}</Suspense>;
}
