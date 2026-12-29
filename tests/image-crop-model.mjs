import fs from 'node:fs';import ts from 'typescript';
const modules=Object.create(null);
function load(n){const out={};modules['./'+n]=out;new Function('exports','require',ts.transpileModule(fs.readFileSync(new URL('../src/'+n+'.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(out,k=>modules[k]??{});return out;}
const crop=load('imageCropGeometry'),model=load('boardModel');load('lektrusLiveEditorMerge');const merge=load('lektrusBoardThreeWayMerge');
const input=JSON.parse(fs.readFileSync(0,'utf8'));const parse=raw=>model.parseDocument(JSON.stringify(raw));
if(input.action==='crop'){
 const doc=parse(input.document),origin=doc.items[0],source={...origin,...input.transform};
 console.log(JSON.stringify(parse({...doc,items:[{...source,...crop.placeImageCrop(source,input.crop)}]})));process.exit(0);
}
if(input.action==='parse'){console.log(JSON.stringify(parse(input.document)));process.exit(0);}
const result=merge.mergeBoardDocumentEdits(parse(input.base),parse(input.local),parse(input.peer));console.log(JSON.stringify(parse(result)));
