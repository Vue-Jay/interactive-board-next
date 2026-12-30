import {useEffect,useRef,useState} from "react";
import {inspectLegacyRetainedRecovery,inspectMigrationRetainedRecovery,inspectPermissionRetainedRecovery,type LegacyRetainedRecovery,type MigrationRetainedRecovery,type PermissionRetainedRecovery} from "./legacyRetainedRecovery";

const labels={indexedWorkingCopy:"Рабочая копия IndexedDB",localWorkingCopy:"Рабочая копия localStorage",
  attachmentPending:"Заявки на вложения",attachmentDecisions:"Решения по вложениям",
  indexedRecoveryBackup:"Архив черновика IndexedDB",localRecoveryBackup:"Локальный архив черновика",
  localPendingMarker:"Отметка несохранённых изменений",localPendingBase:"Базовая версия черновика",
  rejectedStudentInserts:"Отдельно сохранённые объекты ученика",indexedPermissionArchive:"Сохранённый черновик",localPermissionArchive:"Резервная копия черновика",volatilePermissionDraft:"Изменения в открытой вкладке"} as const;

// Mounted only in the isolated fresh rollback editor or authenticated recovery entry.
export default function LegacyRetainedRecoveryMenu({board,account,migration=false,permission=false,volatileRaw=null,inline=false}:{board:string;account:string;migration?:boolean;permission?:boolean;volatileRaw?:string|null;inline?:boolean}){
  const [report,setReport]=useState<LegacyRetainedRecovery|MigrationRetainedRecovery|PermissionRetainedRecovery|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++},[]);
  const clear=()=>{generation.current++;setReport(null);setBusy(false);setError(false)};
  async function inspect(){
    const current=++generation.current;setBusy(true);setError(false);setReport(null);
    try{
      const data=permission?await inspectPermissionRetainedRecovery(board,account,volatileRaw):await (migration?inspectMigrationRetainedRecovery:inspectLegacyRetainedRecovery)(board,account);
      if(generation.current===current)setReport(data);
    }catch{if(generation.current===current)setError(true)}
    finally{if(generation.current===current)setBusy(false)}
  }
  function download(){
    if(!report||report.board!==board||report.account!==account)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download=(permission?"lektrus-permission-retained-":"lektrus-legacy-retained-")+board+".json";
    try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
  }
  const records=report?Object.entries(report.records):[];
  return <details className={inline?"legacy-draft-action":"lectris-layout-picker"} data-dismiss-outside
    onToggle={event=>{if(!event.currentTarget.open)clear()}}>
    <summary aria-label={permission?"Черновики после смены прав":"Старые черновики"} title={permission?"Черновики после смены прав":"Старые черновики"}>{permission?"Черновики после смены прав":inline?"Старые черновики":"Черновики"}</summary>
    <div className={inline?"topbar-menu-section":"lectris-layout-menu"} data-legacy-retained-recovery>
      <strong>{permission?"Несохранённые изменения":"Сохранённые данные старого редактора"}</strong>
      <span>{permission?"Эти изменения не появятся на доске сами. Их можно скачать.":"Только чтение. Не восстанавливаются автоматически."}</span>
      {migration&&<span>Проверяется только этот браузер и аккаунт. Проверьте остальные устройства отдельно.</span>}
      <button type="button" disabled={busy} onClick={()=>void inspect()}>{busy?"Чтение…":"Проверить черновики"}</button>
      {error&&<span role="alert">Не удалось проверить сохранённые данные.</span>}
      {records.map(([key,value])=><span key={key}>{labels[key as keyof typeof labels]}: {
        value.status==="present"?(permission?key==="volatilePermissionDraft"?"ещё не сохранено":"сохранено":value.raw.length+" симв."):value.status==="missing"?"нет данных":"недоступно"}</span>)}
      {records.some(([,value])=>value.status==="unavailable")&&<span role="alert">{permission?"Не все черновики удалось прочитать. Файл может быть неполным.":"Часть данных недоступна. Выгрузка будет неполной."}</span>}
      {records.some(([,value])=>value.status==="present")&&<>
        <span>Файл содержит локальные данные доски. Сами файлы вложений в него не входят.</span>
        <button type="button" onClick={download}>{permission?"Скачать черновики":"Выгрузить старые черновики JSON"}</button>
      </>}
    </div>
  </details>;
}
