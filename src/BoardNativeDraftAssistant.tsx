import {useState} from "react";
import {nativeDraftExamples,nativeDraftHelp,type NativeDraft} from "./aiBoardNativeDraft";
export default function BoardNativeDraftAssistant({kind,apply}:{kind:NativeDraft["kind"];apply:(command:string)=>string}){
 const [command,setCommand]=useState(""),[status,setStatus]=useState("");
 const submit=()=>{if(!command.trim())return;setStatus(apply(command));setCommand("");};
 return <details className="board-native-draft-assistant"><summary>AI-помощник · текущий редактор</summary>
  <div><input aria-label="Команда помощнику редактора" placeholder={nativeDraftExamples[kind]} value={command} onChange={event=>setCommand(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();event.stopPropagation();submit();}}}/>
  <button type="button" onClick={submit}>Применить к черновику</button></div>
  <small>{nativeDraftHelp[kind]}</small><br/><small>Проверьте поля и нажмите «Сохранить». Для отказа используйте «Отмена»: закрытие некоторых редакторов сохраняет изменения.</small>
  {status&&<p role="status">{status}</p>}
 </details>;
}
