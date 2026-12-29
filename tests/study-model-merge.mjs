import fs from "node:fs";
import ts from "typescript";
const mods=Object.create(null);
function load(name){
 const source=fs.readFileSync(new URL("../src/"+name+".ts",import.meta.url),"utf8");
 const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const exports={};new Function("exports","require",code)(exports,k=>mods[k]??{});return mods["./"+name]=exports;
}
load("imageCropGeometry");
const merge=load("lektrusLiveEditorMerge"),model=load("boardModel"),documentMerge=load("lektrusBoardThreeWayMerge");
const input=JSON.parse(fs.readFileSync(0,"utf8"));
const parse=raw=>model.parseDocument(JSON.stringify(raw));
if(input.action==="parse"){console.log(JSON.stringify(parse(input.document)));process.exit(0);}
const base=parse(input.base),local=parse(input.local),peer=parse(input.peer);
const result=documentMerge.mergeBoardDocumentEdits(base,local,peer,undefined,input.respectRemoteLocks===true,input.actorId);
const parsed=parse(result),study=merge.collectStudyEditorConflicts(base.items,local.items,peer.items);
console.log(JSON.stringify({document:parsed,study}));
