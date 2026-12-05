import "./userAvatar.css";

import {useState} from "react";
type Props={className?:string;src?:string|null};

export default function UserAvatar({className,src}:Props){
 const [failed,setFailed]=useState<string|null>(null);
 if(src&&failed!==src)return <img className={className||"user-avatar-photo"} src={src} alt="" draggable={false} onError={()=>setFailed(src)}/>;
 return <svg className={className||"user-avatar-icon"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <circle cx="12" cy="8" r="3.4"/>
  <path d="M5.4 20.2a6.6 6.6 0 0 1 13.2 0"/>
 </svg>;
}
