import {useCallback,useEffect,useState} from "react";
const KEY="onlinerepetitor.adminInvisible",EVENT="lektrus:admin-invisible";
function read(){try{return localStorage.getItem(KEY)==="1"}catch{return false}}
/** One preference for workspace, ordinary board and same-origin landscape frame. */
export function useAdminInvisiblePreference(){
 const [value,setValue]=useState(read);
 useEffect(()=>{
  const storage=(event:StorageEvent)=>{if(event.key===KEY||event.key===null)setValue(read())};
  const local=(event:Event)=>{const next=(event as CustomEvent<boolean>).detail;if(typeof next==="boolean")setValue(next)};
  window.addEventListener("storage",storage);window.addEventListener(EVENT,local);
  return()=>{window.removeEventListener("storage",storage);window.removeEventListener(EVENT,local)};
 },[]);
 const change=useCallback((next:boolean)=>{
  setValue(next);try{localStorage.setItem(KEY,next?"1":"0")}catch{}
  window.dispatchEvent(new CustomEvent(EVENT,{detail:next}));
 },[]);
 return [value,change] as const;
}
