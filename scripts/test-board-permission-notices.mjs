import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=name=>readFileSync(new URL("../src/"+name,import.meta.url),"utf8");
const out=ts.transpileModule(read("boardPermissionNotices.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api={};
new Function("exports","require",out)(api,()=>({}));
const expected={owner:"Теперь у вас права владельца доски.",co_teacher:"Теперь можно редактировать доску как преподаватель.",student:"Теперь можно рисовать и выполнять задания.",observer:"Права изменились: теперь только просмотр."};
for(const [role,title] of Object.entries(expected)){
 assert.equal(api.permissionReadyNotice(role,false),title);
 const has=api.permissionReadyNotice(role,true);
 assert.ok(has.startsWith(title));
 assert.ok(has.includes("Несохранённые изменения сохранены отдельно"));
 assert.ok(has.includes("не появятся на доске сами"));
 assert.ok(has.includes("Черновики после смены прав"));
 assert.doesNotMatch(has,/IndexedDB|localStorage|ревизи|JSON|серверн.*верс|история отмены/i);
}
assert.match(api.permissionPendingNotice(true,true),/не закрывайте доску/);
assert.match(api.permissionPendingNotice(false,true),/Доступ к доске закрыт/);
assert.equal(api.permissionPendingNotice(false,false),"Проверяем новые права доступа. Подождите немного.");
assert.match(api.unconfirmedSaveNotice(true),/Копия изменений сохранена в этом браузере/);
assert.match(api.unconfirmedSaveNotice(false),/Последние изменения могут быть потеряны/);
for(const yes of [true,false]){
 const msg=api.unconfirmedSaveNotice(yes);
 assert.ok(msg.includes("Сервер ещё не подтвердил последнее сохранение.")&&msg.includes("Выйти всё равно?"));
 assert.doesNotMatch(msg,/Последняя ошибка|Текущий этап|Supabase|HTTP|IndexedDB/);
}
assert.equal(api.permissionRecoveryReason("permission_archive_unavailable",0),"archive_unavailable");
assert.equal(api.permissionRecoveryReason("DO NOT LEAK arbitrary board contents",403),"access_unavailable");
assert.equal(api.permissionRecoveryReason("DO NOT LEAK",503),"server_unavailable");
assert.equal(api.permissionRecoveryReason("DO NOT LEAK",0),"other");
assert.equal(api.permissionRecoveryReason("constructor",0),"other");
assert.equal(api.permissionRecoveryReason("__proto__",0),"other");
assert.equal(api.boardSaveStage("ответ собственного сервера"),"server_response");
assert.equal(api.boardSaveStage("локальная копия"),"local_copy");
assert.equal(api.boardSaveStage("DO NOT LEAK"),"pending");
const app=read("BoardApp.tsx"),journal=read("selfhostApi.ts");
assert.match(app,/const hasPermissionDraft=fence\.raw!==null/);
assert.match(app,/permissionReadyNotice\(fence\.participant,hasPermissionDraft\)/);
assert.match(app,/history_reset:true/);
assert.match(app,/membershipRecovering&&membershipVolatileDraft!==null&&!membershipWrite\.current\.archived/);
assert.match(app,/now-previous\.at>=10000/);
assert.match(app,/notice\.durationMs-240/);
assert.match(app,/unconfirmedSaveNotice\(localBackupValid\.current\)/);
assert.doesNotMatch(app,/Права обновлены по серверу|Последняя ошибка \(/);
assert.match(journal,/permission_reason\?:import\("\.\/boardPermissionNotices"\)/);
assert.match(read("LegacyRetainedRecoveryMenu.tsx"),/key==="volatilePermissionDraft"\?"ещё не сохранено"/);
console.log("Human permission notices, actual draft warning, save risk and bounded journal metadata: PASS.");
