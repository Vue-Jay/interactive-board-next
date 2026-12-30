import type { BoardParticipantRole } from "./authStore";

// User copy is separate from the closed diagnostic vocabulary. Never insert
// a server error, a storage implementation name, or a revision ID here.
export const permissionReadyNotice=(role:BoardParticipantRole,hasDraft:boolean):string=>{
 const title:Record<BoardParticipantRole,string>={
  owner:"Теперь у вас права владельца доски.",
  co_teacher:"Теперь можно редактировать доску как преподаватель.",
  student:"Теперь можно рисовать и выполнять задания.",
  observer:"Права изменились: теперь только просмотр."
 };
 return title[role]+(hasDraft?" Несохранённые изменения сохранены отдельно и не появятся на доске сами. Их можно скачать из меню «Черновики после смены прав».":"");
};
export const permissionPendingNotice=(hasUnprotectedDraft:boolean,accessUnavailable=false):string=>
 hasUnprotectedDraft?"Не удалось сохранить черновик. Скачайте его из меню «Черновики после смены прав» и пока не закрывайте доску.":
 accessUnavailable?"Доступ к доске закрыт. Попросите владельца проверить ваши права.":
 "Проверяем новые права доступа. Подождите немного.";
export const permissionDraftExitNotice="Черновик ещё не сохранён. Скачайте его из меню «Черновики после смены прав» и не закрывайте доску, пока он не будет сохранён.";
export const unconfirmedSaveNotice=(localBackupValid:boolean):string=>
 "Сервер ещё не подтвердил последнее сохранение.\n"+
 (localBackupValid?"Копия изменений сохранена в этом браузере.":"Не удалось сохранить копию в браузере. Последние изменения могут быть потеряны. Лучше не закрывать доску.")+
 "\n\nВыйти всё равно? Последние изменения могут не попасть на общий сервер.";
export type PermissionRecoveryReason="hold_unavailable"|"archive_unavailable"|"role_changed"|"revision_advanced"|"archive_unsealed"|"access_unavailable"|"server_unavailable"|"other";
const recoveryReasons:Record<string,PermissionRecoveryReason>={
 permission_hold_unavailable:"hold_unavailable",
 permission_archive_unavailable:"archive_unavailable",
 permission_role_changed:"role_changed",
 permission_revision_advanced:"revision_advanced",
 permission_archive_unsealed:"archive_unsealed"
};
export function permissionRecoveryReason(message:string,status:number):PermissionRecoveryReason{
 if(status===401||status===403||status===404)return "access_unavailable";
 if(status>=500)return "server_unavailable";
 return Object.hasOwn(recoveryReasons,message)?recoveryReasons[message]:"other";
}
export type BoardSaveStage="attachment_check"|"server_response"|"local_copy"|"prepare"|"pending";
export function boardSaveStage(step:string):BoardSaveStage{
 if(step==="проверка новых вложений")return "attachment_check";
 if(step==="ответ собственного сервера"||step==="ответ Supabase")return "server_response";
 if(step==="локальная копия")return "local_copy";
 if(step==="подготовка"||step==="подготовка документа")return "prepare";
 return "pending";
}
