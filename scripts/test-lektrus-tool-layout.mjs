import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const entry=read("src/appEntry.tsx");
const layoutCss=read("src/lektrusToolLayout.css");
const css=layoutCss+"\n"+read("src/App.css");
const app=read("src/BoardApp.tsx");
assert.ok(entry.indexOf("lektrusCanvasChrome.css")<entry.indexOf("lektrusToolLayout.css"));
assert.equal((css.match(/{/g)||[]).length,(css.match(/}/g)||[]).length);
for(const term of ["min-width:1101px","max-width:1100px","orientation:landscape",
  "min-width:701px","max-width:700px","max-height:450px",
  "prefers-reduced-motion:reduce","justify-content:flex-start!important",
  "overflow-y:auto!important","left:calc(70px + env(safe-area-inset-left",
  "right:max(9px,env(safe-area-inset-right",
  "body .workspace nav.mobile-board-tools",
  "body .workspace .toolbar.compact-toolbar",
  "body .workspace section.mobile-tools-sheet"])assert.ok(css.includes(term),"Missing "+term);
for(const term of ['<nav className="mobile-board-tools"',
  'className="mobile-tools-sheet"','ref={adaptiveToolbarRef}',
  'onClick={()=>setMobileToolsOpen(v=>!v)}'])assert.ok(app.includes(term),"Lost existing behavior "+term);
assert.doesNotMatch(layoutCss,/\.board-object\b|\.viewer-ink-canvas\b|\.object-pen\b/);

// Menu organization and tile geometry regressions.
const newMobileActionMenu=app.indexOf('<details className="topbar-more-menu" data-dismiss-outside>');
const oldActionsSection=app.indexOf('<div className="mobile-tools-group"><span>Действия с доской</span>');
const toolSheetPos=app.indexOf('className="mobile-tools-sheet"');
assert.ok(newMobileActionMenu>=0 && newMobileActionMenu<toolSheetPos,
  "Board actions must be in a separate top bar menu");
assert.equal(oldActionsSection,-1,"Board actions should not be in the tool catalogue");
const newMobileActionMenuEnd=app.indexOf('</details>',newMobileActionMenu);
assert.ok(newMobileActionMenuEnd>newMobileActionMenu,"Board action menu must be closed");
for(const text of ["Управление доской","История изменений","Презентация","Экспорт PNG","Сохранить как шаблон","Горячие клавиши","Поиск по доске","Слои и объекты"]){
  assert.ok(app.slice(newMobileActionMenu,newMobileActionMenuEnd).includes(text),
    "Missing board action "+text);
}
assert.ok(!app.slice(newMobileActionMenu,newMobileActionMenuEnd).includes("Комментарии"),"Removed comment tool must not appear in the action menu");
assert.ok(!app.includes('id: "comment", icon:'),"Comments must not appear in the creation tool registry");
assert.ok(!app.includes('className="edit-selected"'),"Duplicate Edit chip must not overlap the tool rail");
assert.match(css,/\.mobile-tools-sheet \.mobile-tools-groups\{[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important/);
assert.match(css,/\.mobile-tools-sheet \.mobile-tools-group>div\{[\s\S]*?grid-auto-rows:66px!important/);
assert.match(css,/\.mobile-tools-sheet \.mobile-tools-group button\{[\s\S]*?height:66px!important/);
assert.match(css,/\.topbar-more-popover/);
assert.match(css,/\.topbar-more-menu/);

console.log("Lektrus board layouts: desktop / landscape / tablet / portrait OK");
