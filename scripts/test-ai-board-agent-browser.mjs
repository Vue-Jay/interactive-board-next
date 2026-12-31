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
const key=id=>'lesson-board.document.v1.local-test.board.'+id;
const item=(id,text,x,extra={})=>({id,kind:'text',x,y:100,width:200,height:100,fontSize:18,color:'#20242c',text,createdBy:uid,...extra});
const baseItems=[item('baseline','AGENT_BASE',100),item('other','AGENT_OTHER',450),item('hidden','AGENT_PRIVATE_HIDDEN',700,{hidden:true})];
const studentItems=[item('protected','AGENT_TEACHER_TASK',100,{kind:'checklist',createdBy:foreign,checklistItems:['2x=4'],checklistDone:[false]}),item('own','AGENT_STUDENT_OWN',450),item('private','AGENT_PRIVATE_STUDENT',700,{hidden:true,createdBy:foreign})];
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
 const records=[record(teacher,uid,'owner'),record(student,foreign,'editor','student'),record(viewer,foreign,'viewer')];
 const members=[{boardId:student,userId:uid,role:'editor',addedAt:'2026-01-01T00:00:00Z'},{boardId:viewer,userId:uid,role:'viewer',addedAt:'2026-01-01T00:00:00Z'}];
 await evalJs(`(()=>{const set=(key,v)=>localStorage.setItem(key,JSON.stringify(v));set('lesson-board.local-test.boards.v1',${JSON.stringify(records)});set('lesson-board.local-test.board-members.v1',${JSON.stringify(members)});set(${JSON.stringify(key(teacher))},${JSON.stringify(documentFor(baseItems,'Teacher fixture'))});set(${JSON.stringify(key(student))},${JSON.stringify(documentFor(studentItems,'Student fixture'))});set(${JSON.stringify(key(viewer))},${JSON.stringify(documentFor([item('view','AGENT_VIEWER',100)],'Viewer fixture'))});return true})()`);
 const open=async id=>{await call('Page.navigate',{url:base+'/board/'+id});await wait(`!!document.querySelector('section.board')?.querySelector(${JSON.stringify('[data-object='+JSON.stringify(id===teacher?'baseline':id===student?'own':'view')+']')})`,'Real editor fixture '+id);if(id!==viewer){await wait("!!document.querySelector('.toolbar-ai-button')",'Assistant visible');await click('.toolbar-ai-button');await wait("!!document.querySelector('.board-ai-panel')",'Assistant opened')}};
 const chat=async prompt=>{const before=await evalJs("[...document.querySelectorAll('.board-ai-chat-message p')].slice(-2).map(e=>e.textContent)");await evalJs(`(()=>{const e=document.querySelector('.board-ai-chat-compose input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(prompt)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await click('.board-ai-chat-compose button');await wait(`(()=>{const a=[...document.querySelectorAll('.board-ai-chat-message')],u=a.at(-2),r=a.at(-1),pair=a.slice(-2).map(e=>e.querySelector('p')?.textContent);return u?.classList.contains('user')&&u.querySelector('p')?.textContent===${JSON.stringify(prompt)}&&r?.classList.contains('assistant')&&JSON.stringify(pair)!==${JSON.stringify(JSON.stringify(before))}&&!document.querySelector('.board-ai-chat-pending')})()`,'No fresh assistant reply: '+prompt);return evalJs("[...document.querySelectorAll('.board-ai-chat-message.assistant p')].at(-1).textContent")};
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
 const toolOnlyState=await state();
 for(const [phrase,tool] of [['Выбери инструмент стикер','sticky'],['Выбери инструмент текст','text'],['Выбери инструмент фигуру','shape'],['Выбери инструмент связь','connector'],['Выбери инструмент фрейм','frame'],['Выбери инструмент таблицу','table'],['Выбери инструмент формулу','formula'],['Выбери инструмент график','graph'],['Выбери инструмент чек-лист','checklist'],['Выбери инструмент мини-тест','quiz'],['Выбери инструмент карточка вопрос-ответ','flashcard'],['Выбери инструмент шторку','cover'],['Выбери инструмент фото / PDF','media'],['Выбери инструмент видео','linkmedia']]){assert.match(await chat(phrase),/План выполнен/);assert.equal(await evalJs(`document.querySelector('section.board').classList.contains('board-tool-${tool}')`),true,phrase)}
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
 await open(viewer);assert.equal(await evalJs("!!document.querySelector('.toolbar-ai-button')"),false,'Viewer cannot access modifying assistant');assert.deepEqual(await domIds(),['view']);
 console.log('Real local board agent UI regression: staged commit/cancel, exact selected target, all 20 tools, exact camera, position/size/style, geometry/ink, create/duplicate/delete, atomic undo/redo, persistence/reload, student/viewer passed. Guest remains pure role-policy coverage.');
}finally{socket?.close();chrome?.kill();await server?.close();await rm(profile,{recursive:true,force:true}).catch(()=>{})}
