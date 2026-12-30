import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const modules=Object.create(null);
const load=(name,require=()=>({}))=>{const code=ts.transpileModule(readFileSync(new URL('../src/'+name+'.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});assert.equal(code.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);const e={};new Function('exports','require',code.outputText)(e,require);return modules['./'+name]=e;};
const m=load('lektrusLiveEditorMerge'),model=load('boardModel');load('imageCropGeometry');
const bmerge=load('lektrusBoardThreeWayMerge',key=>key==='./lektrusChemistryBenchModel'?{mergeLabBench:()=>{throw Error('unexpected lab')}}:modules[key]);
const chart=(entries=[['A',10],['B',20],['C',30]],attrs={})=>({id:'chart',kind:'graph',graphFigureId:'lektrus-chart',text:'QA Chart',x:10,y:20,width:400,height:300,chartStyle:'bar',chartEntries:entries.map(([label,value])=>({label,value})),...attrs});
const base=chart(),owner=chart([['A',10],['B',27],['C',30]]),removeFirst=chart([['B',20],['C',30]]);
const doc=items=>({version:1,title:'QA',view:{x:0,y:0,zoom:1},items});
const local=chart([['A',42],['B',20],['C',30]],{chartStyle:'line',x:60});
const independent=chart([['A',42],['B',27],['C',30]],{chartStyle:'line',x:60,y:47});
assert.equal(m.studyEditorConflict(base,local,{...owner,y:47}),null);
assert.deepEqual(m.mergeEditedValue(base,local,{...owner,y:47}),independent);
assert.deepEqual(bmerge.mergeDetachedBoardItem(base,local,{...owner,y:47},false,['text','chartStyle','chartEntries']),{...independent,x:10});
assert.equal(m.studyEditorConflict(base,removeFirst,base),null,'identical base permits real structural edit');
assert.deepEqual(m.mergeEditedValue(base,removeFirst,base),removeFirst);
assert.equal(m.studyEditorConflict(base,base,owner),null,'unchanged local never overwrites remote');
assert.deepEqual(m.mergeEditedValue(base,base,owner),owner);
assert.equal(m.studyEditorConflict(base,owner,owner),null,'identical concurrent completed change');
assert.deepEqual(m.mergeEditedValue(base,owner,owner),owner);
const conflicts=[
 ['remove first row vs updated retained value',base,removeFirst,owner],
 ['reverse direction',base,owner,removeFirst],
 ['rename+value edit',base,chart([['A',10],['Renamed',20],['C',30]]),owner],
 ['same length rearrangement',base,chart([['B',20],['A',10],['C',30]]),owner],
 ['same cell',base,chart([['A',10],['B',99],['C',30]]),owner],
 ['append+peer value edit',base,chart([['A',10],['B',20],['C',30],['D',40]]),owner],
 ['duplicate labels cannot prove identity',chart([['X',1],['X',2]]),chart([['X',3],['X',2]]),chart([['X',1],['X',4]])],
 ['unknown historical row field not silently discarded',base,{...local,chartEntries:[{...local.chartEntries[0],legacy:true},...local.chartEntries.slice(1)]},owner],
 ['same title conflict',base,{...base,text:'Local'},{...base,text:'Peer'}],
 ['incompatible style and negative data',base,{...base,chartStyle:'pie'},chart([['A',-1],['B',20],['C',30]])],
 ['incompatible zero pie',base,{...base,chartStyle:'pie'},chart([['A',0],['B',0],['C',0]])],
];
for(const [name,b,l,p] of conflicts){const c=m.studyEditorConflict(b,l,p,1234);assert.equal(c?.kind,'chart',name);assert.equal(c.reason,'definition',name);
 assert.deepEqual(c.local.chartEntries,l.chartEntries,name);assert.deepEqual(c.remote.chartEntries,p.chartEntries,name);
 const merged=m.mergeEditedValue(b,{...l,x:61},{...p,y:72});assert.deepEqual(merged,{...p,x:61,y:72},name);
 assert.deepEqual(bmerge.mergeBoardDocumentEdits(doc([b]),doc([{...l,x:61}]),doc([{...p,y:72}])).items,[merged],name);
 assert.equal(model.parseDocument(JSON.stringify(doc([merged]))).items[0].chartStyle,p.chartStyle,name);
 assert.equal(m.collectStudyEditorConflicts([b],[l],[p]).conflicts.length,1,name);
}
const deleted=m.collectStudyEditorConflicts([base],[removeFirst],[]).conflicts[0],locked=m.studyEditorConflict(base,removeFirst,{...base,locked:true},1234),replacement={...base,graphFigureId:'something-else'};
assert.equal(deleted.reason,'deleted');assert.equal(locked.reason,'locked');assert.ok(m.legacyScalarTextBlocked(base,removeFirst,replacement));assert.ok(m.legacyScalarTextBlocked(base,removeFirst,{...base,locked:true}));
assert.deepEqual(bmerge.mergeBoardDocumentEdits(doc([base]),doc([removeFirst]),doc([replacement])).items,[replacement]);
assert.deepEqual(bmerge.mergeBoardDocumentEdits(doc([base]),doc([removeFirst]),doc([{...base,locked:true}])).items,[{...base,locked:true}]);
const data=new Map(),storage={get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};let seq=0,make=()=>String(++seq);
const lost=m.studyEditorConflict(base,removeFirst,owner,1234);
assert.ok(m.archiveStudyConflictDrafts('account.board',[lost,deleted,locked],storage,make));assert.ok(m.archiveStudyConflictDrafts('account.board',[lost],storage,make));assert.equal(data.size,3);
assert.ok([...data.keys()].every(k=>k.startsWith('account.board.study-editor-conflicts.v3.')));
assert.equal(m.readStudyConflictDrafts('account.board',storage).length,3);assert.deepEqual(m.readStudyConflictDrafts('other.board',storage),[]);
assert.equal(m.archiveStudyConflictDrafts('quota',[lost],{...storage,setItem:()=>{throw Error('quota')}},make),false);
assert.ok(m.readStudyConflictDrafts('account.board',storage).some(x=>x.reason==='definition'&&x.local.chartEntries[0].label==='B'&&x.remote.chartEntries[1].value===27));
console.log(`Chart: ${conflicts.length} explicit conflicts, disjoint values/style merged, same/unchanged base, locked/deleted/replaced, strict v3 archive, quota, actual board rebase + parser PASS.`);
// Continuing to edit a conflicted form must update the recovery copy before
// reopening authoritative data, even when the new intent is independently mergeable.
const changedAfterConflict=chart([['B',20],['C',48]],{text:'QA New draft'});
const secondDraft=m.captureChartRecoveryDraft(base,changedAfterConflict,owner,1235);
assert.equal(secondDraft.kind,'chart');assert.deepEqual(secondDraft.local.chartEntries,changedAfterConflict.chartEntries);assert.equal(secondDraft.local.text,'QA New draft');assert.deepEqual(secondDraft.remote.chartEntries,owner.chartEntries);
assert.ok(m.archiveStudyConflictDrafts('account.board',[secondDraft],storage,make));
assert.equal(m.readStudyConflictDrafts('account.board',storage).length,4);
assert.ok(m.readStudyConflictDrafts('account.board',storage).some(d=>d.local.text==='QA New draft'&&d.local.chartEntries[1].value===48));
const nowDisjoint=chart([['A',42],['B',20],['C',30]]);
assert.equal(m.studyEditorConflict(base,nowDisjoint,owner),null);assert.ok(m.captureChartRecoveryDraft(base,nowDisjoint,owner));
assert.equal(m.captureChartRecoveryDraft(base,owner,owner),null);assert.equal(m.captureChartRecoveryDraft(base,base,owner),null);
assert.equal(m.captureChartRecoveryDraft(base,{...changedAfterConflict,chartEntries:[]},owner),null,'Malformed form cannot become a canonical archive');
console.log('Chart recovery refresh: latest valid draft captured, prior independent/archive preserved, no invalid canonical payload PASS.');
