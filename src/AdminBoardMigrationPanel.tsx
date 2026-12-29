import {useEffect,useRef,useState} from "react";
import {AdminBoardOnline} from "./AdminBoardOnline";
import type {AdminBoardPresence} from "./selfhostApi";
import type {AdminBoardSummary} from "./boardStore";
import {SelfhostHttpError,isSelfhostBackendEnabled,selfhostAdminMigrationPreflight,selfhostAdminMigrationPrepare,selfhostAdminMigrationConfirm,selfhostAdminMigrationActivate,selfhostAdminRollbackPreflight,selfhostAdminRollback,type AdminMigrationRollback,type AdminMigrationPreflight} from "./selfhostApi";
const labels={legacy:"Legacy",native:"Маркер native vNext",imported:"Импорт vNext / переход",frozen:"Запись заморожена",unknown:"Не определён"} as const;
const reasons:Record<string,string>={
 not_legacy:"Доска не является обычной Legacy-доской.",
 no_document:"Нет сохранённой версии документа.",
 active_legacy_sockets:"Доска сейчас открыта участниками. Повторите после завершения урока.",
 ordinary_editor_subset:"На доске есть типы объектов, которые пока нельзя перенести в обычный редактор.",
 migration_hidden_objects:"Есть скрытые объекты. Их перенос пока не поддерживается.",
 migration_grouped_objects:"Есть сгруппированные объекты. Их перенос пока не поддерживается.",
 migration_pdf_source:"В исходной доске есть PDF. Перенос страниц и вложений пока не прошёл проверку.",
 migration_nested_ink:"Содержимое одного стикера с рисунками превышает 384 КиБ. Исходная доска сохранена.",
 invalid_native_connector_binding:"Проверьте параметры привязки соединительной линии к объекту.",
 invalid_native_connector_target:"Соединительная линия привязана к неподдерживаемому объекту.",
 invalid_native_connector_endpoint:"Конец соединительной линии выходит за рамки её области.",
 migration_connector_geometry:"Проверьте концы соединительных линий, их стиль и привязки к объектам.",
 invalid_native_size:"Содержимое отдельного объекта превышает 8 КиБ или содержит недопустимый символ.",
 invalid_native_raster:"У изображения есть неподдерживаемые параметры обрезки или масштаба.",
 invalid_native_style:"Стиль текста или фигуры не поддерживается новым редактором.",
 invalid_native_body:"Проверьте данные автора, текст и параметры блокировки объекта.",
 invalid_object_motion_geometry:"Размеры или положение объекта выходят за допустимые границы.",
 pilot_encoded_capacity:"Не хватает места для безопасного обратного переноса в пределах 24 МиБ.",
 migration_document_format:"Проверьте название, предмет и положение камеры. Откройте и сохраните доску в старом редакторе.",
 migration_object_geometry:"Геометрия или поля одного из объектов несовместимы с новым редактором.",
 pilot_invalid_sticker_ink:"Повреждены данные рисунка внутри стикера.",
 pilot_raster_pixel_capacity:"Изображения превышают безопасный лимит декодирования (до 16 млн пикселей на файл, до 256 млн суммарно, до 8192 по каждой стороне).",
 pilot_raster_source_mismatch:"Формат или описание изображения не соответствует проверенному вложению. Исходная доска сохранена.",
 mixed_asset_missing:"В хранилище не найдено вложение доски.",
 mixed_asset_digest:"Контрольная сумма вложения изменилась. Требуется проверка файла.",
 pilot_raster_unsupported_mime:"Есть изображение неподдерживаемого формата.",
 pilot_unsupported_legacy_object:"Есть неподдержанные типы объектов.",
 preliminary_only:"Совместимость проверена. Подтвердите сохранение работы и запустите перенос.",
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
 const [phase,setPhase]=useState("");
 const [ack,setAck]=useState<Record<string,boolean>>({});
 const [reverseAck,setReverseAck]=useState<Record<string,boolean>>({});
 const [reverse,setReverse]=useState<Record<string,AdminMigrationRollback>>({});
 const [results,setResults]=useState<Record<string,AdminMigrationPreflight>>({}),[error,setError]=useState("");
 const [failures,setFailures]=useState<Record<string,string>>({});
 const [batch,setBatch]=useState<AdminMigrationPreflight[]>([]);
 const [batchAck,setBatchAck]=useState(false);
 const [report,setReport]=useState("");
 const stopped=useRef(false);
 useEffect(()=>()=>{stopped.current=true},[]);
 const clearBatch=()=>{setBatch([]);setBatchAck(false);setReport("")};
 useEffect(clearBatch,[query,filter]);
 const forwardPaused=boards.some(b=>b.migrationForwardPaused===true);
 const search=query.trim().toLocaleLowerCase("ru");
 const rows=boards.filter(b=>(filter==="all"||(b.engineMarker??"unknown")===filter)&&(!search||[b.id,b.title,b.ownerName,b.ownerEmail].join(" ").toLocaleLowerCase("ru").includes(search)));
 const legacy=rows.filter(b=>!forwardPaused&&b.engineMarker==="legacy"&&results[b.id]?.status!=="activated"&&reverse[b.id]?.status!=="restored");
 const selected=new Set(batch.map(item=>item.board_id));
 const visible=new Set(legacy.map(b=>b.id));
 const batchCurrent=batch.length>0&&batch.every(item=>visible.has(item.board_id)&&results[item.board_id]===item);
 const scan=async()=>{
  if(forwardPaused||busy||!isSelfhostBackendEnabled())return;
  clearBatch();setBusy("batch");setError("");setAck({});stopped.current=false;
  // Remove obsolete results before the first request. A failed or
  // cancelled scan must never leave a previous approval actionable.
  setFailures({});
  setResults(old=>{
   const next={...old};
   for(const b of legacy)delete next[b.id];
   return next;
  });
  let failed=0;
  const candidates:AdminMigrationPreflight[]=[];
  try{
   for(const [index,b] of legacy.entries()){
    if(stopped.current)return;
    setPhase(`Проверяем ${index+1} из ${legacy.length} · ${b.title}`);
    let item:AdminMigrationPreflight;
    try{item=await selfhostAdminMigrationPreflight(b.id)}
    catch(e){
     if(e instanceof SelfhostHttpError&&[401,403,429].includes(e.status))throw e;
     const message=e instanceof Error?e.message:"Не удалось проверить доску";
     setFailures(old=>({...old,[b.id]:message}));
     failed++;
     continue;
    }
    if(stopped.current)return;
    if(item.board_id!==b.id)throw Error("Несовпадение ID результата");
    setResults(old=>({...old,[b.id]:item}));
    if(item.status==="candidate"&&item.editable_objects===true&&item.version!==null&&item.source_digest&&
       (item.asset_count===0||item.attachment_digest))candidates.push(item);
   }
   if(!stopped.current){
    setBatch(candidates);
    setReport(`Проверено ${legacy.length-failed} из ${legacy.length}. С полным редактированием можно перенести ${candidates.length}. Несовместимых или ограниченных ${legacy.length-failed-candidates.length}. Ошибок проверки ${failed}.`);
   }
  }catch(e){setError(e instanceof Error?e.message:"Не удалось проверить список")}
  finally{setPhase("");setBusy(null)}
 };
 const check=async(b:AdminBoardSummary)=>{
  if(forwardPaused||busy||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy")return;
  setFailures(old=>{const next={...old};delete next[b.id];return next});
  clearBatch();setBusy(b.id);setError("");setAck(old=>({...old,[b.id]:false}));setResults(old=>{const next={...old};delete next[b.id];return next});
  try{const result=await selfhostAdminMigrationPreflight(b.id);if(result.board_id!==b.id)throw Error("Несовпадение ID результата");setResults(old=>({...old,[b.id]:result}))}
  catch(e){setError(e instanceof Error?e.message:"Не удалось выполнить проверку")}
  finally{setBusy(null)}
 };
 const migrate=async(b:AdminBoardSummary)=>{
  const prior=results[b.id];
  if(forwardPaused||busy||!ack[b.id]||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy"||prior?.status!=="candidate"||prior.version===null||!prior.source_digest||(prior.asset_count!==0&&!prior.attachment_digest))return;
  clearBatch();setBusy(b.id);setError("");setAck(old=>({...old,[b.id]:false}));
  try{await transfer(prior)}
  catch(e){setError(e instanceof Error?e.message:"Не удалось перенести доску. Повторите проверку.")}
  finally{setPhase("");setBusy(null)}
 };
 // Each step is bound to the exact version, document and asset inventory
 // reviewed by the administrator. Never substitute a newer preflight.
 const transfer=async(prior:AdminMigrationPreflight,progress="")=>{
  const {board_id:id,version,source_digest:digest,attachment_digest:attachment}=prior;
  if(version===null||!digest)throw Error(reasons.source_changed);
  const accept=(result:AdminMigrationPreflight,expected:AdminMigrationPreflight["status"])=>{
   if(result.board_id!==id)throw Error("Несовпадение ID результата");
   if(result.status!=="blocked"){
    if(result.status!==expected)throw Error("Неожиданный этап миграции");
    if(result.version!==version||result.source_digest!==digest||(result.attachment_digest??null)!==(attachment??null))
     throw Error(reasons.source_changed);
    if(progress&&expected!=="confirmed"&&result.editable_objects!==true)throw Error(reasons.source_changed);
   }
   setResults(old=>({...old,[id]:result}));
   return result.status===expected;
  };
  try{
   setPhase(progress+"Сохраняем резервную копию…");
   if(!accept(await selfhostAdminMigrationPrepare(id,version,digest,attachment),"prepared"))return false;
   setPhase(progress+"Проверяем резервную копию…");
   const confirmed=await selfhostAdminMigrationConfirm(id,version,digest,attachment);
   if(!accept(confirmed,"confirmed"))return false;
   if(!confirmed.activation_available||!confirmed.clearance_id||(progress&&!confirmed.persistent_available)){
    setError(reasons.migration_activation_disabled);
    stopped.current=true;
    return false;
   }
   setPhase(progress+"Переключаем на vNext…");
   return accept(await selfhostAdminMigrationActivate(id,version,digest,confirmed.clearance_id,attachment),"activated");
  }catch(e){
   setResults(old=>{const next={...old};delete next[id];return next});
   throw e;
  }
 };
 const runBatch=async()=>{
  if(forwardPaused||busy||!batchCurrent||!batchAck||!isSelfhostBackendEnabled())return;
  setBusy("batch");setError("");setAck({});clearBatch();stopped.current=false;
  let completed=0,checked=0;
  try{
   for(const item of batch){
    if(stopped.current)break;
    if(await transfer(item,`${checked+1} из ${batch.length} · `))completed++;
    checked++;
   }
  }catch(e){setError(e instanceof Error?e.message:"Перенос прерван. Повторите проверку.")}
  finally{
   setReport(`Перенесено ${completed} из ${batch.length}. Пропущено ${checked-completed}. Без подтверждённого результата ${batch.length-checked}.`);
   setPhase("");setBusy(null);
  }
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
  {forwardPaused?<p role="status">Переход на vNext приостановлен. Список и открытие досок, журналы и доступный обратный переход на Legacy сохранены.</p>:<p>Поиск и фильтр определяют список для проверки. Пакетный перенос включает только доски с полным редактированием. Перед переключением участники должны сохранить работу и проверить черновики на своих устройствах. Сервер сохраняет и проверяет резервную копию каждой доски и вложений (до 32 МиБ, до 16 млн пикселей на файл и 256 млн суммарно). Открытые доски, PDF и неподдержанные объекты остаются на Legacy.</p>}
  {!isSelfhostBackendEnabled()&&<p role="status">Предварительная проверка доступна только на self-hosted сервере.</p>}
  <div className="admin-user-filters"><input type="search" disabled={!!busy} aria-label="Поиск досок для миграции" placeholder="Название, владелец или ID" value={query} onChange={e=>onQuery(e.target.value)}/><select disabled={!!busy} aria-label="Фильтр движка" value={filter} onChange={e=>onFilter(e.target.value)}><option value="all">Все доски</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div>
  {!forwardPaused&&loaded&&isSelfhostBackendEnabled()&&<div className="admin-migration-batch">
   <button type="button" className="boards-secondary" disabled={!!busy||!legacy.length} onClick={()=>void scan()}>Проверить все Legacy в списке ({legacy.length})</button>
   {busy==="batch"&&<><span role="status">{phase}</span><button type="button" className="boards-secondary" onClick={()=>{stopped.current=true;setReport("Остановка после текущей доски.")}}>Остановить после текущей</button></>}
   {report&&<span role="status">{report}</span>}
   {batchCurrent&&<><label><input type="checkbox" checked={batchAck} disabled={!!busy} onChange={e=>setBatchAck(e.target.checked)}/> Для всех отмеченных досок работа сохранена на проверенных устройствах. Офлайн-черновики других устройств не проверены и автоматически не переносятся.</label>
    <button type="button" className="students-primary" disabled={!!busy||!batchAck} onClick={()=>void runBatch()}>Перенести на vNext ({batch.length})</button></>}
  </div>}
  {error&&<p role="alert">{error}</p>}
  <div className="admin-board-list">{rows.map(b=>{
   const result=results[b.id],rollback=reverse[b.id];
   return <article className="admin-board-card" key={b.id}><div className="admin-board-main"><div><strong>{b.title}</strong><AdminBoardOnline users={presence?presence[b.id]??[]:undefined}/><span>{b.ownerName}</span><div className="admin-board-id"><code>{b.id}</code><button type="button" className="boards-secondary" aria-label="Скопировать ID доски" onClick={()=>void onCopyId(b.id)}>Копировать ID</button>{isSelfhostBackendEnabled()&&<button type="button" className="boards-secondary" disabled={!!journalBusy} aria-label="Выгрузить журнал синхронизации" onClick={()=>void onJournal(b.id)}>{journalBusy===b.id?"Выгружаем…":"Журнал"}</button>}</div><small>{labels[rollback?.status==="restored"?"legacy":result?.status==="activated"?"imported":b.engineMarker??"unknown"]}</small>
   {failures[b.id]&&<p role="alert">Проверка не завершена. {failures[b.id]}</p>}
   {batchCurrent&&selected.has(b.id)&&<strong>В списке переноса</strong>}
   {result?.status==="candidate"&&result.editable_objects===false&&<p>Только ограниченный режим. Объекты можно перемещать без редактирования содержимого. В пакетный перенос доска не включена.</p>}
   {result&&<p className="admin-migration-status" role="status">{result.status==="activated"?"Переключена на vNext":result.status==="confirmed"?"Подготовка подтверждена":result.status==="prepared"?(result.attachment_digest?"Копия документа и вложений сохранена":"Копия документа сохранена"):result.status==="candidate"?"Совместимость проверена":"Не допущена к предварительному переносу"} · версия {result.version??"—"} · {result.status==="candidate"&&result.editable_objects===false?"Частичная совместимость. Штрихи можно редактировать, остальные объекты можно только перемещать. Доска исключена из массового переноса.":reasons[result.reason]??result.reason}{result.sticker_count!==undefined?` · стикеров с рисунками: ${result.sticker_count}, точек: ${result.sticker_points}`:""}{result.object_count!==undefined?` · объектов: ${result.object_count}, вложений: ${result.asset_count}`:""}{result.attachment_bytes!==undefined?` · ${(result.attachment_bytes/1048576).toFixed(2)} МиБ`:""}</p>}{!forwardPaused&&result?.status==="candidate"&&<label><input type="checkbox" checked={!!ack[b.id]} disabled={!!busy} onChange={e=>setAck(old=>({...old,[b.id]:e.target.checked}))}/> Проверенные устройства сохранили работу. Понимаю, что офлайн-черновики других устройств не проверены и не будут автоматически перенесены.</label>}{rollback&&<p role="status">{rollback.status==="restored"?(rollback.reason==="migration_rollback"?"Возвращена на старый редактор":"Возвращена на старый редактор (тест)"):rollback.status==="candidate"?`Откат проверен: версия ${rollback.version}, журнал ${rollback.head}`:reasons[rollback.reason]??rollback.reason}</p>}{rollback?.status==="candidate"&&<label><input type="checkbox" checked={!!reverseAck[b.id]} disabled={!!busy} onChange={e=>setReverseAck(old=>({...old,[b.id]:e.target.checked}))}/> Участники завершили работу и проверили устройства. История vNext сохраняется отдельно; несохранённые операции не отправляются автоматически.</label>}{result?.status==="confirmed"&&result.expires_at&&<small>Подтверждение до {new Date(result.expires_at).toLocaleTimeString("ru-RU")}. Движок не переключён.</small>}</div></div><div className="admin-migration-actions">{!forwardPaused&&<button type="button" className="boards-secondary" disabled={!!busy||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy"||result?.status==="activated"} onClick={()=>void check(b)}>{busy===b.id&&!phase?"Проверяем…":"Проверить совместимость"}</button>}{!forwardPaused&&result?.status==="candidate"&&(result.asset_count===0||!!result.attachment_digest)&&<button type="button" className="boards-secondary" disabled={!!busy||!ack[b.id]||!isSelfhostBackendEnabled()||b.engineMarker!=="legacy"} onClick={()=>void migrate(b)}>Переключить на vNext</button>}{busy===b.id&&phase&&<small role="status">{phase}</small>}{isSelfhostBackendEnabled()&&(b.engineMarker==="imported"||result?.status==="activated")&&rollback?.status!=="restored"&&<button type="button" className="boards-secondary" disabled={!!busy} onClick={()=>void reviewRollback(b)}>Проверить обратную миграцию</button>}{rollback?.status==="candidate"&&<button type="button" className="boards-secondary" disabled={!!busy||!reverseAck[b.id]} onClick={()=>void executeRollback(b)}>{rollback.persistent?"Вернуть доску на Legacy":"Вернуть тестовую доску на Legacy"}</button>}<button type="button" className="students-primary" disabled={!!busy} onClick={()=>onOpenBoard(b)}>Открыть</button></div></article>
  })}</div>
  {loaded&&!rows.length&&<p>Доски не найдены.</p>}
 </section>
}
