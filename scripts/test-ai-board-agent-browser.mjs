/** Real editor regression, only local synthetic fixtures. CHROME_PATH=/usr/bin/google-chrome node scripts/test-ai-board-agent-browser.mjs. Requires non-root sandbox-enabled Chromium. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'vite';
const chromePath=process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(existsSync);
assert.ok(chromePath,'Install sandbox-enabled Chromium or set CHROME_PATH');
assert.notEqual(process.getuid?.(),0,'Run as non-root with Chromium sandbox enabled; do not disable sandbox');
process.env.VITE_LEKTRUS_LOCAL_TEST='true';
delete process.env.VITE_LEKTRUS_API_ORIGIN;delete process.env.VITE_LEKTRUS_BACKEND;
const profile=await mkdtemp(path.join(tmpdir(),'lektrus-agent-browser-'));
let server,chrome,socket;
const jsExceptions=[];
const uid='00000000-0000-4000-8000-00000000a11f',foreign='00000000-0000-4000-8000-00000000f001';
const teacher='00000000-0000-4000-8000-00000000bc01',student='00000000-0000-4000-8000-00000000bc02',viewer='00000000-0000-4000-8000-00000000bc03';
const responseBoard='00000000-0000-4000-8000-00000000bc04';
const key=id=>'lesson-board.document.v1.local-test.board.'+id;
const item=(id,text,x,extra={})=>({id,kind:'text',x,y:100,width:200,height:100,fontSize:18,color:'#20242c',text,createdBy:uid,...extra});
const baseItems=[item('baseline','AGENT_BASE',100),item('other','AGENT_OTHER',450),item('hidden','AGENT_PRIVATE_HIDDEN',700,{hidden:true})];
const studentItems=[item('protected','AGENT_TEACHER_TASK',100,{kind:'checklist',createdBy:foreign,checklistItems:['2x=4'],checklistDone:[false]}),item('own','AGENT_STUDENT_OWN',450),item('private','AGENT_PRIVATE_STUDENT',700,{hidden:true,createdBy:foreign}),item('student-response-quiz','STUDENT_RESPONSE_QUIZ',100,{y:450,kind:'quiz',createdBy:foreign,quizOptions:['first','second'],quizCorrect:1,quizExplanation:'STUDENT_KEY_CANARY',quizRevealed:false}),item('student-response-cover','STUDENT_RESPONSE_COVER',500,{y:450,kind:'cover',createdBy:foreign,coverOpen:false,coverOpacity:1})];
const responseItems=[item('response-quiz','RESPONSE_QUIZ',100,{kind:'quiz',width:320,height:230,quizOptions:['alpha','beta','gamma'],quizCorrect:1,quizExplanation:'PRIVATE_QUIZ_CANARY',quizRevealed:false}),item('response-check','RESPONSE_CHECK',450,{kind:'checklist',width:260,height:180,checklistItems:['duplicate','duplicate','third'],checklistEntryIds:['qa1','qa2','qa3'],checklistDone:[false,false,false]}),item('response-card','RESPONSE_CARD',750,{kind:'flashcard',width:260,height:190,flashcardBack:'PRIVATE_CARD_CANARY',flashcardFlipped:false}),item('response-cover','RESPONSE_COVER',1050,{kind:'cover',width:180,height:180,coverOpen:false,coverOpacity:1}),item('response-plane','RESPONSE_PLANE',150,{y:400,kind:'graph',width:520,height:340,graphFigureId:'blank',graphPurpose:'coordinates',graphXMin:-10,graphXMax:10,graphYMin:-10,graphYMax:10,graphSnap:false,graphGridStep:1,graphPoints:[{id:'p1',x:1,y:2,label:'P',color:'#111111'}]})];
const documentFor=(items,title)=>({version:1,title,view:{x:0,y:0,zoom:1},items});
const record=(id,ownerId,role,participantRole)=>({id,title:'Agent UI fixture '+id.slice(-2),ownerId,role,participantRole,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z'});
try{
 server=await createServer({cacheDir:path.join(profile,'vite'),server:{host:'127.0.0.1',port:0}});await server.listen();
 const base='http://127.0.0.1:'+server.httpServer.address().port;
 chrome=spawn(chromePath,['--headless=new','--enable-automation','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'--window-size=1440,1000','about:blank'],{stdio:['ignore','ignore','pipe']});
 let stderr=''; chrome.stderr.on('data',c=>{stderr=(stderr+c).slice(-6000)});
 let ws;
 for(let i=0;i<200&&!ws;i++){if(chrome.exitCode!==null)break;const m=stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(m)ws=m[1];else await delay(100);}
 assert.ok(ws,'Sandbox-enabled Chrome startup failed: '+stderr);
 const port=new URL(ws).port;const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());const page=pages.find(t=>t.type==='page');assert.ok(page);
 socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise((ok,bad)=>{socket.addEventListener('open',ok,{once:true});socket.addEventListener('error',bad,{once:true})});
 let fileChooserEvents=0;let sequence=0;const pending=new Map();const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},30000);pending.set(id,{resolve:v=>{clearTimeout(timeout);resolve(v)},reject:e=>{clearTimeout(timeout);reject(e)}});socket.send(JSON.stringify({id,method,params}))});
 socket.addEventListener('message',e=>{const data=JSON.parse(e.data);if(data.method==='Runtime.exceptionThrown'){const d=data.params.exceptionDetails;jsExceptions.push({text:d.text,error:d.exception?.description,url:d.url,line:d.lineNumber});if(jsExceptions.length>20)jsExceptions.shift();return;}if(data.method==='Page.fileChooserOpened'){fileChooserEvents++;return;}if(data.method==='Fetch.requestPaused'){const {requestId,request}=data.params;const url=request.url;void call(url.startsWith(base+'/')||/^(?:data|blob):/.test(url)?'Fetch.continueRequest':'Fetch.failRequest',url.startsWith(base+'/')||/^(?:data|blob):/.test(url)?{requestId}:{requestId,errorReason:'BlockedByClient'});return;}const job=pending.get(data.id);if(!job)return;pending.delete(data.id);data.error?job.reject(new Error(data.error.message)):job.resolve(data.result)});
 const evalJs=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result?.value};
 const wait=async(expression,why)=>{for(let i=0;i<450;i++){try{if(await evalJs(expression))return}catch(e){if(!/context|navigation/i.test(String(e)))throw e;}await delay(100)}throw Error(why+'; '+await evalJs('document.body?.innerText.slice(0,1200)'))};
 const click=async selector=>assert.equal(await evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.scrollIntoView({block:'center'});e.click();return true})()`),true,'Missing '+selector);
 await call('Runtime.enable');await call('Page.enable');
 // Browser-provided attestation from the same Chrome process used for the rest
 // of this acceptance test. Do not retry with weaker sandbox flags.
 // See Chromium sandbox_internals.ts, linuxHandler(), for status row names.
 const actualArgs=(await call('Browser.getBrowserCommandLine')).arguments;
 assert.ok(Array.isArray(actualArgs)&&actualArgs.length>0,'Chrome command line unavailable');
 const banned=/^--(?:no-sandbox|disable-sandbox|disable-setuid-sandbox|disable-namespace-sandbox|disable-seccomp-filter-sandbox|disable-gpu-sandbox|single-process|no-zygote|disable-web-security)(?:=|$)/;
 assert.ok(!actualArgs.some(arg=>banned.test(arg)),'Unsafe sandbox flag in actual command line');
 const chromeVersion=await call('Browser.getVersion');
 const sandboxNav=await call('Page.navigate',{url:'chrome://sandbox/'});
 assert.ok(!sandboxNav.errorText,'Chrome sandbox status page unavailable: '+sandboxNav.errorText);
 let sandboxStatus;
 for(let i=0;i<100&&!sandboxStatus;i++){
   try {
     const info=await evalJs("(()=>{const e=document.getElementById('evaluation'),s=document.getElementById('sandbox-status');if(location.href!=='chrome://sandbox/'||!e?.innerText.trim()||!s)return null;return {evaluation:e.innerText.trim(),rows:Object.fromEntries([...s.querySelectorAll('tr')].filter(r=>r.cells.length===2).map(r=>[r.cells[0].innerText.trim(),r.cells[1].innerText.trim()]))}})()");
     if(info?.evaluation&&Object.keys(info.rows).length)sandboxStatus=info;
   } catch { /* Navigation may have destroyed the old execution context. */ }
   if(!sandboxStatus)await delay(100);
 }
 assert.ok(sandboxStatus,'Sandbox attestation did not load');
 const rows=sandboxStatus.rows;
 assert.equal(sandboxStatus.evaluation,'You are adequately sandboxed.','Chrome itself reports inadequate sandboxing');
 assert.ok(rows['Layer 1 Sandbox']==='Namespace'||rows['Layer 1 Sandbox']==='SUID'||rows['Namespace Sandbox']==='Yes'||rows['SUID Sandbox']==='Yes','Layer 1 sandbox is missing');
 assert.equal(rows['PID namespaces'],'Yes','PID namespace sandbox is missing');
 assert.equal(rows['Network namespaces'],'Yes','Network namespace sandbox is missing');
 assert.equal(rows['Seccomp-BPF sandbox'],'Yes','Seccomp-BPF renderer sandbox is missing');
 console.log('BROWSER_SANDBOX_CONFIRMED '+JSON.stringify({product:chromeVersion.product,evaluation:sandboxStatus.evaluation,rows}));
 // No network access to deployed sites, account data or external services.
 await call('Page.setInterceptFileChooserDialog',{enabled:true});
 await call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')",'Local test home');
 { // independently seeded native modal and physical touch frame regression
const math='00000000-0000-4000-8000-00000000d101';
const key='lesson-board.document.v1.local-test.board.'+math;
const anchor={id:'subject-anchor',kind:'text',x:100,y:100,width:200,height:100,fontSize:18,color:'#20242c',text:'AGENT_MOBILE_MATH',createdBy:uid};
const fixture={version:1,title:'Mobile subject fixture',subject:'Математика',view:{x:0,y:0,zoom:1},items:[anchor]};
const record={id:math,title:fixture.title,ownerId:uid,role:'owner',createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z'};
 await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Return to workspace before isolated native editors');
 // Seed just one synthetic teacher board in the same local-only application origin.
 // Use the exact product parser, not a handwritten subset or a race with mount autosave.
 const {parseDocument}=await server.ssrLoadModule('/src/boardModel.ts');
 const canonicalFixture=parseDocument(JSON.stringify(fixture));
 assert.deepEqual(parseDocument(JSON.stringify(canonicalFixture)),canonicalFixture,'Canonical fixture is idempotent');
 assert.equal(canonicalFixture.items.length,1);assert.equal(canonicalFixture.items[0].id,anchor.id);
 console.log('MOBILE_QA_CANONICAL_SEED '+JSON.stringify(canonicalFixture.items));
 await evalJs(`(()=>{localStorage.setItem('lesson-board.local-test.boards.v1',${JSON.stringify(JSON.stringify([record]))});localStorage.setItem('lesson-board.local-test.board-members.v1','[]');localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify(canonicalFixture))});return true})()`);
 assert.equal(await evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).subject`),'Математика');
 // Native selected-object definition edits through real assistant, then editor controls.
 const modalTeacher='00000000-0000-4000-8000-00000000e101',modalStudent='00000000-0000-4000-8000-00000000e102',modalViewer='00000000-0000-4000-8000-00000000e103';
 const foreign='00000000-0000-4000-8000-00000000f001';
 const mk=(id,kind,text,x,y,extra={})=>({id,kind,text,x,y,width:260,height:180,color:'#20242c',fontSize:18,createdBy:uid,...extra});
 const modalItems=[mk('native-formula','formula','x^2',100,100),mk('native-table','table','AGENT_NATIVE_TABLE',420,100,{tableRows:2,tableCols:2,tableCells:['A','B','C','D'],tableRowIds:['row-a','row-b'],tableColIds:['col-a','col-b'],tableHeader:true,fontSize:13}),mk('native-check','checklist','AGENT_NATIVE_CHECK',740,100,{checklistItems:['first','second'],checklistEntryIds:['entry-a','entry-b'],checklistDone:[false,true]}),mk('native-quiz','quiz','AGENT_NATIVE_QUIZ',100,400,{quizOptions:['alpha','beta','gamma'],quizCorrect:1,quizExplanation:'key preserved',quizSelected:0,quizRevealed:false}),mk('native-card','flashcard','AGENT_NATIVE_CARD',420,400,{flashcardBack:'old back',flashcardFlipped:false,flashcardMastery:'known'}),mk('native-locked','formula','AGENT_NATIVE_LOCKED',740,400,{locked:true}),mk('native-hidden','formula','AGENT_NATIVE_HIDDEN',1060,400,{hidden:true})];
 const modalKey=id=>'lesson-board.document.v1.local-test.board.'+id;
 const canonicalModal=(title,items)=>parseDocument(JSON.stringify({version:1,title,subject:'Математика',view:{x:0,y:0,zoom:1},items}));
 const teacherDoc=canonicalModal('Native modal teacher',modalItems),studentDoc=canonicalModal('Native modal student',modalItems.map(i=>({...i,createdBy:foreign}))),viewerDoc=canonicalModal('Native modal viewer',[mk('viewer-anchor','text','Viewer',100,100)]);
 const makeRecord=(id,doc,role,ownerId,participantRole)=>({id,title:doc.title,ownerId,role,participantRole,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z'});
 const modalRecords=[makeRecord(modalTeacher,teacherDoc,'owner',uid),makeRecord(modalStudent,studentDoc,'editor',foreign,'student'),makeRecord(modalViewer,viewerDoc,'viewer',foreign)];
 const modalMembers=[modalStudent,modalViewer].map((boardId,i)=>({boardId,userId:uid,role:i?'viewer':'editor',addedAt:'2026-01-01T00:00:00Z'}));
 await evalJs(`(()=>{localStorage.setItem('lesson-board.local-test.boards.v1',${JSON.stringify(JSON.stringify([record,...modalRecords]))});localStorage.setItem('lesson-board.local-test.board-members.v1',${JSON.stringify(JSON.stringify(modalMembers))});for(const [k,v] of Object.entries(${JSON.stringify({[modalKey(modalTeacher)]:teacherDoc,[modalKey(modalStudent)]:studentDoc,[modalKey(modalViewer)]:viewerDoc})}))localStorage.setItem(k,JSON.stringify(v));return true})()`);
 const desktopVisible=selector=>`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return !!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0})()`;
 const desktopClick=async selector=>assert.equal(await evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.click();return true})()`),true,'Missing native control '+selector);
 const desktopSet=async(selector,value)=>assert.equal(await evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;const p=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));return e.value===${JSON.stringify(value)}})()`),true,'Native field update '+selector);
 const desktopOpenAssistant=async()=>{if(!await evalJs("!!document.querySelector('.board-ai-panel')")){await desktopClick('.toolbar-ai-button');await wait(desktopVisible('.board-ai-chat-compose input'),'Desktop assistant visible')}};
 const desktopSubmit=async prompt=>{await desktopOpenAssistant();await desktopSet('.board-ai-chat-compose input',prompt);await desktopClick('.board-ai-chat-compose button');};
 const desktopChat=async prompt=>{await desktopSubmit(prompt);await wait(`(()=>{const a=[...document.querySelectorAll('.board-ai-chat-message')];return a.at(-2)?.classList.contains('user')&&a.at(-2).querySelector('p')?.textContent===${JSON.stringify(prompt)}&&a.at(-1)?.classList.contains('assistant')&&!document.querySelector('.board-ai-chat-pending')})()`,'Fresh assistant response '+prompt);return evalJs("[...document.querySelectorAll('.board-ai-chat-message.assistant p')].at(-1).textContent")};
 const modalState=id=>evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(modalKey(id))})).items`);
 const modalOpen=async id=>{const old=await evalJs('performance.timeOrigin');const title=modalRecords.find(x=>x.id===id).title;const nav=await call('Page.navigate',{url:base+'/board/'+id});assert.ok(!nav.errorText);await wait(`(()=>{const e=document.querySelector('.board-title,.lektrus-board-title-static');return performance.timeOrigin!==${old}&&location.pathname===${JSON.stringify('/board/'+id)}&&!!document.querySelector('section.board .board-object[data-object]')&&(e?.value??e?.textContent)===${JSON.stringify(title)}})()`,'Exact new desktop native board ready '+id);if(id!==modalViewer)await desktopOpenAssistant();};
 const editorPrompt='Открой редактор выделенного';
 const targetSelected=id=>`document.querySelectorAll('section.board .board-object.selected').length===1&&!!document.querySelector(${JSON.stringify('.board-object.selected[data-object="'+id+'"]')})`;
 const openExisting=async(spec)=>{await desktopChat('Выдели «'+spec.label+'»');await wait(targetSelected(spec.id),'Exact target selected '+spec.id);await desktopSubmit(editorPrompt);await wait(desktopVisible(spec.modal),'Actual native editor '+spec.id);await wait("!document.querySelector('.board-ai-panel')",'Assistant yields to native editor');assert.equal(await evalJs(`document.querySelector(${JSON.stringify(spec.field)}).value`),spec.initial,'Target-specific original field '+spec.id);};
 const closeExisting=async(spec,save)=>{assert.equal(await evalJs(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(spec.modal+' .'+spec.footer+' button')})].find(b=>b.textContent.trim()===${JSON.stringify(save?'Сохранить':'Отмена')});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.click();return true})()`),true,'Exact native save/cancel button '+spec.id);await wait(`!document.querySelector(${JSON.stringify(spec.modal)})`,'Native editor closed '+spec.id);await desktopOpenAssistant();const pair=await evalJs("[...document.querySelectorAll('.board-ai-chat-message')].slice(-2).map(e=>({role:e.classList.contains('user')?'user':'assistant',text:e.querySelector('p')?.textContent}))");assert.equal(pair[0]?.text,editorPrompt);assert.equal(pair[1]?.role,'assistant');assert.match(pair[1]?.text??'',/^Открыт штатный редактор выбранного объекта/);};
 const applyDraft=async(spec,command,expected,accepted)=>{
   const widget=spec.modal+' .board-native-draft-assistant';await wait(desktopVisible(widget+' summary'),'Actual assistant inside native editor '+spec.id);
   if(!await evalJs(`document.querySelector(${JSON.stringify(widget)}).open`))await desktopClick(widget+' summary');
   await desktopSet(widget+' input[aria-label="Команда помощнику редактора"]',command);await desktopClick(widget+' button');
   await wait(`!!document.querySelector(${JSON.stringify(widget+' [role="status"]')})?.textContent`,'Native draft command status '+spec.id);
   const receipt=await evalJs(`document.querySelector(${JSON.stringify(widget+' [role="status"]')}).textContent`);
   if(accepted)assert.match(receipt,/^Изменён черновик текущего редактора/);else assert.doesNotMatch(receipt,/^Изменён черновик/);
   assert.equal(await evalJs(`document.querySelector(${JSON.stringify(spec.field)}).value`),expected,'Actual native field after draft assistant '+spec.id);
 };
 const specs=[
 {id:'native-formula',command:'Замени формулу: ',label:'x^2',modal:'.formula-editor-modal',footer:'formula-editor-footer',field:'#formula-source',initial:'x^2',changed:'x^2+2x+1',updates:i=>({...i,text:'x^2+2x+1'})},
 {id:'native-table',command:'Заполни ячейку 1 2: ',label:'AGENT_NATIVE_TABLE',modal:'.table-editor-modal',footer:'table-editor-footer',field:'.table-editor-grid textarea:nth-child(2)',initial:'B',changed:'B edited',updates:i=>({...i,tableCells:['A','B edited','C','D']})},
 {id:'native-check',command:'Замени название: ',label:'AGENT_NATIVE_CHECK',modal:'.checklist-editor-modal',footer:'checklist-editor-footer',field:'.checklist-title-input input',initial:'AGENT_NATIVE_CHECK',changed:'AGENT_NATIVE_CHECK_EDITED',updates:i=>({...i,text:'AGENT_NATIVE_CHECK_EDITED'})},
 {id:'native-quiz',command:'Замени вопрос: ',label:'AGENT_NATIVE_QUIZ',modal:'.quiz-editor-modal',footer:'quiz-editor-footer',field:'.quiz-question-editor textarea',initial:'AGENT_NATIVE_QUIZ',changed:'AGENT_NATIVE_QUIZ_EDITED',updates:i=>({...i,text:'AGENT_NATIVE_QUIZ_EDITED',quizSelected:undefined,quizRevealed:false})},
 {id:'native-card',command:'Замени обратную сторону: ',label:'AGENT_NATIVE_CARD',modal:'.flashcard-editor-modal',footer:'flashcard-editor-footer',field:'.flashcard-editor-compose label:nth-child(2) textarea',initial:'old back',changed:'new back',updates:i=>({...i,flashcardBack:'new back',flashcardFlipped:false,flashcardMastery:undefined})},
 ];
 await modalOpen(modalTeacher);assert.deepEqual(await modalState(modalTeacher),teacherDoc.items);
 // All five save/cancel cases passed on this exact product SHA in run 53035216972.
 // Keep one genuine quiz edit here to anchor the remaining reload proof; no repeat of prior desktop suites.
 for(const spec of specs.filter(s=>s.id==='native-quiz')){
   const before=await modalState(modalTeacher);await openExisting(spec);await applyDraft(spec,'Удали всё',spec.initial,false);const cancelled=spec.id==='native-formula'?'x+3':'CANCEL_'+spec.id;await applyDraft(spec,spec.command+cancelled,cancelled,true);assert.deepEqual(await modalState(modalTeacher),before,'Assistant only changed draft '+spec.id);await closeExisting(spec,false);assert.deepEqual(await modalState(modalTeacher),before,'Cancel must preserve complete document '+spec.id);
   await openExisting(spec);await applyDraft(spec,spec.command+spec.changed,spec.changed,true);assert.deepEqual(await modalState(modalTeacher),before,'No durable change until native save '+spec.id);await closeExisting(spec,true);
   const expected=canonicalModal(teacherDoc.title,before.map(i=>i.id===spec.id?spec.updates(i):i)).items;
   await wait(`(()=>{const xs=JSON.parse(localStorage.getItem(${JSON.stringify(modalKey(modalTeacher))})).items;const order=v=>Array.isArray(v)?v.map(order):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,order(v[k])])):v;return JSON.stringify(order(xs))===JSON.stringify(order(${JSON.stringify(expected)}))})()`,'Exact saved native mutation '+spec.id);
   assert.deepEqual(await modalState(modalTeacher),expected,'Only intended exact content changed '+spec.id);assert.equal(await evalJs(`!!document.querySelector(${JSON.stringify('.board-object[data-object="'+spec.id+'"]')})`),true,'Saved target still rendered');console.log('NATIVE_EDITOR_SAVE_CANCEL_CONFIRMED '+spec.id);
 }
 const modalStable=await modalState(modalTeacher);
 const modalDeny=async(id,reason)=>{const before=await modalState(id),r=await desktopChat(editorPrompt);console.log('NATIVE_EDITOR_REFUSAL '+JSON.stringify({reason,r}));
   assert.doesNotMatch(r,/^Открыт (?:штатный )?редактор(?:[. ,:]|$)/i,reason+' must not claim editor opened');
   assert.match(r,reason==='student'?/^Открытие редактора через помощника доступно преподавателю;/:/^Выберите один доступный, видимый незаблокированный объект/,reason+' exact refusal');
   assert.equal(await evalJs("!!document.querySelector('.formula-editor-modal,.table-editor-modal,.checklist-editor-modal,.quiz-editor-modal,.flashcard-editor-modal,.board-native-draft-assistant')"),false,reason+' no native editor opened');
   assert.equal(await evalJs("!!document.querySelector('.board-ai-panel')"),true,reason+' assistant remains available');assert.deepEqual(await modalState(id),before,reason+' complete persisted document unchanged');};
 await desktopChat('Сними выделение');await modalDeny(modalTeacher,'no selection');await desktopChat('Выдели «AGENT_NATIVE_LOCKED»');await modalDeny(modalTeacher,'locked');await desktopChat('Сними выделение');await desktopChat('Выдели «AGENT_NATIVE_HIDDEN»');await modalDeny(modalTeacher,'hidden');await desktopChat('Выдели все объекты');await modalDeny(modalTeacher,'multiple');assert.deepEqual(await modalState(modalTeacher),modalStable);
 await modalOpen(modalTeacher);assert.deepEqual(await modalState(modalTeacher),modalStable,'Native saved content survives real board reload');
 await modalOpen(modalStudent);const studyBefore=await modalState(modalStudent);await desktopChat('Выдели «AGENT_NATIVE_QUIZ»');await wait(targetSelected('native-quiz'),'Student selected teacher quiz');await modalDeny(modalStudent,'student');assert.equal(await evalJs("!!document.querySelector('.board-native-draft-assistant')"),false,'No native draft assistant in student role');assert.deepEqual(await modalState(modalStudent),studyBefore,'Student cannot edit teacher definition');
 await modalOpen(modalViewer);assert.equal(await evalJs("!!document.querySelector('.toolbar-ai-button')"),false);assert.deepEqual(await modalState(modalViewer),viewerDoc.items);
 console.log('NATIVE_MODAL_REMAINING_CONFIRMED native quiz save/cancel/reload and exact locked/hidden/none/multiple, student/viewer role gates');
 // Graph native editor regression: true live editing, not pretend draft/save semantics.
 const graphTeacher='00000000-0000-4000-8000-00000000e104',graphStudent='00000000-0000-4000-8000-00000000e105';
 const {makeMathPresetItem}=await server.ssrLoadModule('/src/lektrusMathPresets.ts');
 const graphItems=[{...makeMathPresetItem('quadratic',360,260,'qa-curve'),text:'QA_CURVE',createdBy:uid,graphExpression:'x^2-4',graphXMin:-10,graphXMax:10,graphYMin:-12,graphYMax:12,graphShowCurve:true,graphPoints:[]},{...makeMathPresetItem('free',970,260,'qa-geometry'),text:'QA_GEOMETRY',createdBy:uid,graphPoints:[{x:0,y:0,label:'A',color:'#111111'},{x:2,y:0,label:'B',color:'#111111'}],graphSegments:[],graphPolygons:[],graphConstraints:[]}, {...mk('qa-graph-guard','text','QA_UNTOUCHED',100,650)}, {...makeMathPresetItem('quadratic',970,650,'qa-locked-graph'),text:'QA_LOCKED_GRAPH',createdBy:uid,locked:true,graphExpression:'x^2-4'}];
 const graphTeacherDoc=canonicalModal('Graph native teacher',graphItems),graphStudentDoc=canonicalModal('Graph native student',graphItems.map(i=>({...i,createdBy:foreign})));
 assert.deepEqual(parseDocument(JSON.stringify(graphTeacherDoc)),graphTeacherDoc);assert.deepEqual(parseDocument(JSON.stringify(graphStudentDoc)),graphStudentDoc);
 const graphRecords=[makeRecord(graphTeacher,graphTeacherDoc,'owner',uid),makeRecord(graphStudent,graphStudentDoc,'editor',foreign,'student')];
 await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Return home before graph fixtures');
 await evalJs(`(()=>{const append=(k,v)=>localStorage.setItem(k,JSON.stringify([...JSON.parse(localStorage.getItem(k)||'[]'),...v]));append('lesson-board.local-test.boards.v1',${JSON.stringify(graphRecords)});append('lesson-board.local-test.board-members.v1',${JSON.stringify([{boardId:graphStudent,userId:uid,role:'editor',addedAt:'2026-01-01T00:00:00Z'}])});for(const [k,v] of Object.entries(${JSON.stringify({[modalKey(graphTeacher)]:graphTeacherDoc,[modalKey(graphStudent)]:graphStudentDoc})}))localStorage.setItem(k,JSON.stringify(v));return true})()`);
 const graphOpen=async id=>{const old=await evalJs('performance.timeOrigin');const title=graphRecords.find(x=>x.id===id).title;const nav=await call('Page.navigate',{url:base+'/board/'+id});assert.ok(!nav.errorText);await wait(`(()=>{const e=document.querySelector('.board-title,.lektrus-board-title-static');return performance.timeOrigin!==${old}&&location.pathname===${JSON.stringify('/board/'+id)}&&!!document.querySelector('.board-object[data-object="qa-curve"]')&&(e?.value??e?.textContent)===${JSON.stringify(title)}})()`,'Exact graph board ready '+id);await desktopOpenAssistant();};
 const graphEditor='.lektrus-graph-dialog',graphWidget=graphEditor+' .board-native-draft-assistant';
 const graphSelect=async(label,id)=>{await desktopChat('Выдели «'+label+'»');await wait(targetSelected(id),'Exact graph selection '+id);await desktopSubmit(editorPrompt);await wait(desktopVisible(graphEditor),'Native graph editor displayed '+id);await wait("!document.querySelector('.board-ai-panel')",'Assistant yields to native graph editor');};
 const graphApply=async(command,success)=>{if(!await evalJs(`document.querySelector(${JSON.stringify(graphWidget)}).open`))await desktopClick(graphWidget+' summary');await desktopSet(graphWidget+' input[aria-label="Команда помощнику редактора"]',command);await desktopClick(graphWidget+' button');await wait(`!!document.querySelector(${JSON.stringify(graphWidget+' [role="status"]')})?.textContent`,'Graph assistant receipt');const reply=await evalJs(`document.querySelector(${JSON.stringify(graphWidget+' [role="status"]')}).textContent`);console.log('NATIVE_GRAPH_COMMAND '+JSON.stringify({command,reply}));if(success)assert.match(reply,/^График изменён и проверен локально/);else assert.doesNotMatch(reply,/^График изменён и проверен локально/);return reply;};
 const graphSaved=async(predicate,label)=>wait(`(()=>{const xs=JSON.parse(localStorage.getItem(${JSON.stringify(modalKey(graphTeacher))})).items;return (${predicate})(xs)})()`,label);
 // Measure plotted SVG intersections, not a separate solver or merely a label.
 const rootExpression=selector=>`(()=>{const scope=document.querySelector(${JSON.stringify(selector)}),curve=scope?.querySelector('path.graph-curve'),svg=curve?.ownerSVGElement;if(!curve||!svg)return null;const axis=[...svg.querySelectorAll('.graph-axes line')].find(l=>l.getAttribute('y1')===l.getAttribute('y2'));const clipId=curve.getAttribute('clip-path')?.match(/^url\\(#(.+)\\)$/)?.[1];const rect=clipId&&document.getElementById(clipId)?.querySelector('rect');if(!axis||!rect)return null;const y=Number(axis.getAttribute('y1')),left=Number(rect.getAttribute('x')),width=Number(rect.getAttribute('width'));if(!width)return null;const roots=[];let prev=null;for(const m of curve.getAttribute('d').matchAll(/([ML])(-?[0-9.]+) (-?[0-9.]+)/g)){const x=Number(m[2]),dy=Number(m[3])-y;if(m[1]==='M')prev=null;if(Math.abs(dy)<.00001)roots.push(x);else if(prev&&prev.dy*dy<0)roots.push(prev.x+(x-prev.x)*(-prev.dy)/(dy-prev.dy));prev={x,dy}}return [...new Set(roots.map(x=>Math.round((-10+(x-left)*20/width)*100)/100))].sort((a,b)=>a-b)})()`;
 const rootsAt=async(selector,expected,evaluate=evalJs)=>{const actual=await evaluate(rootExpression(selector));assert.ok(Array.isArray(actual)&&actual.length===2,selector+' actual SVG roots '+JSON.stringify(actual));assert.ok(actual.every((x,i)=>Math.abs(x-expected[i])<=.03),selector+' actual SVG roots '+JSON.stringify(actual));console.log('GRAPH_SVG_ROOTS '+JSON.stringify({selector,actual}));};
 const graphGuard=graphTeacherDoc.items.find(i=>i.id==='qa-graph-guard');
 await graphOpen(graphTeacher);await graphSelect('QA_CURVE','qa-curve');await rootsAt(graphEditor,[-2,2]);
 await graphApply('Замени функцию: y=x^2-9',true);await graphSaved("xs=>xs.find(x=>x.id==='qa-curve')?.graphExpression==='x^2-9'",'Exact live graph expression saved');await rootsAt(graphEditor,[-3,3]);
 const curveStable=await modalState(graphTeacher);await graphApply('Замени функцию: y=1/**',false);assert.deepEqual(await modalState(graphTeacher),curveStable,'Invalid function leaves full durable document unchanged');await rootsAt(graphEditor,[-3,3]);
 await desktopClick(graphEditor+' .graph-editor-footer button.primary');await wait(`!document.querySelector(${JSON.stringify(graphEditor)})`,'Live graph done');await rootsAt('.board-object[data-object="qa-curve"]',[-3,3]);assert.deepEqual((await modalState(graphTeacher)).find(i=>i.id==='qa-graph-guard'),graphGuard);
 await graphSelect('QA_GEOMETRY','qa-geometry');await graphApply('Добавь точку (2; 3)',true);await graphSaved("xs=>xs.find(x=>x.id==='qa-geometry')?.graphPoints?.some(p=>p.x===2&&p.y===3&&p.label==='C')",'Exact C vertex persisted');
 await graphApply('Переименуй точку C в D',true);await graphSaved("xs=>xs.find(x=>x.id==='qa-geometry')?.graphPoints?.some(p=>p.label==='D')",'Renamed D vertex persisted');
 const beforeStale=await modalState(graphTeacher);await graphApply('Перемести точку C в (3; 4)',false);assert.deepEqual(await modalState(graphTeacher),beforeStale,'Stale vertex label cannot mutate document');
 await graphApply('Перемести точку D в (3; 4)',true);await graphSaved("xs=>xs.find(x=>x.id==='qa-geometry')?.graphPoints?.some(p=>p.label==='D'&&p.x===3&&p.y===4)",'Exact D position persisted');
 await graphApply('Соедини точки A и D отрезком',true);await graphSaved("xs=>xs.find(x=>x.id==='qa-geometry')?.graphSegments?.some(s=>s.kind==='segment'&&s.a===0&&s.b===2)",'Exact A-D segment persisted');
 await wait(`(()=>{const g=document.querySelector(${JSON.stringify(graphEditor)});return g.querySelectorAll('.graph-point').length===3&&g.querySelectorAll('line.graph-object-segment').length===1})()`,'Native geometry preview actual 3 vertices and segment');
 await desktopClick(graphEditor+' .graph-editor-footer button.primary');await wait(`!document.querySelector(${JSON.stringify(graphEditor)})`,'Live geometry done');
 const graphStable=await modalState(graphTeacher);assert.deepEqual(graphStable.find(i=>i.id==='qa-graph-guard'),graphGuard);assert.deepEqual(graphStable.find(i=>i.id==='qa-locked-graph'),graphTeacherDoc.items.find(i=>i.id==='qa-locked-graph'));assert.deepEqual(graphStable.find(i=>i.id==='qa-curve'),curveStable.find(i=>i.id==='qa-curve'));
 await graphOpen(graphTeacher);assert.deepEqual(await modalState(graphTeacher),graphStable,'Graph+geometry durable reload');await rootsAt('.board-object[data-object="qa-curve"]',[-3,3]);await wait("document.querySelector('.board-object[data-object=qa-geometry]')?.querySelectorAll('line.graph-object-segment').length===1",'Reloaded real geometry line');
 await desktopChat('Выдели «QA_LOCKED_GRAPH»');await desktopChat(editorPrompt);assert.equal(await evalJs(`!!document.querySelector(${JSON.stringify(graphEditor)})`),false);assert.deepEqual(await modalState(graphTeacher),graphStable);
 await graphOpen(graphStudent);const graphStudentBefore=await modalState(graphStudent);await desktopChat('Выдели «QA_CURVE»');const graphStudentReceipt=await desktopChat(editorPrompt);assert.match(graphStudentReceipt,/^Открытие редактора через помощника доступно преподавателю;/);assert.equal(await evalJs(`!!document.querySelector(${JSON.stringify(graphEditor+','+graphWidget)})`),false);assert.deepEqual(await modalState(graphStudent),graphStudentBefore);
 console.log('NATIVE_GRAPH_DESKTOP_CONFIRMED curve roots ±2→±3 real SVG, live exact geometry vertices/segment, stale label, locked/student gates and desktop reload');
 await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Return to workspace before isolated mobile case');
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true,screenWidth:390,screenHeight:844,screenOrientation:{type:'portraitPrimary',angle:0}});
 await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 const navigation=await call('Page.navigate',{url:base+'/board/'+math});assert.ok(!navigation.errorText,'Navigation failed: '+navigation.errorText);
 // The product deliberately runs BoardApp inside a same-origin rotated iframe on mobile web.
 const frameSelector='.lektrus-browser-board-frame';
 const frameReady=`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)});return !!f&&getComputedStyle(f).visibility==='visible'&&!!f.contentDocument?.querySelector('section.board [data-object="subject-anchor"]')})()`;
 await wait(frameReady,'Actual mobile landscape frame did not render synthetic board');
 const frameState=await evalJs(`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)}),w=f.contentWindow,d=f.contentDocument,r=f.getBoundingClientRect();return {outerWidth:innerWidth,outerHeight:innerHeight,outerTouch:navigator.maxTouchPoints,outerCoarse:matchMedia('(any-pointer:coarse)').matches,innerWidth:w.innerWidth,innerHeight:w.innerHeight,innerTouch:w.navigator.maxTouchPoints,innerCoarse:w.matchMedia('(pointer:coarse)').matches,rotated:f.parentElement.dataset.rotated==='true',outerOrigin:location.origin,innerOrigin:w.location.origin,path:w.location.pathname,frameMarker:new URLSearchParams(w.location.search).get('lektrus-board-frame'),bounds:[r.left,r.top,r.right,r.bottom],title:d.querySelector('.board-title')?.value}})()`);
 assert.deepEqual([frameState.outerWidth,frameState.outerHeight],[390,844],'Physical portrait viewport');assert.ok(frameState.outerTouch>=1&&frameState.outerCoarse,'Physical touch and coarse pointer');
 assert.ok(frameState.rotated&&frameState.innerWidth>frameState.innerHeight,'Logical rotated landscape board');assert.deepEqual([frameState.innerWidth,frameState.innerHeight],[844,390],'Logical landscape viewport');assert.ok(frameState.innerTouch>=1&&frameState.innerCoarse,'Inner touch and coarse pointer');
 assert.equal(frameState.outerOrigin,base);assert.equal(frameState.innerOrigin,base);assert.equal(frameState.path,'/board/'+math);assert.equal(frameState.frameMarker,'1');assert.equal(frameState.title,fixture.title);assert.ok(Math.abs(frameState.bounds[2]-frameState.bounds[0]-390)<2&&Math.abs(frameState.bounds[3]-frameState.bounds[1]-844)<2,'Actual rotated frame covers portrait host');
 console.log('SUBJECT_MOBILE_FRAME '+JSON.stringify(frameState));
 // All subsequent UI queries run within the actual board frame realm. This
 // preserves its own document, Event/HTMLInputElement prototypes, viewport and storage.
 const boardEval=expression=>evalJs(`document.querySelector(${JSON.stringify(frameSelector)}).contentWindow.eval(${JSON.stringify(expression)})`);
 const boardWait=(expression,why)=>wait(`document.querySelector(${JSON.stringify(frameSelector)})?.contentWindow?.eval(${JSON.stringify(expression)})`,why);
 const visible=selector=>`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return !!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility==='visible'})()`;
 const tap=async selector=>{
   const point=await evalJs(`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)}),d=f.contentDocument,e=[...d.querySelectorAll(${JSON.stringify(selector)})].find(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0);if(!e)return null;e.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});const r=e.getBoundingClientRect(),fr=f.getBoundingClientRect(),p={x:r.left+r.width/2,y:r.top+r.height/2},hit=d.elementFromPoint(p.x,p.y);if(!e.contains(hit))return {error:true,target:e.outerHTML.slice(0,200),hit:hit?.outerHTML.slice(0,200),rect:r.toJSON()};return f.parentElement.dataset.rotated==='true'?{x:fr.right-p.y,y:fr.top+p.x}:{x:fr.left+p.x,y:fr.top+p.y}})()`);
   assert.ok(point&&!point.error,'Mobile actual touch target not hit-testable '+selector+' '+JSON.stringify(point));assert.ok(point.x>=0&&point.x<=390&&point.y>=0&&point.y<=844,'Touch outside physical viewport '+JSON.stringify(point));
   await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,id:1}]});await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await delay(250);
 };
 const assistantOpen=async()=>{
   const more='nav.mobile-board-tools button.mobile-tools-more[aria-label="Все инструменты"]',assistant='.mobile-tools-sheet button[aria-label="AI-помощник"]';
   await boardWait(visible(more),'Visible actual mobile all-tools control');await tap(more);await boardWait(visible(assistant),'Visible mobile assistant sheet entry');await tap(assistant);await boardWait(visible('.board-ai-chat-compose input'),'Visible mobile assistant input');
 };
 const readItems=()=>boardEval(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).items`);
 assert.equal(await boardEval(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).subject`),'Математика','Same-origin board document inside frame');
 assert.deepEqual(await readItems(),await evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).items`),'Shared origin storage');
 const before=await readItems();assert.deepEqual(before,canonicalFixture.items,'Initial persisted baseline must exactly equal canonical product model');
 const verifyUnchanged=async(label)=>{
   const after=await readItems(),outerAfter=await evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).items`);
   console.log('MOBILE_QA_SAVED_STATE '+JSON.stringify({label,before,after,outerAfter}));
   assert.deepEqual(after,before,label+' complete local item state unchanged');
   assert.deepEqual(outerAfter,before,label+' exact top-level same-origin state unchanged');
   assert.equal(await boardEval("document.querySelectorAll('section.board .board-object[data-object]').length"),1,label+' exactly one rendered original object');
   assert.equal(await boardEval("!!document.querySelector('section.board [data-object=\"subject-anchor\"]')"),true,label+' original object still rendered');
 };

 await assistantOpen();
 const prompt='Открой предметный инструмент Дроби';
 await tap('.board-ai-chat-compose input');await call('Input.insertText',{text:prompt});
 assert.equal(await boardEval("document.querySelector('.board-ai-chat-compose input').value"),prompt,'Actual touch input receives full command');
 await tap('.board-ai-chat-compose button');
 await boardWait(visible('.lektrus-fraction-dialog'),'Actual native fraction editor open');
 await boardWait("!document.querySelector('.board-ai-panel')",'Assistant hides during native fraction editor');
 assert.ok((await boardEval("document.querySelector('.lektrus-fraction-dialog').innerText")).includes('Наглядные дроби'),'Actual fraction editor heading');
 await boardWait(visible('.lektrus-fraction-numbers input'),'Fraction numbers ready');
 // Empty detached draft is discarded via its actual visible native close control.
 await tap('.lektrus-fraction-dialog button[aria-label="Закрыть"]');
 await boardWait("!document.querySelector('.lektrus-fraction-dialog')",'Native fraction editor closed');
 await verifyUnchanged('Immediately after native close');
 await assistantOpen();
 const pair=await boardEval("[...document.querySelectorAll('.board-ai-chat-message')].slice(-2).map(e=>({role:e.classList.contains('user')?'user':'assistant',text:e.querySelector('p')?.textContent}))");
 assert.equal(pair[0]?.role,'user');assert.equal(pair[0]?.text,prompt);assert.equal(pair[1]?.role,'assistant');assert.match(pair[1]?.text??'',/^Открыт (?:штатный )?редактор(?:[. ,]|$)/i);assert.doesNotMatch(pair[1]?.text??'',/не удалось|не откры|не подтверж|не выполн/i);
 await verifyUnchanged('After reopening assistant and verifying retained receipt');assert.equal(await evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).subject`),'Математика','Subject metadata unchanged');
 // The old document can still satisfy frameReady immediately after reload() schedules
 // navigation. Pin its identity and time origin, then wait for the genuinely new
 // document to render the original board item (not merely the outer host/loader).
 const oldFrameOrigin=await evalJs(`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)});window.__qaOldFrameDocument=f.contentDocument;return f.contentWindow.performance.timeOrigin})()`);
 assert.ok(Number.isFinite(oldFrameOrigin),'Old mobile frame time origin');
 await evalJs(`document.querySelector(${JSON.stringify(frameSelector)}).contentWindow.location.reload();true`);
 const newFrameReady=`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)}),d=f?.contentDocument,w=f?.contentWindow;return !!d&&!!w&&d!==window.__qaOldFrameDocument&&w.performance.timeOrigin!==${JSON.stringify(oldFrameOrigin)}&&d.readyState!=='loading'&&getComputedStyle(f).visibility==='visible'&&!!d.querySelector('section.board .board-object[data-object="subject-anchor"]')})()`;
 await wait(newFrameReady,'Reloaded mobile frame did not rehydrate original board object in new document');
 const reloadEvidence=await evalJs(`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)}),d=f.contentDocument,w=f.contentWindow;return {newDocument:d!==window.__qaOldFrameDocument,oldTimeOrigin:${JSON.stringify(oldFrameOrigin)},newTimeOrigin:w.performance.timeOrigin,readyState:d.readyState,route:w.location.pathname,objects:[...d.querySelectorAll('section.board .board-object[data-object]')].map(e=>e.dataset.object)}})()`);
 console.log('MOBILE_QA_FRAME_RELOAD '+JSON.stringify(reloadEvidence));
 assert.ok(reloadEvidence.newDocument&&reloadEvidence.newTimeOrigin!==oldFrameOrigin,'Actual frame execution context changed');assert.equal(reloadEvidence.route,'/board/'+math);assert.deepEqual(reloadEvidence.objects,['subject-anchor']);
 await verifyUnchanged('After actual frame reload');
 console.log('SUBJECT_MOBILE_EMULATION_CONFIRMED real touch portrait 390x844, same-origin logical landscape 844x390, native mobile menu/assistant/fraction opening and closing, exact receipt and unchanged local document.');
 // The desktop-edited graph must render the same roots after entering the real mobile frame.
 const graphMobileNav=await call('Page.navigate',{url:base+'/board/'+graphTeacher});assert.ok(!graphMobileNav.errorText);
 const graphMobileReady=`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)}),d=f?.contentDocument,w=f?.contentWindow;return !!d&&!!w&&w.location.pathname===${JSON.stringify('/board/'+graphTeacher)}&&getComputedStyle(f).visibility==='visible'&&!!d.querySelector('.board-object[data-object="qa-curve"] path.graph-curve')})()`;
 await wait(graphMobileReady,'Actual mobile graph board hydrated');await rootsAt('.board-object[data-object="qa-curve"]',[-3,3],boardEval);
 assert.deepEqual(await boardEval(`JSON.parse(localStorage.getItem(${JSON.stringify(modalKey(graphTeacher))})).items`),graphStable,'Exact graph state on mobile frame');
 const oldGraphMobileOrigin=await evalJs(`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)});window.__qaOldGraphMobileDocument=f.contentDocument;return f.contentWindow.performance.timeOrigin})()`);
 await evalJs(`document.querySelector(${JSON.stringify(frameSelector)}).contentWindow.location.reload();true`);
 await wait(`(()=>{const f=document.querySelector(${JSON.stringify(frameSelector)}),d=f?.contentDocument,w=f?.contentWindow;return !!d&&!!w&&d!==window.__qaOldGraphMobileDocument&&w.performance.timeOrigin!==${oldGraphMobileOrigin}&&d.readyState!=='loading'&&(${graphMobileReady})})()`,'New mobile graph document rehydrated');
 await rootsAt('.board-object[data-object="qa-curve"]',[-3,3],boardEval);assert.deepEqual(await boardEval(`JSON.parse(localStorage.getItem(${JSON.stringify(modalKey(graphTeacher))})).items`),graphStable,'Exact graph state after genuine mobile reload');
 console.log('NATIVE_GRAPH_MOBILE_RELOAD_CONFIRMED real rotated frame, persisted geometry and rendered graph roots ±3');
 await call('Emulation.clearDeviceMetricsOverride');await call('Emulation.setTouchEmulationEnabled',{enabled:false});

 }
}catch(error){
 console.error('MOBILE_QA_JS_EXCEPTIONS '+JSON.stringify(jsExceptions));throw error;
}finally{socket?.close();chrome?.kill();await server?.close();await rm(profile,{recursive:true,force:true}).catch(()=>{})}
