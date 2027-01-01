import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {parseLabPreparationRequest:r,numberedLabCondition:c,recognizeLabReaction:recognize,buildLabPreparation:b}=await server.ssrLoadModule('/src/aiBoardLabPreparation.ts');
 const {parseDocument}=await server.ssrLoadModule('/src/boardModel.ts');
 const {renderedObjectResponseTarget}=await server.ssrLoadModule('/src/aiBoardObjectResponse.ts');
 const {stampNewBoardItemAuthors,acceptedLegacyEditorDraft}=await server.ssrLoadModule('/src/lektrusBoardObjectAuth.ts');
 const {newSubjectBoardEntry}=await server.ssrLoadModule('/src/LektrusSubjectBoard.tsx');
 const {parseExperimentRequest,parseExperimentCondition,buildExperiment}=await server.ssrLoadModule('/src/aiBoardExperiment.ts');
 const prompt='Подготовь всё для реакции в пятой задаче',condition='Реакция хлорида кальция с карбонатом натрия';
 let n=0,id=0;const makeId=()=>String(++id);
 assert.deepEqual(r(prompt),{kind:'numbered',index:5});assert.deepEqual(r('Подготовь все для реакции в задании № 5'),{kind:'numbered',index:5});assert.equal(r('Подготовь все для реакции в задаче 0').kind,'clarify');assert.deepEqual(r('ПОДГОТОВЬ ВСЁ ДЛЯ РЕАКЦИИ В ПЯТОЙ ЗАДАЧЕ'),{kind:'numbered',index:5});n+=4;
 const item={id:'worksheet',kind:'checklist',x:0,y:0,width:400,height:300,text:'Задачи',checklistItems:['1','2','3','4',condition],checklistDone:[false,false,false,false,false]};
 assert.equal(c(item,5),condition);assert.equal(c(item,6),undefined);assert.equal(c({...item,hidden:true},5),undefined);assert.equal(c({...item,checklistItems:[...item.checklistItems.slice(0,4),condition+'\nОтвет: key']},5),undefined);n+=4;
 const text={...item,kind:'text',text:'Задача 4: Другое\nЗадача 5: '+condition};
 assert.equal(c(text,5),condition);assert.equal(c({...text,text:text.text+'\n5. '+condition},5),undefined);assert.equal(c({...text,text:text.text+'\nОтвет: key'},5),undefined);assert.equal(c({...text,text:text.text+'\nНе проводить эту реакцию.'},5),undefined);n+=4;
 const entry=(i,p)=>({...newSubjectBoardEntry('e'+i,'task','chemistry'),prompt:p,activity:undefined,details:{},answer:'private key',solution:'private solution'});
 const native={...item,kind:'graph',graphFigureId:'subject-board-chemistry',subjectBoardEntries:[entry(1,'one'),entry(2,'two'),entry(3,'three'),entry(4,'four'),entry(5,condition)]};
 assert.equal(c(native,5),condition);assert.equal(c({...native,subjectBoardEntries:[...native.subjectBoardEntries.slice(0,4),{...native.subjectBoardEntries[4],title:'Задача 4'}]},5),undefined);assert.equal(c({...native,subjectBoardEntries:[...native.subjectBoardEntries.slice(0,4),{...native.subjectBoardEntries[4],title:'Задача 5'}]},5),condition);n+=2;assert.equal(c({...native,subjectBoardEntries:[...native.subjectBoardEntries.slice(0,4),{...native.subjectBoardEntries[4],details:{given:'extra'}}]},5),undefined);n+=2;
 for(const v of ['CaCl2 + Na2CO3','Na₂CO₃ + CaCl₂',condition,'Запишите уравнение реакции хлорида кальция с карбонатом натрия']){assert.equal(recognize(v),true,v);n++;}
 for(const v of ['CaCl2 + Na2CO3; нагрейте','CaCl2 + Na2CO3 -> CaCO3','CaCl2 + Na2CO3, 10 мл','CaCl2 + Na2CO3\nОтвет: key','неизвестная реакция','CaCl2 + Na2CO3 + другое вещество']){assert.equal(recognize(v),false,v);n++;}
 const {identifyReaction,substances}=await server.ssrLoadModule('/src/lektrusReactionDatabase.ts');
 const cases=[
  {ids:['CaCl2','Na2CO3'],status:'reaction',condition:'CaCl₂ + Na₂CO₃'},
  {ids:['CH3COOH','NaHCO3'],status:'reaction',condition:'Реакция уксусной кислоты с гидрокарбонатом натрия'},
  {ids:['NaCl','KCl'],status:'none',condition:'Сравните NaCl и KCl'},
  {ids:['NaCl','Na2SO4'],status:'none',condition:'Проверьте наличие реакции между Na₂SO₄ и NaCl'},
  {ids:['KCl','Na2SO4'],status:'none',condition:'Сравни KCl + Na2SO4'},
  {ids:['NaCl','K2SO4'],status:'none',condition:'Проверь наличие реакции между K₂SO₄ и NaCl'},
 ];
 for(const row of cases){
  const native=identifyReaction(row.ids,'aqueous');assert.equal(native.status,row.status);assert.equal(native.caseData.confidence,'curated');
  assert.equal(identifyReaction([...row.ids].reverse(),'aqueous').caseData,native.caseData);
  const data=b(row.condition,5,{x:300,y:300},makeId);assert.ok(data,row.condition);
  const [v,l]=parseDocument(JSON.stringify({version:1,title:'T',view:{x:0,y:0,zoom:1},items:data.items})).items;
  assert.equal(v.scienceLabBench.event,0);assert.equal(v.scienceLabBench.simulationPaused,true);assert.equal(v.scienceLabBench.vessels.length,1);
  assert.deepEqual(v.scienceLabBench.vessels[0].reagents,[]);assert.ok(!v.scienceLabBench.pouring&&!v.scienceLabBench.experimentClock&&!v.scienceLabBench.reactionLog?.length&&!v.scienceLabBench.placedDevices?.length&&!v.scienceLabBench.devices?.length);
  assert.equal(l.checklistItems.length,3);for(let i=0;i<2;i++){const source=substances.find(item=>item.id===row.ids[i]);assert.ok(source);assert.ok(l.checklistItems[i].endsWith(source.name.toLowerCase()));}
  if(row.status==='none'){assert.equal(recognize(row.ids.join('+')),false);assert.match(data.preview.join(' '),/не утверждаю, что произойдёт реакция/);}
  assert.doesNotMatch(data.preview.join(' '),/→|добавьте|нагрейте/iu);n++;
 }
 for(const value of ['CH3COOH + NaHCO3','NaHCO₃ + CH₃COOH','Реакция гидрокарбоната натрия с уксусной кислотой','Сравните KCl и NaCl']){assert.equal(recognize(value),true,value);n++;}
 for(const value of ['NaCl+KCl','Реакция NaCl + KCl','CH3COOH + NaHCO3, закрыть сосуд','CH3COOH + NaHCO3 10 г','Сравните неизвестные вещества','Сравните NaCl + KCl + Na2SO4','Не сравнивайте NaCl и KCl','NaCl + NaCl','CH3COOH + NaHCO3 -> продукты','CH3COOH + NaHCO3\nУсловие: другое']){assert.equal(recognize(value),false,value);n++;}
 const ready=b(condition,5,{x:300,y:300},makeId);
 const [bench,list]=parseDocument(JSON.stringify({version:1,title:'T',view:{x:0,y:0,zoom:1},items:ready.items})).items;
 assert.equal(bench.scienceLabBench.simulationPaused,true);assert.equal(bench.scienceLabBench.event,0);assert.ok(bench.scienceLabBench.vessels.every(v=>v.reagents.length===0&&!v.observed&&!v.doses&&!v.pendingInventoryReaction&&!v.chemicalInventory));assert.equal(list.kind,'checklist');assert.ok(list.text.includes('не загружены'));assert.doesNotMatch(ready.preview.join(' '),/private key/);n++;
 const app=readFileSync(new URL('../src/BoardApp.tsx',import.meta.url),'utf8');
 const code=app.slice(app.indexOf("      const experimentAllowed="),app.indexOf("      const responseRequest="));
 const wire=(changes={})=>{
   const messages=[],commits=[];
   const x={current:()=>true,canEdit:true,isStudent:false,roleCapabilities:{canUseTeacherTools:true},canUseBoardCreationTool:()=>true,demoMode:false,lectrisBoardOrganization:{subject:'Химия'},layoutEditing:false,presentation:false,gesture:{current:null},eraserSession:{current:null},editing:null,saveBlocked:false,boardResumePendingRef:{current:false},agentEditorEvidence:{current:[]},boardAiDraft:null,pendingMathItem:null,pendingStudyItem:null,studyOpen:false,linkMediaOpen:false,itemsRef:{current:[item]},agentSelectionRef:{current:[item.id]},committedDisplayItems:[item],remoteLiveItems:{},remoteObjectPoses:{},renderedObjectResponseTarget,pendingExperiment:{current:null},pendingBoardAgentPlan:{current:null},pendingObjectResponse:{current:null},aiTutorDialogue:{current:null},scope:'scope',membershipWrite:{current:{epoch:1}},viewRef:{current:{x:0,y:0,zoom:1}},authUser:{id:'teacher'},stampNewBoardItemAuthors,acceptedLegacyEditorDraft,commit:next=>{commits.push(next);x.itemsRef.current=next;return true},setTool:()=>{},setSelected:()=>{},fitToBounds:()=>{},visualBoundsOf:()=>null,respond:v=>messages.push(v),parseExperimentRequest,parseExperimentCondition,buildExperiment,parseLabPreparationRequest:r,numberedLabCondition:c,buildLabPreparation:b,experimentExamples:'examples',board:{current:{getBoundingClientRect:()=>({width:800,height:600})}},world:p=>p,createId:makeId,parseDocument,...changes};
   const invoke=new Function(...Object.keys(x),ts.transpileModule('return async(prompt)=>{'+code+'}',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(x));return {x,invoke,messages,commits};
 };
 let w=wire();await w.invoke(prompt);assert.match(w.messages.at(-1),/План подготовлен/);assert.equal(w.commits.length,0);await w.invoke('Выполни план');assert.match(w.messages.at(-1),/Пустой виртуальный стол и список/);assert.equal(w.commits.length,1);assert.equal(w.x.itemsRef.current.length,3);assert.equal(w.x.itemsRef.current[1].scienceLabBench.vessels[0].reagents.length,0);n++;
 for(const row of cases){const source={...item,checklistItems:[...item.checklistItems.slice(0,4),row.condition]};w=wire({itemsRef:{current:[source]},committedDisplayItems:[source]});await w.invoke(prompt);assert.match(w.messages.at(-1),/План подготовлен/);assert.equal(w.commits.length,0);await w.invoke('Выполни план');assert.match(w.messages.at(-1),/добавлены и проверены локально/);assert.equal(w.commits.length,1);assert.deepEqual(w.x.itemsRef.current[0],source);assert.equal(w.x.itemsRef.current.length,3);n++;}
 w=wire();await w.invoke(prompt);await w.invoke('Отмени план');assert.equal(w.commits.length,0);n++;
 w=wire();await w.invoke(prompt);w.x.membershipWrite.current.epoch++;await w.invoke('Выполни план');assert.equal(w.commits.length,0);n++;
 w=wire();await w.invoke(prompt);w.x.remoteLiveItems[item.id]={...item,checklistItems:[...item.checklistItems.slice(0,4),'changed']};await w.invoke('Выполни план');assert.equal(w.commits.length,0);n++;
 w=wire({isStudent:true});await w.invoke(prompt);assert.equal(w.x.pendingExperiment.current,null);n++;
 w=wire({committedDisplayItems:[{...item,hidden:true}]});await w.invoke(prompt);assert.equal(w.x.pendingExperiment.current,null);n++;
 w=wire({commit:()=>false});await w.invoke(prompt);await w.invoke('Выполни план');assert.doesNotMatch(w.messages.at(-1),/добавлены и проверены/);n++;
 console.log('Numbered virtual lab preparation:',n,'native model and assistant confirmation checks passed');
}finally{await server.close()}
