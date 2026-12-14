import {useState} from "react";
import {AdminBoardOnline} from "./AdminBoardOnline";
import type {AdminBoardPresence} from "./selfhostApi";
import type {AdminBoardSummary} from "./boardStore";
import {isSelfhostBackendEnabled,selfhostAdminMigrationPreflight,selfhostAdminMigrationPrepare,selfhostAdminMigrationConfirm,selfhostAdminMigrationActivate,selfhostAdminRollbackPreflight,selfhostAdminRollback,type AdminMigrationRollback,type AdminMigrationPreflight} from "./selfhostApi";
const labels={legacy:"Legacy",native:"Маркер native vNext",imported:"Импорт vNext / переход",frozen:"Запись заморожена",unknown:"Не определён"} as const;
const reasons:Record<string,string>={
 not_legacy:"Доска не является обычной Legacy-доской.",
 no_document:"Нет сохранённой версии документа.",
 active_legacy_sockets:"Доска сейчас открыта участниками. Повторите после завершения урока.",
 ordinary_editor_subset:"На доске есть типы объектов, которые пока нельзя перенести в обычный редактор.",
 migration_hidden_objects:"Есть скрытые объекты. Их перенос пока не поддерживается.",
 migration_grouped_objects:"Есть сгруппированные объекты. Их перенос пока не поддерживается.",
 migration_nested_ink:"Есть объекты со встроенными рукописными штрихами.",
 migration_object_geometry:"Геометрия или поля одного из объектов несовместимы с новым редактором.",
 pilot_raster_pixel_capacity:"Изображения превышают безопасный лимит декодирования (32 млн пикселей суммарно, 16 млн на файл).",
 pilot_raster_unsupported_mime:"Есть изображение неподдерживаемого формата.",
 pilot_unsupported_legacy_object:"Есть неподдержанные типы объектов.",
 preliminary_only:"Предварительная проверка пройдена. Нужна проверка замороженной копии и отката.",
 source_changed:"Сохранённая версия изменилась. Повторите проверку.",
 attachment_backup_required:"Для переноса вложений требуется отдельная резервная копия файлов.",
 attachment_backup_capacity:"Суммарный размер вложений превышает 32 МиБ. Копия не создана.",
 document_and_assets_prepared:"Копия документа и проверенных вложений записана на сервере. Доска остаётся на Legacy.",
 document_prepared_only:"Копия сохранённого документа записана на сервере. Доска остаётся на Legacy.",
 migration_policy_confirmed:"Политика сохранения черновиков подтверждена на 10 минут. Это не переключение движка.",
 migration_preparation_required:"Сначала сохраните резервную копию.",
 pending_attachment_approvals:"Есть ожидающие согласования вложения. Завершите согласование.",
 migration_clearance_required:"Подтверждение устарело. Повторите проверку.",
 migration_backup_invalid:"Резервная копия не прошла проверку целостности.",
 migration_activation_disabled:"Серверный допуск к миграции выключен.",
 migration_rollback_disabled:"Серверный допуск к обратной миграции недоступен.",
 migration_rollback_active_sessions:"Закройте доску на всех подключённых устройствах и повторите проверку.",
 migration_rollback_changed:"Доска или участники изменились. Повторите проверку отката.",
 migration_rollback_import_required:"Нет подходящего импортированного источника.",
 migration_activated:"Доска переключена на vNext. Постоянный допуск записан на сервере.",
 migration_rollback:"Доска восстановлена на старом редакторе.",
 migration_activated_test:"Доска переключена на vNext на тестовом стенде. Исходный документ сохранён."
};
export default function AdminBoardMigrationPanel({boards,presence,loaded,onOpenBoard,onCopyId,onJournal,journalBusy,query,onQuery,filter,onFilter}:{boards:AdminBoardSummary[];presence?:AdminBoardPresence|null;loaded:boolean;onOpenBoard:(board:AdminBoardSummary)=>void;onCopyId:(id:string)=>Promise<void>;onJournal:(id:string)=>Promise<void>;journalBusy:string|null;query:string;onQuery:(value:string)=>void;filter:string;onFilter:(value:string)=>void}){
 const [busy,setBusy]=useState<string|null>(null);
 const [ack,setAck]=useState<Record<string,boolean>>({});
 const [reverseAck,setReverseAck]=useState<Record<string,boolean>>({});
 const [reverse,setReverse]=useState<Record<string,AdminMigrationRollback>>({});
 const [results,setResults]=useState<Record<string,AdminMigrationPreflight>>({}),[error,setError]=useState("");
 const search=query.trim().toLocaleLowerCase("ru");
 const rows=boards.filter(b=>(filter==="all"||(b.engineMarker??"unknown")===filter)&&(!search||[b.id,b.title,b.ownerName,b.ownerEmail].join(" ").toLocaleLowerCase("ru").includes(search)));
 const check=async(b:AdminBoardSummary)=>{
  if(busy||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy")return;
  setBusy(b.id);setError("");setAck(old=>({...old,[b.id]:false}));setResults(old=>{const next={...old};delete next[b.id];return next});
  try{const result=await selfhostAdminMigrationPreflight(b.id);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setResults(old=>({...old,[b.id]:result}))}
  catch(e){setError(e instanceof Error?e.message:"Не удалось выполнить проверку")}
  finally{setBusy(null)}
 };
 const prepare=async(b:AdminBoardSummary)=>{
  const prior=results[b.id];
  if(busy||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy"||prior?.status!=="candidate"||prior.version===null||!prior.source_digest||(prior.asset_count!==0&&!prior.attachment_digest))return;
  setBusy(b.id);setError("");
  try{const result=await selfhostAdminMigrationPrepare(b.id,prior.version,prior.source_digest,prior.attachment_digest);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setResults(old=>({...old,[b.id]:result}))}
  catch(e){setResults(old=>{const next={...old};delete next[b.id];return next});setError(e instanceof Error?e.message:"Не удалось сохранить копию")}
  finally{setBusy(null)}
 };
 const confirm=async(b:AdminBoardSummary)=>{
  const prior=results[b.id];
  if(busy||!ack[b.id]||b.engineMarker!=="legacy"||prior?.status!=="prepared"||prior.version===null||!prior.source_digest)return;
  setBusy(b.id);setError("");setAck(old=>({...old,[b.id]:false}));
  try{const result=await selfhostAdminMigrationConfirm(b.id,prior.version,prior.source_digest,prior.attachment_digest);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setResults(old=>({...old,[b.id]:result}))}
  catch(e){setResults(old=>{const next={...old};delete next[b.id];return next});setError(e instanceof Error?e.message:"Не удалось подтвердить подготовку")}
  finally{setBusy(null)}
 };
 const activate=async(b:AdminBoardSummary)=>{
  const prior=results[b.id];
  if(busy||b.engineMarker!=="legacy"||prior?.status!=="confirmed"||!prior.activation_available||prior.version===null||!prior.source_digest||!prior.clearance_id)return;
  if(!window.confirm("Переключить эту доску на vNext? Старые черновики не будут отправлены автоматически."))return;
  setBusy(b.id);setError("");
  try{const result=await selfhostAdminMigrationActivate(b.id,prior.version,prior.source_digest,prior.clearance_id,prior.attachment_digest);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setResults(old=>({...old,[b.id]:result}))}
  catch(e){setResults(old=>{const next={...old};delete next[b.id];return next});setError(e instanceof Error?e.message:"Не удалось переключить доску")}
  finally{setBusy(null)}
 };
 const reviewRollback=async(b:AdminBoardSummary)=>{
  if(busy||!isSelfhostBackendEnabled())return;
  setBusy(b.id);setError("");setReverseAck(old=>({...old,[b.id]:false}));
  setReverse(old=>{const next={...old};delete next[b.id];return next});
  try{const result=await selfhostAdminRollbackPreflight(b.id);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setReverse(old=>({...old,[b.id]:result}))}
  catch(e){setError(e instanceof Error?e.message:"Не удалось проверить откат")}
  finally{setBusy(null)}
 };
 const executeRollback=async(b:AdminBoardSummary)=>{
  const prior=reverse[b.id];
  if(busy||!reverseAck[b.id]||prior?.status!=="candidate")return;
  if(!window.confirm("Вернуть доску на старый редактор? Неподтверждённые операции нового движка останутся в прежней очереди без автоматического переноса."))return;
  setBusy(b.id);setError("");setReverseAck(old=>({...old,[b.id]:false}));
  try{const result=await selfhostAdminRollback(b.id,prior);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setReverse(old=>({...old,[b.id]:result}))}
  catch(e){setReverse(old=>{const next={...old};delete next[b.id];return next});setError(e instanceof Error?e.message:"Не удалось выполнить откат")}
  finally{setBusy(null)}
 };
 return <section className="admin-migration-panel" aria-label="Миграция досок">
  <header><h2>Миграция досок</h2><p>Предварительная проверка без записи в доски. Маркеры показывают состояние хранения, а не доступность активного движка.</p></header>
  <div className="admin-migration-summary">{Object.entries(labels).map(([key,label])=><span key={key}>{label}: {boards.filter(b=>(b.engineMarker??"unknown")===key).length}</span>)}</div>
  <p>Проверяется сохранённая версия, геометрия, типы объектов, содержимое файлов и лимиты. Доски с открытым legacy-соединением пропускаются. Сервер не может проверить несохранённые изменения на отключённых устройствах. Перед переносом участники должны сохранить работу и проверить черновики на каждом устройстве. Переключение доступно только по явному подтверждению администратора и при включённом серверном допуске. После проверки совместимой доски можно сохранить копию документа и использованных изображений (до 32 МиБ файлов и 32 млн декодируемых пикселей суммарно, без отдельного ограничения числа изображений). PDF и другие неподдержанные объекты пока блокируют подготовку. Это не переключает движок. Поддерживаются только проверенные типы объектов; остальные доски остаются на Legacy.</p>
  {!isSelfhostBackendEnabled()&&<p role="status">Предварительная проверка доступна только на self-hosted сервере.</p>}
  <div className="admin-user-filters"><input type="search" aria-label="Поиск досок для миграции" placeholder="Название, владелец или ID" value={query} onChange={e=>onQuery(e.target.value)}/><select aria-label="Фильтр движка" value={filter} onChange={e=>onFilter(e.target.value)}><option value="all">Все доски</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div>
  {error&&<p role="alert">{error}</p>}
  <div className="admin-board-list">{rows.map(b=>{
   const result=results[b.id],rollback=reverse[b.id];
   return <article className="admin-board-card" key={b.id}><div className="admin-board-main"><div><strong>{b.title}</strong><AdminBoardOnline users={presence?presence[b.id]??[]:undefined}/><span>{b.ownerName}</span><div className="admin-board-id"><code>{b.id}</code><button type="button" className="boards-secondary" aria-label="Скопировать ID доски" onClick={()=>void onCopyId(b.id)}>Копировать ID</button>{isSelfhostBackendEnabled()&&<button type="button" className="boards-secondary" disabled={!!journalBusy} aria-label="Выгрузить журнал синхронизации" onClick={()=>void onJournal(b.id)}>{journalBusy===b.id?"Выгружаем…":"Журнал"}</button>}</div><small>{labels[b.engineMarker??"unknown"]}</small>{result&&<p className="admin-migration-status" role="status">{result.status==="activated"?"Переключена на vNext":result.status==="confirmed"?"Подготовка подтверждена":result.status==="prepared"?(result.attachment_digest?"Копия документа и вложений сохранена":"Копия документа сохранена"):result.status==="candidate"?"Кандидат для проверки на копии":"Не допущена к предварительному переносу"} · версия {result.version??"—"} · {reasons[result.reason]??result.reason}{result.object_count!==undefined?` · объектов: ${result.object_count}, вложений: ${result.asset_count}`:""}{result.attachment_bytes!==undefined?` · ${(result.attachment_bytes/1048576).toFixed(2)} МиБ`:""}</p>}{result?.status==="prepared"&&<label><input type="checkbox" checked={!!ack[b.id]} disabled={!!busy} onChange={e=>setAck(old=>({...old,[b.id]:e.target.checked}))}/> Проверенные устройства сохранили работу. Понимаю, что офлайн-черновики других устройств не проверены и не будут автоматически перенесены.</label>}{rollback&&<p role="status">{rollback.status==="restored"?(rollback.reason==="migration_rollback"?"Возвращена на старый редактор":"Возвращена на старый редактор (тест)"):rollback.status==="candidate"?`Откат проверен: версия ${rollback.version}, журнал ${rollback.head}`:reasons[rollback.reason]??rollback.reason}</p>}{rollback?.status==="candidate"&&<label><input type="checkbox" checked={!!reverseAck[b.id]} disabled={!!busy} onChange={e=>setReverseAck(old=>({...old,[b.id]:e.target.checked}))}/> Участники завершили работу и проверили устройства. История vNext сохраняется отдельно; несохранённые операции не отправляются автоматически.</label>}{result?.status==="confirmed"&&result.expires_at&&<small>Подтверждение до {new Date(result.expires_at).toLocaleTimeString("ru-RU")}. Движок не переключён.</small>}</div></div><div className="admin-migration-actions"><button type="button" className="boards-secondary" disabled={!!busy||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy"||result?.status==="activated"} onClick={()=>void check(b)}>{busy===b.id?"Проверяем…":"Проверить совместимость"}</button>{result?.status==="candidate"&&(result.asset_count===0||!!result.attachment_digest)&&<button type="button" className="boards-secondary" disabled={!!busy||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy"} onClick={()=>void prepare(b)}>{result.attachment_digest?"Сохранить документ и вложения":"Сохранить копию документа"}</button>}{result?.status==="prepared"&&<button type="button" className="boards-secondary" disabled={!!busy||!ack[b.id]||b.engineMarker!=="legacy"} onClick={()=>void confirm(b)}>Подтвердить подготовку</button>}{result?.status==="confirmed"&&result.activation_available&&<button type="button" className="boards-secondary" disabled={!!busy} onClick={()=>void activate(b)}>{result.persistent_available?"Переключить доску на vNext":"Переключить тестовую доску на vNext"}</button>}{isSelfhostBackendEnabled()&&(b.engineMarker==="imported"||result?.status==="activated")&&rollback?.status!=="restored"&&<button type="button" className="boards-secondary" disabled={!!busy} onClick={()=>void reviewRollback(b)}>Проверить обратную миграцию</button>}{rollback?.status==="candidate"&&<button type="button" className="boards-secondary" disabled={!!busy||!reverseAck[b.id]} onClick={()=>void executeRollback(b)}>{rollback.persistent?"Вернуть доску на Legacy":"Вернуть тестовую доску на Legacy"}</button>}<button type="button" className="students-primary" onClick={()=>onOpenBoard(b)}>Открыть</button></div></article>
  })}</div>
  {loaded&&!rows.length&&<p>Доски не найдены.</p>}
 </section>
}
