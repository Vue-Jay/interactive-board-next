import {useState} from "react";
import {nativeDraftExamples,nativeDraftHelp,type NativeDraft} from "./aiBoardNativeDraft";
export default function BoardNativeDraftAssistant({kind,apply,help,live=false}:{kind:NativeDraft["kind"]|"graph"|"subject";apply:(command:string)=>string;help?:string;live?:boolean}){
 const [command,setCommand]=useState(""),[status,setStatus]=useState("");
 const submit=()=>{if(!command.trim())return;setStatus(apply(command));setCommand("");};
 return <details className="board-native-draft-assistant"><summary>AI-помощник · текущий редактор</summary>
  <div><input aria-label="Команда помощнику редактора" placeholder={kind==="graph"?"Замени функцию: y=x^2-4":kind==="subject"?"Введите точную команду":nativeDraftExamples[kind]} value={command} onChange={event=>setCommand(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();event.stopPropagation();submit();}}}/>
  <button type="button" onClick={submit}>{live?(kind==="subject"?"Применить к схеме":"Применить к графику"):"Применить к черновику"}</button></div>
  <small>{help??(kind==="graph"||kind==="subject"?"":nativeDraftHelp[kind])}</small><br/><small>{live?"Существующий объект меняется сразу; «Готово» закрывает редактор. Новое построение сохраняется отдельной кнопкой.":"Проверьте поля и нажмите «Сохранить». Для отказа используйте «Отмена»: закрытие некоторых редакторов сохраняет изменения."}</small>
  {status&&<p role="status">{status}</p>}
 </details>;
}
