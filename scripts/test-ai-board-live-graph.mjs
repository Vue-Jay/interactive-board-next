import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {applyGraphAssistant:apply}=await server.ssrLoadModule('/src/aiBoardGraphDraft.ts');
 const {compileGraphExpression:compile}=await server.ssrLoadModule('/src/lektrusGraphExpression.ts');
 const {graphCurvePath:path}=await server.ssrLoadModule('/src/lektrusGraphCurve.ts');
 const {makeMathPresetItem}=await server.ssrLoadModule('/src/lektrusMathPresets.ts');
 const {stampNewBoardItemAuthors,acceptedLegacyEditorDraft,canEditMathDefinition}=await server.ssrLoadModule('/src/lektrusBoardObjectAuth.ts');
 const {repairGeometryPointLabels}=await server.ssrLoadModule('/src/lektrusGeometryPointNames.ts');
 const {graphPointSnapEnabled}=await server.ssrLoadModule('/src/coordinatePlane.ts');
 const {parseDocument}=await server.ssrLoadModule('/src/boardModel.ts');
 const {renderedObjectResponseTarget}=await server.ssrLoadModule('/src/aiBoardObjectResponse.ts');
 const app=readFileSync(new URL('../src/BoardApp.tsx',import.meta.url),'utf8');
 const s=app.indexOf('  const graphDraftFromItem='),e=app.indexOf('  const addCoordinatePlanePoint=',s);
 const body=app.slice(s,e);
 const {graphDraftFromItem:from,graphItemFromDraft:to}=new Function('repairGeometryPointLabels','graphPointSnapEnabled',ts.transpileModule(body+'\nreturn {graphDraftFromItem,graphItemFromDraft};',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(repairGeometryPointLabels,graphPointSnapEnabled);
 let n=0;
 const run=(draft,command)=>{const copy=structuredClone(draft),r=apply(draft,command);assert.ok(r.ok,command);assert.deepEqual(draft,copy);n++;return r.draft};
 const fail=(draft,command)=>{assert.equal(apply(draft,command).ok,false,command);n++};
 let fn=makeMathPresetItem('quadratic',10,10,'q');
 let d=from(fn);
 const curveRoots=(d)=>{const f=compile(d.expression);const points=[...path(f,-10,10,-10,10,x=>x,y=>y).matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)];return [...new Set(points.filter(p=>Math.abs(Number(p[2]))<.01).map(p=>Number(p[1])))];};
 d=run(d,'Замени функцию: y=x²−4');assert.deepEqual(curveRoots(d),[-2,2]);d=run(d,'Замени функцию: y=x^2-9');assert.deepEqual(curveRoots(d),[-3,3]);
 for(const x of ['Замени функцию: 1/0','Замени функцию: sqrt(-1)','Замени функцию: alert(1)','Установи диапазон X от 4 до 2','Добавь точку (2; 3)'])fail(d,x);
 d=run(d,'Установи диапазон X от -8 до 8');assert.equal(d.xMin,-8);
 d=run(d,'Установи диапазон Y от -5 до 12');assert.equal(d.yMax,12);
 const saved=to(fn,d);assert.equal(parseDocument(JSON.stringify({version:1,title:'T',view:{x:0,y:0,zoom:1},items:[saved]})).items[0].graphExpression,'x^2-9');
 let g=from(makeMathPresetItem('free',10,10,'g'));
 g=run(g,'Добавь точку (2; 3)');g=run(g,'Добавь точку (-2; 1)');assert.equal(g.points[0].label,'A');
 g=run(g,'Перемести точку A в (3; 4)');assert.deepEqual([g.points[0].x,g.points[0].y],[3,4]);
 g=run(g,'Переименуй точку B в C');g=run(g,'Соедини точки A и C отрезком');assert.deepEqual([g.segments[0].a,g.segments[0].b],[0,1]);
 fail(g,'Перемести точку A в (5; 6)');fail(g,'Соедини точки C и A отрезком');fail(g,'Переименуй точку C в A');fail(g,'Добавь точку (3; 4)');
 g=run(g,'Соедини точки A и C окружностью');assert.equal(g.circles.length,1);
 fail({...g,points:[...g.points,{x:1,y:1,label:'A'}]},'Добавь точку (4; 4)');
 fail({...g,midpoints:[{a:0,b:1,label:'M'}]},'Переименуй точку C в M');
 const plane=from(makeMathPresetItem('blank',10,10,'p')),next=run(plane,'Установи диапазон X от -20 до 20');assert.ok(next.boardWidth>=plane.boardWidth);
 // Execute actual BoardApp callback with durable fixture, exact selection,
 // commit rejection, changed peer and pending creation; no alternate reducer.
 const start=app.indexOf('  const changeLiveGraphDraft='),end=app.indexOf('  // Refresh an editor',start);
 const source=app.slice(start,end);
 const wire=({item=saved,pending=null,reject=false,changes={}}={})=>{
   const original=item??pending,base=from(original),messages=[],published=[],close=[];
   const c={liveGraphDraftRef:{current:base},graphDraft:base,graphEditorId:original.id,
     graphLiveBaseRef:{current:original},graphAssistantPendingFence:{current:null},itemsRef:{current:item?[item]:[]},
     getCurrentItemIndex:items=>new Map(items.map(x=>[x.id,x])),mergeEditedValue:(_,proposed)=>proposed,
     graphDraftFromItem:from,graphItemFromDraft:to,canEditMathDefinition,authUser:{id:'teacher'},isStudent:false,isBoardOwner:true,blockedStudentObjectEdits:()=>[],
     setNotice:x=>messages.push(x),membershipCanSend:()=>true,boardResumePendingRef:{current:false},canEdit:true,
     roleCapabilities:{canUseTeacherTools:true},demoMode:false,saveBlocked:false,layoutEditing:false,presentation:false,gesture:{current:null},agentEditorEvidence:{current:[original.id]},
     agentSelectionRef:{current:item?[original.id]:[]},committedDisplayItems:item?[item]:[],remoteLiveItems:{},remoteObjectPoses:{},remoteEditorFor:()=>null,
     renderedObjectResponseTarget,applyGraphAssistant:apply,supportsGraphAssistant:d=>d.purpose==='function',membershipWrite:{current:{epoch:1}},pendingMathItem:pending,
     parseDocument,stampNewBoardItemAuthors,acceptedLegacyEditorDraft,setGraphDraft:()=>{},setGraphAssistantRevision:()=>{},closeGraphEditor:()=>close.push(true),
     commitSubjectChange:(_,updated)=>{if(!reject)c.itemsRef.current=[updated]},workChannel:{current:{publishEdit:(...a)=>published.push(a)}},editorDiff:()=>[],
     commit:next=>{if(reject)return false;c.itemsRef.current=stampNewBoardItemAuthors(c.itemsRef.current,next,'teacher');return true},...changes};
   const api=new Function(...Object.keys(c),ts.transpileModule(source+'\nreturn {graphAssistantCommand,saveGraphEditor};',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(c));return {c,api,messages,published,close};
 };
 let w=wire();assert.match(w.api.graphAssistantCommand('Замени функцию: x^2-4'),/проверен локально/);assert.equal(w.c.itemsRef.current[0].graphExpression,'x^2-4');assert.equal(w.published.length,1);n++;
 w=wire({reject:true});assert.match(w.api.graphAssistantCommand('Замени функцию: x^2-4'),/не подтверждено/);assert.equal(w.published.length,0);assert.equal(w.c.itemsRef.current[0].graphExpression,'x^2-9');n++;
 for(const changes of [{isStudent:true},{remoteEditorFor:()=>({})},{agentSelectionRef:{current:[]}},{committedDisplayItems:[{...saved,hidden:true}]},{remoteLiveItems:{q:{...saved,graphExpression:'x'}}}]){
   w=wire({changes});assert.doesNotMatch(w.api.graphAssistantCommand('Замени функцию: x^2-4'),/проверен локально/);assert.equal(w.published.length,0);n++;
 }
 w=wire({item:null,pending:fn});assert.match(w.api.graphAssistantCommand('Замени функцию: x^2-4'),/Черновик/);assert.equal(w.c.itemsRef.current.length,0);w.api.saveGraphEditor();assert.equal(w.c.itemsRef.current[0].createdBy,'teacher');assert.equal(w.c.itemsRef.current[0].graphExpression,'x^2-4');assert.equal(w.close.length,1);n++;
 w=wire({item:null,pending:fn,reject:true});w.api.graphAssistantCommand('Замени функцию: x^2-4');w.api.saveGraphEditor();assert.equal(w.close.length,0);assert.equal(w.c.itemsRef.current.length,0);n++;
 console.log('Native live graph assistant:',n,'checks passed');
}finally{await server.close()}
