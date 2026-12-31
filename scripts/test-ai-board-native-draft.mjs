import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {applyNativeDraftCommand:apply}=await server.ssrLoadModule('/src/aiBoardNativeDraft.ts');let n=0,id=()=>String(++n),checks=0;
 const run=(draft,command,expected)=>{const copy=structuredClone(draft),r=apply(draft,command,id);assert.ok(r.ok,command);assert.deepEqual(r.draft,{...draft,...expected},command);assert.deepEqual(draft,copy);checks++;return r.draft};
 const fail=(draft,command)=>{const copy=structuredClone(draft);assert.equal(apply(draft,command,id).ok,false,command);assert.deepEqual(draft,copy);checks++};
 const style={fontSize:18,color:'#111111'};
 const formula={kind:'formula',text:'a',...style};run(formula,'Замени формулу: x^2 + 2x',{text:'x^2 + 2x'});run(formula,'Замени формулу: x: y; затем удали',{text:'x: y; затем удали'});
 for(const p of ['Замени формулу:', 'Замени формулу: '+'a'.repeat(10001),'Удали доску','Замени вопрос: x'])fail(formula,p);
 let table={kind:'table',rows:2,cols:2,cells:['a','b','c','d'],rowIds:['r1','r2'],colIds:['c1','c2'],header:true,fontSize:13,align:'left',stripe:false,compact:false};
 table=run(table,'Заполни ячейку 2 1: новая',{cells:['a','b','новая','d']});table=run(table,'Добавь строку',{rows:3,cells:['a','b','новая','d','',''],rowIds:['r1','r2','1']});table=run(table,'Добавь столбец',{cols:3,cells:['a','b','','новая','d','','','',''],colIds:['c1','c2','2']});
 for(const p of ['Заполни ячейку 0 1: a','Заполни ячейку 4 1: a','Заполни ячейку 1 4: a','Удалить строку','Добавь строку: x'])fail(table,p);
 let checklist={kind:'checklist',title:'old',items:['a','b'],done:[true,true],entryIds:['a-id','b-id'],...style};
 checklist=run(checklist,'Замени пункт 1: c',{items:['c','b'],done:[false,true],entryIds:['3','b-id']});checklist=run(checklist,'Добавь пункт: d',{items:['c','b','d'],done:[false,true,false],entryIds:['3','b-id','4']});run(checklist,'Замени название: Новое',{title:'Новое'});run(checklist,'Замени пункт 2: b',{});
 fail(checklist,'Замени пункт 5: c');fail(checklist,'Добавь пункт: ');
 let quiz={kind:'quiz',question:'old',options:['a','b'],correct:0,explanation:'old',...style};quiz=run(quiz,'Замени вопрос: Новый?',{question:'Новый?'});quiz=run(quiz,'Замени вариант 2: c',{options:['a','c']});quiz=run(quiz,'Добавь вариант: d',{options:['a','c','d']});quiz=run(quiz,'Установи правильный вариант 3',{correct:2});run(quiz,'Замени объяснение: потому что',{explanation:'потому что'});
 for(const p of ['Установи правильный вариант 4','Установи правильный вариант 1: x','Замени вариант 0: a','Покажи правильный ответ','Замени вопрос: '])fail(quiz,p);
 const card={kind:'flashcard',front:'a',back:'secret',...style};run(card,'Замени лицевую сторону: термин',{front:'термин'});run(card,'Замени обратную сторону: определение',{back:'определение'});fail(card,'Покажи обратную сторону');fail(card,'Замени обратную сторону: ');
 // Exercise actual BoardApp stage/save gate, not a copied predicate.
 const {renderedObjectResponseTarget}=await server.ssrLoadModule('/src/aiBoardObjectResponse.ts');
 const app=readFileSync(new URL('../src/BoardApp.tsx',import.meta.url),'utf8');
 const gate=app.slice(app.indexOf('  const nativeDraftTargetCurrent='),app.indexOf('  const submitLegacyFormulaDraft='));
 const item={id:'a',kind:'formula',text:'x',x:10,y:20,width:100,height:100};
 const context={canEdit:true,isStudent:false,roleCapabilities:{canUseTeacherTools:true},demoMode:false,membershipCanSend:()=>true,saveBlocked:false,boardResumePendingRef:{current:false},layoutEditing:false,presentation:false,tableSaveInFlight:{current:false},checklistSaving:{current:false},agentEditorEvidence:{current:['a']},agentSelectionRef:{current:['a']},itemsRef:{current:[item]},pendingMathItem:null,pendingStudyItem:null,committedDisplayItems:[item],remoteLiveItems:{},remoteObjectPoses:{},remoteEditorFor:()=>null,structurallyLockedForStudent:()=>false,renderedObjectResponseTarget,modalEditorBase:{current:item},aiNativeDraftFence:{current:{base:item,id:'a',epoch:7}},membershipWrite:{current:{epoch:7}},setNotice:()=>{}};
 const get=(changes={})=>{const c={...context,...changes};return new Function(...Object.keys(c),ts.transpileModule(gate+'\nreturn {nativeDraftTargetCurrent,aiNativeSaveAllowed};',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(c));};
 assert.equal(get().nativeDraftTargetCurrent('a','formula',item),true);assert.equal(get().aiNativeSaveAllowed('a','formula'),true);
 for(const changes of [{isStudent:true},{canEdit:false},{agentSelectionRef:{current:[]}},{agentEditorEvidence:{current:['a','b']}},{membershipWrite:{current:{epoch:8}}},{remoteEditorFor:()=>({})},{itemsRef:{current:[{...item,text:'peer'}]}},{remoteLiveItems:{a:{...item,text:'peer'}}},{remoteObjectPoses:{a:{}}},{committedDisplayItems:[{...item,hidden:true}]},{modalEditorBase:{current:{...item}}},{boardResumePendingRef:{current:true}}]){
   assert.equal(get(changes).aiNativeSaveAllowed('a','formula'),false,JSON.stringify(changes));checks++;
 }
 assert.equal(get({itemsRef:{current:[]},pendingMathItem:item,committedDisplayItems:[],agentSelectionRef:{current:[]}}).aiNativeSaveAllowed('a','formula'),true);
 assert.equal(get({itemsRef:{current:[]}}).aiNativeSaveAllowed('a','formula'),false);
 assert.equal(app.includes('if(id&&aiNativeDraftFence.current?.id===id){id=null;patch=null;}'),true);
 assert.equal(app.includes('if(aiNativeDraftFence.current?.id===latest.id)return;'),true);
 assert.equal(apply(table,'Добавь строку',()=>table.rowIds[0]).ok,false);
 assert.equal(apply(table,'Добавь столбец',()=>'?').ok,false);
 assert.equal(apply(checklist,'Замени пункт 1: q',()=>checklist.entryIds[0]).ok,false);
 console.log('Native editor exact draft commands and real save fence:',checks+7,'passed');
}finally{await server.close()}
