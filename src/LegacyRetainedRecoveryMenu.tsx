import {useEffect,useRef,useState} from "react";
import {inspectLegacyRetainedRecovery,inspectMigrationRetainedRecovery,type LegacyRetainedRecovery,type MigrationRetainedRecovery} from "./legacyRetainedRecovery";

const labels={indexedWorkingCopy:"Рабочая копия IndexedDB",localWorkingCopy:"Рабочая копия localStorage",
  attachmentPending:"Заявки на вложения",attachmentDecisions:"Решения по вложениям",
  indexedRecoveryBackup:"Архив черновика IndexedDB",localRecoveryBackup:"Локальный архив черновика",
  localPendingMarker:"Отметка несохранённых изменений",localPendingBase:"Базовая версия черновика",
  rejectedStudentInserts:"Отдельно сохранённые объекты ученика"} as const;

// Mounted only in the isolated fresh rollback editor or authenticated recovery entry.
export default function LegacyRetainedRecoveryMenu({board,account,migration=false,inline=false}:{board:string;account:string;migration?:boolean;inline?:boolean}){
  const [report,setReport]=useState<LegacyRetainedRecovery|MigrationRetainedRecovery|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++},[]);
  const clear=()=>{generation.current++;setReport(null);setBusy(false);setError(false)};
  async function inspect(){
    const current=++generation.current;setBusy(true);setError(false);setReport(null);
    try{
      const data=await (migration?inspectMigrationRetainedRecovery:inspectLegacyRetainedRecovery)(board,account);
      if(generation.current===current)setReport(data);
    }catch{if(generation.current===current)setError(true)}
    finally{if(generation.current===current)setBusy(false)}
  }
  function download(){
    if(!report||report.board!==board||report.account!==account)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="lektrus-legacy-retained-"+board+".json";
    // The browser may consume the blob after the click has returned. Keep
    // the local recovery bytes alive through a slow download handoff, then
    // release them even if the editor or its menu has since closed.
    try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),60000)}
  }
  const records=report?Object.entries(report.records):[];
  return <details className={inline?"legacy-draft-action":"lectris-layout-picker"} data-dismiss-outside
    onToggle={event=>{if(!event.currentTarget.open)clear()}}>
    <summary aria-label="Старые черновики" title="Старые черновики">{inline?"Старые черновики":"Черновики"}</summary>
    <div className={inline?"topbar-menu-section":"lectris-layout-menu"} data-legacy-retained-recovery>
      <strong>Сохранённые данные старого редактора</strong>
      <span>Только чтение. Не восстанавливаются автоматически.</span>
      {migration&&<span>Проверяется только этот браузер и аккаунт. Проверьте остальные устройства отдельно.</span>}
      <button type="button" disabled={busy} onClick={()=>void inspect()}>{busy?"Чтение…":"Проверить черновики"}</button>
      {error&&<span role="alert">Не удалось проверить сохранённые данные.</span>}
      {records.map(([key,value])=><span key={key}>{labels[key as keyof typeof labels]}: {
        value.status==="present"?value.raw.length+" симв.":value.status==="missing"?"нет данных":"недоступно"}</span>)}
      {records.some(([,value])=>value.status==="unavailable")&&<span role="alert">Часть данных недоступна. Выгрузка будет неполной.</span>}
      {records.some(([,value])=>value.status==="present")&&<>
        <span>Файл содержит локальные данные доски. Сами файлы вложений в него не входят.</span>
        <button type="button" onClick={download}>Выгрузить старые черновики JSON</button>
      </>}
    </div>
  </details>;
}
