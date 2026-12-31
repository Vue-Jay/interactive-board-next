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
 socket.addEventListener('message',e=>{const data=JSON.parse(e.data);if(data.method==='Page.fileChooserOpened'){fileChooserEvents++;return;}if(data.method==='Fetch.requestPaused'){const {requestId,request}=data.params;const url=request.url;void call(url.startsWith(base+'/')||/^(?:data|blob):/.test(url)?'Fetch.continueRequest':'Fetch.failRequest',url.startsWith(base+'/')||/^(?:data|blob):/.test(url)?{requestId}:{requestId,errorReason:'BlockedByClient'});return;}const job=pending.get(data.id);if(!job)return;pending.delete(data.id);data.error?job.reject(new Error(data.error.message)):job.resolve(data.result)});
 const evalJs=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result?.value};
 const wait=async(expression,why)=>{for(let i=0;i<250;i++){if(await evalJs(expression))return;await delay(100)}throw Error(why+'; '+await evalJs('document.body?.innerText.slice(0,1200)'))};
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
 const records=[record(teacher,uid,'owner'),record(student,foreign,'editor','student'),record(viewer,foreign,'viewer'),record(responseBoard,uid,'owner')];
 const members=[{boardId:student,userId:uid,role:'editor',addedAt:'2026-01-01T00:00:00Z'},{boardId:viewer,userId:uid,role:'viewer',addedAt:'2026-01-01T00:00:00Z'}];
 await evalJs(`(()=>{const set=(key,v)=>localStorage.setItem(key,JSON.stringify(v));set('lesson-board.local-test.boards.v1',${JSON.stringify(records)});set('lesson-board.local-test.board-members.v1',${JSON.stringify(members)});set(${JSON.stringify(key(teacher))},${JSON.stringify(documentFor(baseItems,'Teacher fixture'))});set(${JSON.stringify(key(student))},${JSON.stringify(documentFor(studentItems,'Student fixture'))});set(${JSON.stringify(key(viewer))},${JSON.stringify(documentFor([item('view','AGENT_VIEWER',100)],'Viewer fixture'))});set(${JSON.stringify(key(responseBoard))},${JSON.stringify(documentFor(responseItems,'Response fixture'))});return true})()`);
 const open=async id=>{await call('Page.navigate',{url:base+'/board/'+id});await wait(`!!document.querySelector('section.board')?.querySelector(${JSON.stringify('[data-object='+JSON.stringify(id===teacher?'baseline':id===student?'own':id===responseBoard?'response-quiz':'view')+']')})`,'Real editor fixture '+id);if(id!==viewer){await wait("!!document.querySelector('.toolbar-ai-button')",'Assistant visible');await click('.toolbar-ai-button');await wait("!!document.querySelector('.board-ai-panel')",'Assistant opened')}};
 const chat=async prompt=>{console.log('BOARD_AGENT_CHAT '+prompt);const before=await evalJs("[...document.querySelectorAll('.board-ai-chat-message p')].slice(-2).map(e=>e.textContent)");await evalJs(`(()=>{const e=document.querySelector('.board-ai-chat-compose input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(prompt)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await click('.board-ai-chat-compose button');await wait(`(()=>{const a=[...document.querySelectorAll('.board-ai-chat-message')],u=a.at(-2),r=a.at(-1),pair=a.slice(-2).map(e=>e.querySelector('p')?.textContent);return u?.classList.contains('user')&&u.querySelector('p')?.textContent===${JSON.stringify(prompt)}&&r?.classList.contains('assistant')&&JSON.stringify(pair)!==${JSON.stringify(JSON.stringify(before))}&&!document.querySelector('.board-ai-chat-pending')})()`,'No fresh assistant reply: '+prompt);const reply=await evalJs("[...document.querySelectorAll('.board-ai-chat-message.assistant p')].at(-1).textContent");console.log("BOARD_AGENT_REPLY "+JSON.stringify(reply));return reply;};
 const items=async id=>evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(key(id))})).items`);
 const domIds=()=>evalJs("[...document.querySelectorAll('.board-object[data-object]')].map(e=>e.dataset.object)");
 const selected=()=>evalJs("[...document.querySelectorAll('.board-object.selected[data-object]')].map(e=>e.dataset.object)");
 const saved=async(id,predicate,why)=>wait(`(()=>{const d=JSON.parse(localStorage.getItem(${JSON.stringify(key(id))}));return (${predicate})(d.items)})()`,why);
 const state=async()=>await items(teacher);const shape=async id=>evalJs(`(()=>{const e=document.querySelector(${JSON.stringify('.board-object[data-object='+JSON.stringify(id)+']')});if(!e)return null;return [parseFloat(e.style.left),parseFloat(e.style.top),parseFloat(e.style.width),parseFloat(e.style.height),e.style.transform]})()`);
 await open(teacher);assert.deepEqual((await domIds()).sort(),['baseline','other']);
 await chat('Выдели «AGENT_BASE»');assert.deepEqual(await selected(),['baseline']);
 await chat('Выдели все объекты');assert.deepEqual((await selected()).sort(),['baseline','other']);await chat('Сними выделение');assert.deepEqual(await selected(),[]);
 for(const [phrase,tool] of [['Выбери карандаш','pen'],['Выбери маркер','marker'],['Выбери ластик','eraser'],['Выбери руку','hand'],['Выбери лассо','lasso'],['Выбери выделение','select']]){await chat(phrase);assert.equal(await evalJs(`document.querySelector('section.board').classList.contains('board-tool-${tool}')`),true,phrase)}
 await chat('Покажи всю доску');const zoom=()=>evalJs("new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.world')).transform).a");const z=await zoom();await chat('Приблизь доску');assert.ok(await zoom()>z,'Camera actually zoomed');
 await chat('Выдели «AGENT_BASE»');const before=await state(),beforeShape=await shape('baseline');
 const multi='Выполни по шагам: перемести выделенное вправо; затем увеличь выделенное на 25%; затем поверни выделенное на 30 градусов';
 assert.match(await chat(multi),/План подготовлен/);assert.deepEqual(await shape('baseline'),beforeShape);assert.deepEqual(await state(),before);
 await chat('Отмени план');assert.deepEqual(await state(),before);
 assert.match(await chat(multi),/План подготовлен/);assert.match(await chat('Выполни план'),/План выполнен/);
 await saved(teacher,`xs=>{const a=xs.find(x=>x.id==='baseline');return a?.width===250&&a?.height===125&&a?.x===235&&a?.y===87.5&&a?.rotation===30}`,'Atomic staged transform persisted');
 assert.equal((await shape('baseline'))[2],250);assert.equal((await shape('baseline'))[0],235);
 const transformed=await state();await chat('Отмени последнее действие');await saved(teacher,`xs=>JSON.stringify(xs)===${JSON.stringify(JSON.stringify(before))}`,'Undo one whole plan');await chat('Повтори действие');await saved(teacher,`xs=>JSON.stringify(xs)===${JSON.stringify(JSON.stringify(transformed))}`,'Redo whole plan');
 const create='Выполни по шагам: создай текст: «AGENT_BROWSER_NEW»; затем перемести выделенное вправо';
 assert.match(await chat(create),/План подготовлен/);assert.deepEqual(await state(),transformed);await chat('Выполни план');await saved(teacher,"xs=>xs.filter(x=>x.text==='AGENT_BROWSER_NEW').length===1",'Creation persisted');const original=(await state()).find(x=>x.text==='AGENT_BROWSER_NEW').id;assert.deepEqual(await selected(),[original]);
 await chat('Дублируй выделенное');await saved(teacher,"xs=>xs.filter(x=>x.text==='AGENT_BROWSER_NEW').length===2",'Duplicate persisted');const copy=(await selected())[0];assert.notEqual(copy,original);assert.equal((await domIds()).includes(copy),true);
 assert.match(await chat('Удали выделенное'),/План подготовлен/);assert.equal((await domIds()).includes(copy),true);await chat('Отмени план');assert.equal((await domIds()).includes(copy),true);assert.match(await chat('Удали выделенное'),/План подготовлен/);await chat('Выполни план');await saved(teacher,`xs=>!xs.some(x=>x.id===${JSON.stringify(copy)})&&xs.some(x=>x.id===${JSON.stringify(original)})`,'Delete exact copy only');
 const inkPlan='Выполни по шагам: нарисуй линию карандашом: «диагональную»; затем перемести выделенное вправо';
 assert.match(await chat(inkPlan),/План подготовлен/);assert.match(await chat('Выполни план'),/План выполнен/);
 await saved(teacher,"xs=>xs.some(x=>x.kind==='pen'&&x.points?.length===2&&x.points[0].x!==x.points[1].x&&x.points[0].y!==x.points[1].y)",'Diagonal ink persisted');
 const inkId=(await state()).find(x=>x.kind==='pen').id;assert.deepEqual(await selected(),[inkId]);assert.match(await chat('Удали выделенное'),/План подготовлен/);await chat('Выполни план');await saved(teacher,`xs=>!xs.some(x=>x.id===${JSON.stringify(inkId)})`,'Exact stroke deleted');
 const stable=await state();await chat('Выполни по шагам: создай текст: «AGENT_ABORT»; затем включи неизвестный инструмент');assert.deepEqual(await state(),stable);assert.equal(await evalJs("document.querySelector('section.board').innerText.includes('AGENT_ABORT')"),false);
 await chat('Выдели «AGENT_BROWSER_NEW»');assert.match(await chat(multi),/План подготовлен/);await click('.board-ai-panel>header button[aria-label="Закрыть"]');await click('.toolbar-ai-button');assert.match(await chat('Выполни план'),/Нет подготовленного плана/);assert.deepEqual(await state(),stable);
 await click('.board-ai-panel>header button[aria-label="Закрыть"]');await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Exit board before reload');await open(teacher);assert.deepEqual(await state(),stable);assert.equal((await domIds()).includes(original),true,'Reload shows committed object');
 // Advanced precise editor actions: local state, displayed DOM and persistence.
 await chat('Выдели «AGENT_BROWSER_NEW»');const advancedBefore=await state();
 const advanced='Выполни по шагам: перемести выделенное в точку (120; 80); затем установи ширину выделенного 300 и высоту 160; затем покрась выделенное в #008000; затем установи размер шрифта выделенного 32; затем сделай выделенный текст жирным';
 assert.match(await chat(advanced),/План подготовлен/);assert.deepEqual(await state(),advancedBefore);assert.match(await chat('Выполни план'),/План выполнен/);
 await saved(teacher,`xs=>{const a=xs.find(x=>x.id===${JSON.stringify(original)});return a?.x===120&&a?.y===80&&a?.width===300&&a?.height===160&&a?.color==='#008000'&&a?.fontSize===32&&a?.fontWeight==='bold'}`,'Exact position/size/style persisted');
 assert.deepEqual((await shape(original)).slice(0,4),[120,80,300,160]);
 const selector='.board-object[data-object='+JSON.stringify(original)+'] .text-display';const textStyle=await evalJs('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');const s=getComputedStyle(e);return [s.color,s.fontSize,s.fontWeight]})()');assert.deepEqual(textStyle,['rgb(0, 128, 0)','32px','700']);
 const styleApplied=await state();await chat('Отмени последнее действие');await saved(teacher,`xs=>JSON.stringify(xs)===${JSON.stringify(JSON.stringify(advancedBefore))}`,'Undo exact style/position/size plan');await chat('Повтори действие');await saved(teacher,`xs=>JSON.stringify(xs)===${JSON.stringify(JSON.stringify(styleApplied))}`,'Redo precise edit');
 const matrix=()=>evalJs("(()=>{const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.world')).transform);return [m.a,m.e,m.f]})()");
 assert.match(await chat('Установи масштаб доски 150%'),/План выполнен/);assert.equal((await matrix())[0],1.5);const beforePan=await matrix();assert.match(await chat('Сдвинь камеру вправо на 100'),/План выполнен/);assert.ok(Math.abs((await matrix())[1]-beforePan[1]+100)<.1);
 assert.match(await chat('Нарисуй прямоугольник с левым верхним углом (10; 20) шириной 200 и высотой 100'),/План выполнен/);
 await saved(teacher,"xs=>xs.some(x=>x.kind==='shape'&&x.shapeType==='rectangle'&&x.x===10&&x.y===20&&x.width===200&&x.height===100)",'Precise rectangle persisted');const rectId=(await state()).find(x=>x.kind==='shape'&&x.x===10&&x.y===20).id;assert.deepEqual((await shape(rectId)).slice(0,4),[10,20,200,100]);
 const toolOnlyState=await state();assert.deepEqual(await selected(),[rectId],'Rectangle is selected before switching tool');
 for(const [phrase,tool] of [['Выбери инструмент стикер','sticky'],['Выбери инструмент текст','text'],['Выбери инструмент фигуру','shape'],['Выбери инструмент связь','connector'],['Выбери инструмент фрейм','frame'],['Выбери инструмент таблицу','table'],['Выбери инструмент формулу','formula'],['Выбери инструмент график','graph'],['Выбери инструмент чек-лист','checklist'],['Выбери инструмент мини-тест','quiz'],['Выбери инструмент карточка вопрос-ответ','flashcard'],['Выбери инструмент шторку','cover'],['Выбери инструмент фото / PDF','media'],['Выбери инструмент видео','linkmedia']]){assert.match(await chat(phrase),/План выполнен/,phrase);assert.equal(await evalJs(`document.querySelector('section.board').classList.contains('board-tool-${tool}')`),true,phrase);assert.deepEqual(await selected(),[],phrase+' must clear selection')}
 assert.deepEqual(await state(),toolOnlyState);assert.equal(fileChooserEvents,0,'Tool selection must not invoke a file chooser');assert.equal(await evalJs("!!document.querySelector('[aria-modal=true]:not(.board-ai-panel),.link-media-dialog')"),false,'Tool selection must not open modal editor');
 await chat('Выбери карандаш');assert.match(await chat('Установи цвет карандаша красный'),/План выполнен/);assert.match(await chat('Установи толщину карандаша 5'),/План выполнен/);
 await wait(`(()=>{const raw=localStorage.getItem('lectris.ink-preferences.v1.'+${JSON.stringify(encodeURIComponent(uid))});if(!raw)return false;const p=JSON.parse(raw);return p.pen.color==='#ff0000'&&p.pen.size===5})()`,'Real per-account pen preferences persisted');assert.deepEqual(await state(),toolOnlyState);
 assert.match(await chat('Нарисуй линию карандашом от (20; 30) до (120; 80)'),/План выполнен/);
 await saved(teacher,"xs=>xs.some(x=>x.kind==='pen'&&x.color==='#ff0000'&&x.weight===5&&x.points?.length===2&&Math.abs(x.x+x.points[0].x-20)<.02&&Math.abs(x.y+x.points[0].y-30)<.02&&Math.abs(x.x+x.points[1].x-120)<.02&&Math.abs(x.y+x.points[1].y-80)<.02)",'Precise stroke uses real preferences and world endpoints');
 const advancedStable=await state();await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Exit advanced board');await open(teacher);assert.deepEqual(await state(),advancedStable,'Precise style, geometry and ink survive reload');
 await open(student);await chat('Выдели «AGENT_TEACHER_TASK»');assert.deepEqual(await selected(),['protected']);const studentBefore=await items(student);const refused=await chat('Удали выделенное');assert.doesNotMatch(refused,/План подготовлен|План выполнен/);assert.deepEqual(await items(student),studentBefore);const hidden=await chat('Выдели «AGENT_PRIVATE_STUDENT»');assert.doesNotMatch(hidden,/План выполнен/);assert.equal((await selected()).includes('private'),false);
 await chat('Выдели «AGENT_STUDENT_OWN»');await chat('Перемести выделенное вправо');await saved(student,"xs=>xs.find(x=>x.id==='own')?.x===610",'Allowed student own-object move');assert.equal((await items(student)).find(x=>x.id==='protected').checklistItems[0],'2x=4');
 const studentStyleBefore=await items(student);const denyTool=await chat('Выбери инструмент таблица');assert.doesNotMatch(denyTool,/План выполнен/);assert.deepEqual(await items(student),studentStyleBefore);
 await chat('Выдели «AGENT_TEACHER_TASK»');assert.doesNotMatch(await chat('Покрась выделенное в #008000'),/План выполнен|План подготовлен/);assert.deepEqual(await items(student),studentStyleBefore);
 await chat('Выдели «AGENT_STUDENT_OWN»');assert.match(await chat('Покрась выделенное в #008000'),/План выполнен/);await saved(student,"xs=>xs.find(x=>x.id==='own')?.color==='#008000'",'Own student text style');
 // Native student response permissions without access to answer keys.
 await chat('Выдели «AGENT_TEACHER_TASK»');assert.match(await chat('Отметь пункт 1'),/Изменение проверено локально/);await saved(student,"xs=>xs.find(x=>x.id==='protected')?.checklistDone[0]===true",'Student checklist mark');
 await chat('Выдели «STUDENT_RESPONSE_QUIZ»');assert.match(await chat('Выбери вариант 2'),/Изменение проверено локально/);await saved(student,"xs=>xs.find(x=>x.id==='student-response-quiz')?.quizSelected===1",'Student explicit quiz choice');
 const studentAnswer=await items(student);assert.doesNotMatch(await chat('Покажи ответ мини-теста'),/План подготовлен|Изменение проверено локально|STUDENT_KEY_CANARY/);assert.deepEqual(await items(student),studentAnswer);
 await chat('Выдели «STUDENT_RESPONSE_COVER»');assert.doesNotMatch(await chat('Открой шторку'),/План подготовлен|Изменение проверено локально/);assert.deepEqual(await items(student),studentAnswer);
 // Isolated teacher object-response board: actual visual answer state and exact persisted fields.
 await open(responseBoard);
 const responseState=()=>items(responseBoard);
 await chat('Выдели «RESPONSE_QUIZ»');const quizPick=await chat('Выбери вариант 2');assert.match(quizPick,/Выбран вариант B/);assert.doesNotMatch(quizPick,/PRIVATE_QUIZ_CANARY|beta/);
 await saved(responseBoard,"xs=>xs.find(x=>x.id==='response-quiz')?.quizSelected===1&&!xs.find(x=>x.id==='response-quiz')?.quizRevealed",'Explicit quiz choice persisted');assert.equal(await evalJs("document.querySelector('[data-object=response-quiz] .quiz-option.selected')?.textContent.includes('beta')"),true);
 const quizBefore=await responseState();assert.match(await chat('Покажи ответ мини-теста'),/План подготовлен/);assert.deepEqual(await responseState(),quizBefore);await chat('Отмени план');assert.deepEqual(await responseState(),quizBefore);
 assert.match(await chat('Покажи ответ мини-теста'),/План подготовлен/);const reveal=await chat('Выполни план');assert.match(reveal,/Ответ показан на доске/);assert.doesNotMatch(reveal,/PRIVATE_QUIZ_CANARY|beta/);await saved(responseBoard,"xs=>xs.find(x=>x.id==='response-quiz')?.quizRevealed===true",'Explicit teacher quiz reveal');
 assert.match(await chat('Сбрось ответ мини-теста'),/План подготовлен/);await chat('Выполни план');await saved(responseBoard,"xs=>{const q=xs.find(x=>x.id==='response-quiz');return q.quizSelected===undefined&&q.quizRevealed===false&&q.quizCorrect===1&&q.quizExplanation==='PRIVATE_QUIZ_CANARY'}",'Reset answer without altering definition');
 await chat('Выдели «RESPONSE_CHECK»');assert.match(await chat('Отметь пункт 2'),/Пункт отмечен/);await saved(responseBoard,"xs=>JSON.stringify(xs.find(x=>x.id==='response-check').checklistDone)==='[false,true,false]'",'Mark exact duplicate-text row by identity');assert.equal(await evalJs("[...document.querySelectorAll('[data-object=response-check] .checklist-row')].map(e=>e.classList.contains('done')).join(',')"),'false,true,false');
 await chat('Сними отметку пункта 2');await saved(responseBoard,"xs=>JSON.stringify(xs.find(x=>x.id==='response-check').checklistDone)==='[false,false,false]'",'Unmark same row');
 await chat('Выдели «RESPONSE_CARD»');const flip=await chat('Покажи обратную сторону карточки');assert.match(flip,/Карточка перевёрнута/);assert.doesNotMatch(flip,/PRIVATE_CARD_CANARY/);await saved(responseBoard,"xs=>xs.find(x=>x.id==='response-card')?.flashcardFlipped===true",'Flashcard face');assert.equal(await evalJs("!!document.querySelector('[data-object=response-card] .flashcard-view.flipped')"),true);
 await chat('Отметь карточку как изученную');await saved(responseBoard,"xs=>{const c=xs.find(x=>x.id==='response-card');return c.flashcardMastery==='known'&&!c.flashcardFlipped&&c.flashcardBack==='PRIVATE_CARD_CANARY'}",'Flashcard mastery and front');
 await chat('Выдели «RESPONSE_COVER»');const beforeCover=await responseState();assert.match(await chat('Открой шторку'),/План подготовлен/);assert.deepEqual(await responseState(),beforeCover);await chat('Выполни план');await saved(responseBoard,"xs=>xs.find(x=>x.id==='response-cover')?.coverOpen===true",'Cover opened with confirmation');assert.equal(await evalJs("!!document.querySelector('[data-object=response-cover] .cover-view.open')"),true);
 await chat('Закрой шторку');await saved(responseBoard,"xs=>xs.find(x=>x.id==='response-cover')?.coverOpen===false",'Cover closed');assert.match(await chat('Установи непрозрачность шторки 25%'),/План подготовлен/);await chat('Выполни план');await saved(responseBoard,"xs=>xs.find(x=>x.id==='response-cover')?.coverOpacity===.25",'Cover exact opacity');
 await chat('Выдели «RESPONSE_PLANE»');assert.match(await chat('Добавь точку (2; 3) на выделенной координатной плоскости'),/Точка \(2; 3\)/);await saved(responseBoard,"xs=>{const p=xs.find(x=>x.id==='response-plane').graphPoints;return p.length===2&&p[1].x===2&&p[1].y===3}",'Exact mathematical coordinate');
 assert.match(await chat('Перемести точку P в (4; 5)'),/Точка \(4; 5\)/);await saved(responseBoard,"xs=>{const p=xs.find(x=>x.id==='response-plane').graphPoints;return p[0].id==='p1'&&p[0].x===4&&p[0].y===5&&p[0].label==='P'}",'Exact existing point identity');
 const responseStable=await responseState();await chat('Выполни по шагам: выбери вариант 2; затем удали выделенное');assert.deepEqual(await responseState(),responseStable);assert.equal(await evalJs("[...document.querySelectorAll('.board-ai-chat-message.assistant p')].some(e=>/PRIVATE_QUIZ_CANARY|PRIVATE_CARD_CANARY|STUDENT_KEY_CANARY/.test(e.textContent))"),false,'No answer key is copied into assistant chat');
 await call('Page.navigate',{url:base+'/app'});await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Exit response board');await open(responseBoard);assert.deepEqual(await responseState(),responseStable,'Object response definitions and changes survive reload');
 await open(viewer);assert.equal(await evalJs("!!document.querySelector('.toolbar-ai-button')"),false,'Viewer cannot access modifying assistant');assert.deepEqual(await domIds(),['view']);
 console.log('Real local board agent UI regression: staged commit/cancel, exact selected target, all 20 tools, exact camera, position/size/style, geometry/ink, create/duplicate/delete, atomic undo/redo, persistence/reload, student/viewer and selected educational responses passed. Guest remains pure role-policy coverage.');
 // Subject-editor acceptance: actual native UI, never a simulated receipt.
 // All boards below are isolated synthetic fixtures in the same local-only app.
 const subjectAnchor=(subject)=>item('subject-anchor','AGENT_SUBJECT_'+subject,100);
 const subjectEntry=(id,title,prompt)=>({id,kind:'task',subject:'mathematics',title,prompt,format:'task',answer:'',solution:'',revealed:false});
 const lockedFraction={...item('subject-locked-fraction','AGENT_LOCKED_FRACTION',900,{locked:true}),kind:'fraction',width:320,height:240,fractionMode:'bar',fractionNumerator:1,fractionDenominator:3};
 const mathWorksheet={...item('subject-worksheet','AGENT_MATH_WORKSHEET',500),kind:'graph',width:820,height:1000,graphFigureId:'subject-board-mathematics',graphPurpose:'geometry',graphAxisMode:'none',graphGrid:false,graphSnap:false,graphPoints:[],graphSegments:[],subjectBoardEntries:[subjectEntry('entry-one','AGENT_FIRST','2+2'),subjectEntry('entry-two','AGENT_SECOND','3+3')]};
 const protectedFraction={...item('subject-student-fraction','AGENT_TEACHER_FRACTION',400,{createdBy:foreign}),kind:'fraction',width:320,height:240,fractionMode:'bar',fractionNumerator:1,fractionDenominator:3};
 const viewerRuler={...item('subject-viewer-ruler','',400,{createdBy:foreign}),kind:'instrument',width:410,height:88,instrumentType:'ruler',instrumentScale:1,rotation:0};
 const subjectCases=[
   {key:'math',subject:'Математика',role:'owner',extra:[mathWorksheet,lockedFraction]},
   {key:'geo',subject:'География',role:'owner',extra:[]},
   {key:'history',subject:'История',role:'owner',extra:[]},
   {key:'physics',subject:'Физика',role:'owner',extra:[]},
   {key:'chem',subject:'Химия',role:'owner',extra:[]},
   {key:'language',subject:'Иностранный язык',role:'owner',extra:[]},
   {key:'russian',subject:'Русский язык',role:'owner',extra:[]},
   {key:'biology',subject:'Биология',role:'owner',extra:[]},
   {key:'informatics',subject:'Информатика',role:'owner',extra:[]},
   {key:'subjectStudent',subject:'Математика',role:'editor',participantRole:'student',extra:[protectedFraction]},
   {key:'subjectViewer',subject:'Математика',role:'viewer',extra:[viewerRuler]},
 ].map((entry,index)=>({...entry,id:'00000000-0000-4000-8000-00000000d'+String(101+index),items:[subjectAnchor(entry.subject),...entry.extra]}));
 const bySubject=Object.fromEntries(subjectCases.map(e=>[e.key,e]));
 await call('Page.navigate',{url:base+'/app'});
 await wait("!!document.querySelector('.lektrus-calendar-grid')&&!document.querySelector('section.board')",'Return to local synthetic home before subject fixtures');
 const nextRecords=subjectCases.map(e=>record(e.id,e.role==='owner'?uid:foreign,e.role,e.participantRole));
 const nextMembers=subjectCases.filter(e=>e.role!=='owner').map(e=>({boardId:e.id,userId:uid,role:e.role,addedAt:'2026-01-01T00:00:00Z'}));
 const newDocs=Object.fromEntries(subjectCases.map(e=>[key(e.id),{...documentFor(e.items,'Subject fixture '+e.key),subject:e.subject}]));
 await evalJs('(()=>{const rec='+JSON.stringify(nextRecords)+',mem='+JSON.stringify(nextMembers)+',docs='+JSON.stringify(newDocs)+';const append=(k,v)=>localStorage.setItem(k,JSON.stringify([...JSON.parse(localStorage.getItem(k)||"[]"),...v]));append("lesson-board.local-test.boards.v1",rec);append("lesson-board.local-test.board-members.v1",mem);for(const [k,v] of Object.entries(docs))localStorage.setItem(k,JSON.stringify(v));return true})()');
 const subjectOf=id=>evalJs('JSON.parse(localStorage.getItem('+JSON.stringify(key(id))+')).subject');
 const assistantOpen=async()=>{
   if(!await evalJs("!!document.querySelector('.board-ai-panel')")){
     const desktop=await evalJs("(()=>{const e=document.querySelector('.toolbar-ai-button');return !!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0})()");
     if(desktop)await click('.toolbar-ai-button');
     else{await wait("!!document.querySelector('button[aria-label=\"Все инструменты\"]')",'Mobile all-tools button available');await click('button[aria-label="Все инструменты"]');await wait("!!document.querySelector('.mobile-tools-sheet button[aria-label=\"AI-помощник\"]')",'Mobile assistant entry available');await click('.mobile-tools-sheet button[aria-label="AI-помощник"]');}
   }
   await wait("!!document.querySelector('.board-ai-chat-compose input')",'Subject assistant input ready');
 };
 const openSubject=async entry=>{
   await call('Page.navigate',{url:base+'/board/'+entry.id});
   await wait("!!document.querySelector('section.board [data-object=\"subject-anchor\"]')",'Open subject fixture '+entry.key);
   await wait('(()=>{const e=document.querySelector(\'input[aria-label="Выбрать предмет доски"]\')||document.querySelector(".lektrus-board-subject-static");return !!e&&(e.value===undefined?e.textContent.trim():e.value)==='+JSON.stringify(entry.subject)+'})()','Board subject metadata '+entry.subject);
   assert.equal(await subjectOf(entry.id),entry.subject,'Wrong seeded subject '+entry.key);
   if(entry.role!=='viewer')await assistantOpen();
 };
 const submitSubject=async prompt=>{
   await assistantOpen();
   await evalJs('(()=>{const e=document.querySelector(".board-ai-chat-compose input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(prompt)+');e.dispatchEvent(new Event("input",{bubbles:true}));})()');
   await click('.board-ai-chat-compose button');
 };
 const subjectVisible=selector=>'(()=>{const e=document.querySelector('+JSON.stringify(selector)+');return !!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0})()';
 const assertUnchanged=async(entry,before,label)=>{
   await saved(entry.id,'xs=>JSON.stringify(xs)==='+JSON.stringify(JSON.stringify(before)),label+' changed saved items');
   assert.equal(await subjectOf(entry.id),entry.subject,label+' changed board subject');
 };
 const allNativeSelectors='.lektrus-graph-dialog,.lektrus-fraction-dialog,.formula-editor-modal,.lektrus-school-editor,.lektrus-mechanics-editor,.lektrus-optics-editor,.lektrus-circuit-editor,.lektrus-periodic-dialog,.lektrus-subject-task-editor,.lektrus-science-editor,.lektrus-motion-editor,.lektrus-chem-equation-editor,.lektrus-organic-panel,.lek-anatomy-dialog';
 const openNative=async (prompt,selector,heading,probe)=>{
   console.log('SUBJECT_UI_CHECK '+prompt);
   await submitSubject(prompt);
   await wait(subjectVisible(selector),prompt+' did not open the correct native editor '+selector);
   await wait("!document.querySelector('.board-ai-panel')",prompt+' must hide the assistant while native editor is open');
   const actual=await evalJs('document.querySelector('+JSON.stringify(selector)+').innerText');
   assert.ok(actual.includes(heading),prompt+' wrong native editor title: '+actual.slice(0,200));
   if(probe)await wait(probe,prompt+' native controls not ready');
 };
 const reopenSubjectAssistant=async prompt=>{
   await assistantOpen();
   const pair=await evalJs("[...document.querySelectorAll('.board-ai-chat-message')].slice(-2).map(e=>({role:e.classList.contains('user')?'user':'assistant',text:e.querySelector('p')?.textContent}))");
   assert.equal(pair[0]?.role,'user',prompt+' missing request receipt');
   assert.equal(pair[0]?.text,prompt,prompt+' receipt attached to wrong request');
   assert.equal(pair[1]?.role,'assistant',prompt+' missing actual opening receipt');
   const receipt=pair[1]?.text??'';
   assert.match(receipt,/^Открыт (?:штатный )?редактор(?:[. ,]|$)/i,prompt+' opening not acknowledged');
   // Chemistry's known truthful notice describes the empty equation, not an opening failure.
   const openingReceipt=prompt===subjectCommand('Уравнения реакций')?receipt.replace('Уравнение ещё не составлено и не подтверждено сервером.',''):receipt;
   assert.doesNotMatch(openingReceipt,/не удалось|не откры|не подтверж|не выполн/i,prompt+' falsely acknowledged opening');
 };
 const closeNative=async (prompt,selector,closeSelector)=>{
   assert.equal(await evalJs('(()=>{const modal=document.querySelector('+JSON.stringify(selector)+');const b=modal?.querySelector('+JSON.stringify(closeSelector)+');if(!b)return false;b.click();return true})()'),true,prompt+' native close control missing');
   await wait('!document.querySelector('+JSON.stringify(selector)+')',prompt+' native editor did not close');
   await reopenSubjectAssistant(prompt);
 };
 const nativeRoundTrip=async (entry,prompt,selector,heading,closeSelector,probe)=>{
   const before=await items(entry.id);
   await openNative(prompt,selector,heading,probe);
   await closeNative(prompt,selector,closeSelector);
   await assertUnchanged(entry,before,prompt);
 };
 const refuseSubject=async(entry,prompt)=>{
   console.log('SUBJECT_NEGATIVE '+prompt);
   const before=await items(entry.id),reply=await chat(prompt);
   assert.ok(reply,prompt+' no clarification');
   assert.doesNotMatch(reply,/^План выполнен|^Предметный инструмент открыт|^Редактор открыт|^Открыт редактор|^Открыт штатный редактор/i,prompt+' falsely claimed success');
   assert.equal(await evalJs('!!document.querySelector('+JSON.stringify(allNativeSelectors)+')'),false,prompt+' opened native editor without authorization');
   await assertUnchanged(entry,before,prompt);
 };
 const subjectCommand=name=>'Открой предметный инструмент '+name;
 const closeEditor='button[aria-label="Закрыть редактор"],button[aria-label="Закрыть редактор без сохранения"],button[aria-label="Закрыть"],button[aria-label="Отменить создание"],button[aria-label="Закрыть без сохранения"],button[aria-label="Закрыть редактор без создания объекта"]';
 const math=bySubject.math;await openSubject(math);
 await nativeRoundTrip(math,subjectCommand('Координатная плоскость'),'.lektrus-graph-dialog','Координатная плоскость',closeEditor);
 await nativeRoundTrip(math,subjectCommand('Построение фигур'),'.lektrus-graph-dialog','Построение фигур',closeEditor,"!!document.querySelector('.lektrus-geometry-tool-rail')");
 await nativeRoundTrip(math,subjectCommand('Математическая формула'),'.formula-editor-modal','Редактор формулы',closeEditor,"!!document.querySelector('#formula-source')");
 const fractionPrompt=subjectCommand('Дроби'),fractionBefore=await items(math.id);
 await openNative(fractionPrompt,'.lektrus-fraction-dialog','Наглядные дроби',"!!document.querySelector('.lektrus-fraction-numbers input')");
 // Save via the actual fraction editor rather than injecting the item model.
 await evalJs("(()=>{const e=document.querySelector('.lektrus-fraction-fields input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'AGENT_FRACTION_SAVED');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()");
 assert.equal(await evalJs("(()=>{const b=[...document.querySelectorAll('.lektrus-fraction-shortcuts button')].find(x=>x.textContent.trim()==='6 частей');if(!b)return false;b.click();return true})()"),true,'Fraction denominator native control');
 await click('.lektrus-fraction-dialog footer .primary');
 await wait("!document.querySelector('.lektrus-fraction-dialog')",'Fraction native save closed editor');
 await saved(math.id,"xs=>xs.some(x=>x.kind==='fraction'&&x.text==='AGENT_FRACTION_SAVED'&&x.fractionDenominator===6)",'Fraction saved through native editor');
 const fractionSaved=(await items(math.id)).find(x=>x.kind==='fraction'&&x.text==='AGENT_FRACTION_SAVED');assert.ok(fractionSaved);
 assert.equal((await items(math.id)).length,fractionBefore.length+1,'Fraction native save should add exactly one item');
 await reopenSubjectAssistant(fractionPrompt);
 await chat('Выдели «AGENT_FRACTION_SAVED»');assert.deepEqual(await selected(),[fractionSaved.id],'Exact existing fraction selection');
 const reopenFraction='Открой редактор выделенного',beforeReopen=await items(math.id);
 await openNative(reopenFraction,'.lektrus-fraction-dialog','Наглядные дроби',"document.querySelector('.lektrus-fraction-fields input')?.value==='AGENT_FRACTION_SAVED'");
 assert.equal(await evalJs("document.querySelector('.lektrus-fraction-numbers label:nth-child(2) input')?.value"),'6','Existing fraction editor preserves denominator');
 await closeNative(reopenFraction,'.lektrus-fraction-dialog',closeEditor);await assertUnchanged(math,beforeReopen,reopenFraction);
 await chat('Выдели «AGENT_MATH_WORKSHEET»');assert.deepEqual(await selected(),['subject-worksheet'],'Exact worksheet selection');
 const secondTask='Открой задание 2 в выделенной предметной доске',beforeTask=await items(math.id);
 await openNative(secondTask,'.lektrus-subject-task-editor','Создание задания',"document.querySelector('.lektrus-subject-task-title input')?.value==='AGENT_SECOND'");
 await closeNative(secondTask,'.lektrus-subject-task-editor',closeEditor);await assertUnchanged(math,beforeTask,secondTask);
 await refuseSubject(math,'Открой задание 99 в выделенной предметной доске');
 await refuseSubject(math,'Открой уравнение 2 в выделенной предметной доске');
 await refuseSubject(math,subjectCommand('Исторические карты'));
 await refuseSubject(math,subjectCommand('Неизвестный редактор'));
 await refuseSubject(math,'Открой карту');
 await refuseSubject(math,'Открой предметный инструмент Математическая формула, затем удали выделенное');
 await chat('Выдели «AGENT_LOCKED_FRACTION»');assert.deepEqual(await selected(),['subject-locked-fraction'],'Teacher selection of locked object');
 await refuseSubject(math,'Открой редактор выделенного');
 await chat('Сними выделение');assert.deepEqual(await selected(),[],'No implicit editor target');
 await refuseSubject(math,'Открой редактор выделенного');
 const geo=bySubject.geo;await openSubject(geo);
 await nativeRoundTrip(geo,subjectCommand('Сопоставление'),'.lektrus-school-editor--geo-training','Сопоставление',closeEditor);
 await nativeRoundTrip(geo,subjectCommand('Карточки вопросов'),'.lektrus-school-editor--geo-training','Карточки вопросов',closeEditor);
 await nativeRoundTrip(geo,subjectCommand('Контурная карта'),'.lektrus-school-editor--contour-task','Создать задание по контурной карте',closeEditor);
 await nativeRoundTrip(geo,subjectCommand('Географические карты'),'.lektrus-school-editor--atlas','Географические карты',closeEditor);
 const history=bySubject.history;await openSubject(history);
 await nativeRoundTrip(history,subjectCommand('Исторические карты'),'.lektrus-school-editor--atlas','Исторические карты',closeEditor,"!!document.querySelector('[aria-label=\"Исторический период\"],[aria-label=\"Год исторической карты\"]')");
 const physics=bySubject.physics;await openSubject(physics);
 await nativeRoundTrip(physics,subjectCommand('Механика'),'.lektrus-mechanics-editor','Конструктор механики',closeEditor,"!!document.querySelector('.lektrus-mechanics-tools')");
 await nativeRoundTrip(physics,subjectCommand('Оптика'),'.lektrus-optics-editor','Оптическая лаборатория',closeEditor);
 await nativeRoundTrip(physics,subjectCommand('Графики движения'),'.lektrus-motion-editor','ГРАФИКИ ДВИЖЕНИЯ',closeEditor,"!!document.querySelector('.lektrus-motion-settings')");
 await nativeRoundTrip(physics,subjectCommand('Электрические цепи'),'.lektrus-circuit-editor','Конструктор электрических цепей',closeEditor);
 const chem=bySubject.chem;await openSubject(chem);
 await nativeRoundTrip(chem,subjectCommand('Периодическая система'),'.lektrus-periodic-dialog','Периодическая таблица',closeEditor);
 await nativeRoundTrip(chem,subjectCommand('Органический редактор'),'.lektrus-organic-panel','Органический редактор',closeEditor);
 await nativeRoundTrip(chem,subjectCommand('Уравнения реакций'),'.lektrus-chem-equation-editor','Химические уравнения',closeEditor);
 await nativeRoundTrip(chem,subjectCommand('Химические задания'),'.lektrus-subject-task-editor','Создание задания',closeEditor);
 const labPrompt=subjectCommand('Моделирование опытов'),labBefore=await items(chem.id);
 console.log('SUBJECT_UI_CHECK '+labPrompt);assert.match(await chat(labPrompt),/Химический стол добавлен на доску локально/i,labPrompt+' actual creation receipt');
 await wait(subjectVisible('.lektrus-lab-bench'),'Native chemical tabletop rendered');
 await saved(chem.id,"xs=>xs.some(x=>x.kind==='graph'&&x.graphFigureId==='chem-experiment-free'&&x.scienceLabBench)",'Native chemical table persisted');
 assert.equal((await items(chem.id)).length,labBefore.length+1,'Chemical table creates exactly one item');
 assert.equal(await subjectOf(chem.id),chem.subject,'Chemical table must not switch subject');
 const language=bySubject.language;await openSubject(language);
 await nativeRoundTrip(language,subjectCommand('Карточки слов'),'.lektrus-school-editor','Карточки иностранных слов',closeEditor);
 await nativeRoundTrip(language,subjectCommand('Составление предложений'),'.lektrus-school-editor','Составление предложений',closeEditor);
 const russian=bySubject.russian;await openSubject(russian);
 await nativeRoundTrip(russian,subjectCommand('Задания на доске'),'.lektrus-subject-task-editor','Создание задания',closeEditor);
 const biology=bySubject.biology;await openSubject(biology);
 await refuseSubject(biology,subjectCommand('Анатомия человека'));
 await refuseSubject(biology,subjectCommand('Биологический микроскоп'));
 const informatics=bySubject.informatics;await openSubject(informatics);
 await refuseSubject(informatics,subjectCommand('Программирование'));
 // Shared instruments are real board objects, separately from modal subject editors.
 // The portaled center pivot intentionally has a 0x0 rectangle; test the actual graphic.
 const instrumentShape={ruler:['Линейка','Прозрачная линейка, 20 сантиметров',410,88],triangle:['Угольник','Прозрачный угольник с угловой разметкой',340,260],protractor:['Транспортир','Прозрачный транспортир, от 0 до 180 градусов',360,205]};
 const assertInstrument=async(instrument,type,label,creator)=>{
   assert.equal(instrument?.kind,'instrument',label+' durable kind');assert.equal(instrument.instrumentType,type,label+' durable instrument type');assert.equal(instrument.createdBy,creator,label+' durable creator');
   const [bodyLabel,svgLabel,width,height]=instrumentShape[type];
   assert.deepEqual([instrument.width,instrument.height],[width,height],label+' durable dimensions');assert.ok(Number.isFinite(instrument.x)&&Number.isFinite(instrument.y)&&instrument.instrumentScale>=.25&&instrument.instrumentScale<=3,label+' durable position/scale');
   const pivot='[data-shared-instrument='+JSON.stringify(instrument.id)+']',body=pivot+' .geometry-instrument-body';
   const readGraphic=`(()=>{const e=document.querySelector(${JSON.stringify(body)}),svg=e?.querySelector('svg[role="img"]'),board=document.querySelector("section.board");if(!e||!svg||!board)return null;const p=e.getBoundingClientRect(),g=svg.getBoundingClientRect(),b=board.getBoundingClientRect(),style=getComputedStyle(e),svgStyle=getComputedStyle(svg);return {cursor:style.cursor,label:e.getAttribute("aria-label"),svgLabel:svg.getAttribute("aria-label"),viewBox:svg.getAttribute("viewBox"),bodyWidth:p.width,bodyHeight:p.height,svgWidth:g.width,svgHeight:g.height,visible:style.display!=="none"&&style.visibility==="visible"&&svgStyle.display!=="none"&&svgStyle.visibility==="visible"&&Number(style.opacity)>0&&Number(svgStyle.opacity)>0,intersectionWidth:Math.min(g.right,b.right,innerWidth)-Math.max(g.left,b.left,0),intersectionHeight:Math.min(g.bottom,b.bottom,innerHeight)-Math.max(g.top,b.top,0)}})()`;
   await wait('(()=>{const v='+readGraphic+';return !!v&&v.visible&&v.bodyWidth>0&&v.bodyHeight>0&&v.svgWidth>0&&v.svgHeight>0&&v.intersectionWidth>0&&v.intersectionHeight>0})()',label+' shared graphic not rendered inside board viewport');
   const graphic=await evalJs(readGraphic);assert.equal(graphic.cursor,label==='Viewer ruler'?'default':'grab',label+' native editability cursor');assert.equal(graphic.label,bodyLabel,label+' actual body type');assert.equal(graphic.svgLabel,svgLabel,label+' actual SVG type');assert.equal(graphic.viewBox,`0 0 ${width} ${height}`,label+' actual SVG geometry');
   console.log('SUBJECT_INSTRUMENT_GRAPHIC '+JSON.stringify({label,id:instrument.id,type,graphic}));
 };
 await openSubject(math);const beforeInstruments=await items(math.id);
 for(const [prompt,type] of [['Добавь линейку','ruler'],['Добавь угольник','triangle'],['Добавь транспортир','protractor']]){
   console.log('SUBJECT_INSTRUMENT '+prompt);assert.match(await chat(prompt),/Измерительный инструмент добавлен на доску локально/i,prompt+' actual creation receipt');
   await saved(math.id,'xs=>xs.some(x=>x.kind==="instrument"&&x.instrumentType==='+JSON.stringify(type)+')',prompt+' shared object not persisted');
   const instrument=(await items(math.id)).find(x=>x.kind==='instrument'&&x.instrumentType===type);assert.ok(instrument);
   await assertInstrument(instrument,type,prompt,uid);
 }
 assert.equal((await items(math.id)).length,beforeInstruments.length+3,'Exactly three shared instruments');
 const studentSubject=bySubject.subjectStudent;await openSubject(studentSubject);
 assert.equal(await evalJs("!!document.querySelector('.lektrus-desktop-subject-trigger,.lektrus-mobile-subject-trigger')"),false,'Student subject authoring menu should be hidden');
 await refuseSubject(studentSubject,subjectCommand('Дроби'));
 await chat('Выдели «AGENT_TEACHER_FRACTION»');assert.deepEqual(await selected(),['subject-student-fraction'],'Student sees permitted teacher fraction');
 await refuseSubject(studentSubject,'Открой редактор выделенного');
 const beforeStudentInstrument=await items(studentSubject.id);assert.match(await chat('Добавь линейку'),/Измерительный инструмент добавлен на доску локально/i,'Student shared ruler reply');
 await saved(studentSubject.id,"xs=>xs.some(x=>x.kind==='instrument'&&x.instrumentType==='ruler')",'Student shared ruler allowed');
 assert.equal((await items(studentSubject.id)).length,beforeStudentInstrument.length+1,'Student added only one allowed ruler');
 await assertInstrument((await items(studentSubject.id)).find(x=>x.kind==='instrument'&&x.instrumentType==='ruler'),'ruler','Student ruler',uid);
 const readOnlySubject=bySubject.subjectViewer;await openSubject(readOnlySubject);
 assert.equal(await evalJs("!!document.querySelector('.toolbar-ai-button,.lektrus-desktop-subject-trigger,.lektrus-mobile-subject-trigger')"),false,'Viewer cannot use modifying assistant or subject authoring');
 await assertInstrument((await items(readOnlySubject.id)).find(x=>x.id==='subject-viewer-ruler'),'ruler','Viewer ruler',foreign);
 assert.equal(await evalJs("!!document.querySelector('[data-shared-instrument=\"subject-viewer-ruler\"] .geometry-instrument-actions')"),false,'Viewer cannot edit shared ruler');
 assert.equal(await subjectOf(readOnlySubject.id),readOnlySubject.subject,'Viewer subject metadata unchanged');

 // One actual touch-viewport emulation, not a physical phone claim.
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 await call('Page.navigate',{url:base+'/board/'+math.id});
 await wait("!!document.querySelector('section.board [data-object=\"subject-anchor\"]')",'Open mobile math board');
 assert.equal(await evalJs("innerWidth"),390,'Mobile viewport width');
 assert.ok(await evalJs("navigator.maxTouchPoints>=1"),'Touch emulation');
 await wait(subjectVisible('nav.mobile-board-tools button.mobile-tools-more[aria-label="Все инструменты"]'),'Actual mobile all-tools control visible');
 await click('nav.mobile-board-tools button.mobile-tools-more[aria-label="Все инструменты"]');
 await wait(subjectVisible('.mobile-tools-sheet button[aria-label="AI-помощник"]'),'Actual mobile assistant entry visible');
 await click('.mobile-tools-sheet button[aria-label="AI-помощник"]');
 await wait(subjectVisible('.board-ai-chat-compose input'),'Actual mobile assistant input visible');
 await nativeRoundTrip(math,subjectCommand('Дроби'),'.lektrus-fraction-dialog','Наглядные дроби',closeEditor,"!!document.querySelector('.lektrus-fraction-numbers input')");
 console.log('SUBJECT_MOBILE_EMULATION_CONFIRMED 390x844 native tool opening and cancel, no saved change.');
 await call('Emulation.clearDeviceMetricsOverride');await call('Emulation.setTouchEmulationEnabled',{enabled:false});

 console.log('SUBJECT_NATIVE_UI_CONFIRMED math, geography, history, physics, chemistry, foreign language, Russian, exact existing worksheet/fraction, shared instruments, student/viewer and negative role/subject gates.');

}finally{socket?.close();chrome?.kill();await server?.close();await rm(profile,{recursive:true,force:true}).catch(()=>{})}
