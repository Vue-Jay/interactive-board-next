import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const app=read("src/BoardApp.tsx"),model=read("src/boardModel.ts");
const util=read("src/boardBackground.ts"),css=read("src/lektrusBoardBackground.css"),main=read("src/appEntry.tsx");
assert.match(model,/background:normalizeBoardBackground\(d\.background\)/);
assert.match(model,/export function normalizeBoardBackground/);
assert.doesNotMatch(model,/from "\.\/boardBackground"/);
assert.match(model,/background:normalizeBoardBackground\(data\.background\)/);
// Execute the actual BoardApp permission and mutation callbacks, not a string
// match on their implementation. Authority mode cannot write legacy background.
const start=app.indexOf("  const canChangeBoardBackground=");
const end=app.indexOf("  useEffect(()=>{",start);
assert.ok(start>=0&&end>start,"BoardApp background callbacks missing");
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const roleExports={};
new Function("exports",compile(read("src/lektrusBoardRolePreview.ts")))(roleExports);
const exercise=new Function("authorityEditor","backgroundIsShared","canManageBoard","boardBackground","personalBackground","setBoardBackground","setPersonalBackground","setBackgroundIsShared","normalizeBoardBackground","authorityMetadataReady","persistVNextMetadata",compile(app.slice(start,end))+"\nreturn {canChangeBoardBackground,updateBoardBackground,changeBackgroundSharing};");
const cases=[
  ["owner","teacher",undefined,false,true],
  ["editor","teacher","co_teacher",false,false],
  ["editor","student","student",false,false],
  ["editor","student","student",true,false],
  ["viewer","teacher",undefined,false,false],
];
for(const [boardRole,accountRole,participantRole,isGuest,manager] of cases){
  const {canManageBoard}=roleExports.boardRoleCapabilities({preview:"actual",boardRole,accountRole,participantRole,isGuest,isAppAdmin:false,adminMaintenance:false});
  assert.equal(canManageBoard,manager);
  for(const authority of [undefined,{}, {applicationServices:true}])for(const shared of [false,true]){
    const writes=[];
    const base={mode:"dots",color:"#ffffff",opacity:100};
    const personal={...base,mode:"plain"};
    const setter=kind=>value=>writes.push([kind,typeof value==="function"?value(kind==="shared"?base:personal):value]);
    const api=exercise(authority,shared,canManageBoard,base,personal,setter("shared"),setter("personal"),setter("sharing"),x=>x,true,patch=>writes.push(["remote",patch]));
    const real=authority?.applicationServices===true;
    const allowed=shared?manager&&(!authority||real):!authority||real;
    assert.equal(api.canChangeBoardBackground,allowed);
    api.updateBoardBackground({opacity:35});
    assert.deepEqual(writes,allowed?[[shared?"shared":"personal",{...(shared?base:personal),opacity:35}],...(shared&&real?[["remote",{background:{opacity:35}}]]:[])]:[]);
    writes.length=0;
    api.changeBackgroundSharing(!shared);
    assert.deepEqual(writes,manager&&(!authority||real)?[["sharing",!shared],...(real?[["remote",{backgroundShared:!shared}]]:[])]:[]);
  }
}
assert.match(app,/aria-label="Сделать фон общим для всех" disabled=\{!!authorityEditor&&\(!applicationServices\|\|!authorityMetadataReady\)\}/);
assert.match(app,/if\(!realBoardUI\|\|backgroundIsShared\|\|!personalBackground\)return/);
assert.match(app,/if\(!realBoardUI\)return null;\s*try\{\s*const raw=localStorage.getItem\(personalBackgroundKey\)/);

assert.match(app,/setBoardBackground\(normalizeBoardBackground\(data\.background\)\)/);
assert.match(app,/const onlyBackgroundChanged=/);
assert.match(app,/if\(onlyBackgroundChanged&&!forceFull\)\{[\s\S]*?setBoardBackground\(normalizeBoardBackground\(data\.background\)\)/);

assert.match(app,/background:boardBackground/);
assert.match(app,/backgroundAppearance\.backgroundImage/);
// The brush is now a live overlay rather than a CSS-only background cursor.
assert.match(app,/className=\{`lektrus-ink-cursor/);
assert.match(app,/backgroundAppearance\.foreground/);
assert.match(app,/backgroundAppearance\.outline/);
assert.match(app,/role="group" aria-label="Настройки фона доски"/);
assert.match(app,/const updateBoardBackground=\(patch:Partial<BoardBackground>\)=>/);
const sync=read("src/boardSync.ts");
assert.match(sync,/background: document\.background/);

assert.match(css,/cursor:none!important/);
assert.match(css,/\.lektrus-ink-cursor-footprint/);
assert.match(css,/\.eraser-cursor/);
assert.match(util,/encodeURIComponent\(svg\)/);
assert.ok(main.indexOf("lektrusToolRefinements.css")<main.indexOf("lektrusBoardBackground.css"));
for(const v of [css,util])assert.equal((v.match(/{/g)||[]).length,(v.match(/}/g)||[]).length);
assert.doesNotMatch(app,/lesson-board\.grid-mode/);
console.log("Shared teacher-controlled background and contrast ink cursor contract OK.");
