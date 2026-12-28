/** Null is unavailable, not an authoritative empty board. Preserve the last
 * rendered frame through transient reconnects, but never expose it after a
 * terminal authorization/session failure. A real empty frame still replaces it. */
export function applyAuthorityFrame<T>(frame:T[]|null,state:string,apply:(items:T[])=>void):boolean{
  if(frame===null&&state!=="blocked"&&state!=="closed")return false;
  apply(frame??[]);
  return true;
}
export function authorityWelcomeReady(frame:readonly unknown[]|null,status:{
  state:string;recovered:boolean;pointer:string|null;pendingDraw:number;move:boolean;erase:boolean;inFlight:number;
}):boolean{
  return frame!==null&&frame.length===0&&status.state==="online"&&status.recovered&&
    !status.pointer&&!status.pendingDraw&&!status.move&&!status.erase&&!status.inFlight;
}
