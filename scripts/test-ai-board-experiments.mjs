import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {parseExperimentRequest:r,parseExperimentCondition:p,buildExperiment:b}=await server.ssrLoadModule('/src/aiBoardExperiment.ts');
 const {parseDocument}=await server.ssrLoadModule('/src/boardModel.ts');
 const {parseLabPreparationRequest,numberedLabCondition,buildLabPreparation}=await server.ssrLoadModule('/src/aiBoardLabPreparation.ts');
 const {traceOpticalRay}=await server.ssrLoadModule('/src/lektrusOpticsModel.ts');
 let id=0,n=0;const makeId=()=>String(++id);
 const make=(condition)=>{const parsed=p(condition);assert.ok(parsed.ok,condition);const result=b(parsed.experiment,{x:300,y:300},makeId);assert.ok(result,condition);const item=parseDocument(JSON.stringify({version:1,title:'T',view:{x:0,y:0,zoom:1},items:[result.item]})).items[0];n++;return {item,preview:result.preview,condition:parsed.experiment}};
 const reject=(condition)=>{assert.equal(p(condition).ok,false,condition);n++};
 let a=make('Равномерное движение со скоростью 3 м/с в течение 5 с');assert.deepEqual(a.item.graphPoints.map(v=>[v.x,v.y]),[[0,0],[1.25,3.75],[2.5,7.5],[3.75,11.25],[5,15]]);
 a=make('Автомобиль движется равномерно со скоростью 2,5 м/с в течение 10 с');assert.equal(a.item.graphPoints.at(-1).y,25);
 for(const x of ['Равномерное движение со скоростью 3 в течение 5 с','Равномерное движение со скоростью 3 км/ч в течение 5 с','Равномерное движение со скоростью -3 м/с в течение 5 с','Равномерное движение со скоростью 3 м/с','Равномерное движение со скоростью 3 м/с в течение 0 с','Равномерное движение со скоростью 3 м/с в течение 5 с; удали доску'])reject(x);
 a=make('Тело массой 2 кг, сила вправо 10 Н, сила влево 4 Н');assert.equal(a.item.scienceMechanics.bodies[0].mass,2);assert.deepEqual(a.item.scienceMechanics.forces.map(f=>[f.magnitude,f.angle]),[[10,0],[4,180]]);assert.match(a.preview.join(' '),/6 Н вправо/);
 a=make('Тело массой 2 кг, сила вправо 4 Н, сила влево 4 Н');assert.match(a.preview.join(' '),/горизонтальное равновесие/);
 a=make('Тело массой 2 кг, сила вправо 0 Н, сила влево 4 Н');assert.equal(a.item.scienceMechanics.forces.length,1);
 for(const x of ['Тело массой 0 кг, сила вправо 10 Н, сила влево 4 Н','Тело массой 2 кг, сила вправо 10 Н','Тело массой 2 кг, сила вправо 10, сила влево 4 Н'])reject(x);
 for(const angle of [0,30,75]){
  a=make(`Отражение света под углом ${angle}° к нормали`);
  const d=a.item.scienceOptics,t=traceOpticalRay(d,d.rays[0]);assert.equal(t.kind,'reflected');const [hit,end]=t.points.slice(-2);assert.ok(end.x<hit.x);assert.ok(Math.abs(Math.atan2(Math.abs(end.y-hit.y),Math.abs(end.x-hit.x))*180/Math.PI-angle)<1e-6);
 }
 a=make('Преломление света под углом 30° к нормали, n1=1, n2=1,5');let d=a.item.scienceOptics,t=traceOpticalRay(d,d.rays[0]);assert.equal(t.kind,'refracted');let [hit,end]=t.points.slice(-2);assert.ok(Math.abs(Math.atan2(Math.abs(end.y-hit.y),Math.abs(end.x-hit.x))*180/Math.PI-19.47122063449)<1e-6);
 a=make('Преломление света под углом 60° к нормали, n1=1,5, n2=1');d=a.item.scienceOptics;t=traceOpticalRay(d,d.rays[0]);assert.equal(t.events[0].kind,'tir');
 for(const x of ['Отражение света под углом 30°','Отражение света под углом 90° к нормали','Преломление света под углом 30° к нормали, n1=1','Преломление света под углом 30° к нормали, n1=0,5, n2=1','Опыт с неизвестным реагентом'])reject(x);
 assert.deepEqual(r('Смоделируй выделенное'),{kind:'selected'});
 assert.equal(r('Смоделируй опыт: Равномерное движение со скоростью 3 м/с в течение 5 с').kind,'direct');
 assert.equal(r('Смоделируй опыт по картинке').kind,'clarify');
 assert.equal(r('Создай текст: смоделируй опыт'),null);
 const app=readFileSync(new URL('../src/BoardApp.tsx',import.meta.url),'utf8');
 assert.match(app,/pendingExperiment.current=\{item,preview:made.preview/);
 assert.match(app,/experiment.baseline!==JSON.stringify\(itemsRef.current\)/);
 assert.match(app,/experiment.source&&visibleCondition\(experiment.source.id,experiment.source.index\)!==experiment.source.text/);
 assert.match(app,/!commit\(\[\.\.\.itemsRef.current,\.\.\.expected\],\{immediatePaint:true\}\)\|\|!expected.every/);
 const {renderedObjectResponseTarget}=await server.ssrLoadModule('/src/aiBoardObjectResponse.ts');
 const {stampNewBoardItemAuthors,acceptedLegacyEditorDraft}=await server.ssrLoadModule('/src/lektrusBoardObjectAuth.ts');
 const code=app.slice(app.indexOf("      const experimentAllowed="),app.indexOf("      const responseRequest="));
 const bare={id:'condition',kind:'text',x:0,y:0,width:300,height:100,text:'Равномерное движение со скоростью 3 м/с в течение 5 с'};
 const wire=(changes={})=>{
   const messages=[],commits=[];
   const c={current:()=>true,canEdit:true,isStudent:false,roleCapabilities:{canUseTeacherTools:true},canUseBoardCreationTool:()=>true,demoMode:false,lectrisBoardOrganization:{subject:'Физика'},layoutEditing:false,presentation:false,gesture:{current:null},eraserSession:{current:null},editing:null,saveBlocked:false,boardResumePendingRef:{current:false},agentEditorEvidence:{current:[]},boardAiDraft:null,pendingMathItem:null,pendingStudyItem:null,studyOpen:false,linkMediaOpen:false,itemsRef:{current:[bare]},agentSelectionRef:{current:[bare.id]},committedDisplayItems:[bare],remoteLiveItems:{},remoteObjectPoses:{},renderedObjectResponseTarget,pendingExperiment:{current:null},pendingBoardAgentPlan:{current:null},pendingObjectResponse:{current:null},aiTutorDialogue:{current:null},scope:'scope',membershipWrite:{current:{epoch:1}},viewRef:{current:{x:0,y:0,zoom:1}},authUser:{id:'teacher'},stampNewBoardItemAuthors,acceptedLegacyEditorDraft,commit:next=>{commits.push(next);c.itemsRef.current=next;return true},setTool:()=>{},setSelected:()=>{},respond:x=>messages.push(x),parseExperimentRequest:r,parseExperimentCondition:p,buildExperiment:b,parseLabPreparationRequest,numberedLabCondition,buildLabPreparation,experimentExamples:'examples',board:{current:{getBoundingClientRect:()=>({width:800,height:600})}},world:p=>p,createId:makeId,parseDocument,...changes};
   const invoke=new Function(...Object.keys(c),ts.transpileModule('return async(prompt)=>{'+code+'}',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(c));
   return {c,invoke,messages,commits};
 };
 let w=wire();await w.invoke('Смоделируй выделенное');assert.match(w.messages.at(-1),/План подготовлен/);assert.equal(w.commits.length,0);await w.invoke('Выполни план');assert.match(w.messages.at(-1),/Модель добавлена/);assert.equal(w.c.itemsRef.current.length,2);n++;
 w=wire();await w.invoke('Смоделируй выделенное');await w.invoke('Отмени план');assert.equal(w.commits.length,0);n++;
 w=wire();await w.invoke('Смоделируй выделенное');w.c.membershipWrite.current.epoch++;await w.invoke('Выполни план');assert.equal(w.commits.length,0);n++;
 w=wire();await w.invoke('Смоделируй выделенное');w.c.remoteLiveItems[bare.id]={...bare,text:'changed'};await w.invoke('Выполни план');assert.equal(w.commits.length,0);n++;
 w=wire({isStudent:true});await w.invoke('Смоделируй выделенное');assert.equal(w.c.pendingExperiment.current,null);n++;
 w=wire({committedDisplayItems:[{...bare,hidden:true}]});await w.invoke('Смоделируй выделенное');assert.equal(w.c.pendingExperiment.current,null);n++;
 w=wire({commit:()=>false});await w.invoke('Смоделируй выделенное');await w.invoke('Выполни план');assert.doesNotMatch(w.messages.at(-1),/Модель добавлена/);n++;
 console.log('Exact text experiment models:',n,'conditions, native geometry and actual assistant preview/confirm paths passed');
}finally{await server.close()}
