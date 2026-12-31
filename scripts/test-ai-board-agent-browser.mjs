/** Mobile-only rotated frame editor regression, only local synthetic fixtures. CHROME_PATH=/usr/bin/google-chrome node scripts/test-ai-board-agent-browser.mjs. Requires non-root sandbox-enabled Chromium. */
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
const uid='00000000-0000-4000-8000-00000000a11f',math='00000000-0000-4000-8000-00000000d101';
const key='lesson-board.document.v1.local-test.board.'+math;
const anchor={id:'subject-anchor',kind:'text',x:100,y:100,width:200,height:100,fontSize:18,color:'#20242c',text:'AGENT_MOBILE_MATH',createdBy:uid};
const fixture={version:1,title:'Mobile subject fixture',subject:'Математика',view:{x:0,y:0,zoom:1},items:[anchor]};
const record={id:math,title:fixture.title,ownerId:uid,role:'owner',createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z'};
const jsExceptions=[];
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
 // Seed just one synthetic teacher board in the same local-only application origin.
 // Use the exact product parser, not a handwritten subset or a race with mount autosave.
 const {parseDocument}=await server.ssrLoadModule('/src/boardModel.ts');
 const canonicalFixture=parseDocument(JSON.stringify(fixture));
 assert.deepEqual(parseDocument(JSON.stringify(canonicalFixture)),canonicalFixture,'Canonical fixture is idempotent');
 assert.equal(canonicalFixture.items.length,1);assert.equal(canonicalFixture.items[0].id,anchor.id);
 console.log('MOBILE_QA_CANONICAL_SEED '+JSON.stringify(canonicalFixture.items));
 await evalJs(`(()=>{localStorage.setItem('lesson-board.local-test.boards.v1',${JSON.stringify(JSON.stringify([record]))});localStorage.setItem('lesson-board.local-test.board-members.v1','[]');localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify(canonicalFixture))});return true})()`);
 assert.equal(await evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).subject`),'Математика');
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
 // A reload flushes the old frame's normal local save, then proves the same full item state.
 await evalJs(`document.querySelector(${JSON.stringify(frameSelector)}).contentWindow.location.reload();true`);
 await wait(frameReady,'Actual mobile frame recovered after native cancellation');
 await verifyUnchanged('After actual frame reload');
 console.log('SUBJECT_MOBILE_EMULATION_CONFIRMED real touch portrait 390x844, same-origin logical landscape 844x390, native mobile menu/assistant/fraction opening and closing, exact receipt and unchanged local document.');
 await call('Emulation.clearDeviceMetricsOverride');await call('Emulation.setTouchEmulationEnabled',{enabled:false});
}catch(error){
 console.error('MOBILE_QA_JS_EXCEPTIONS '+JSON.stringify(jsExceptions));throw error;
}finally{socket?.close();chrome?.kill();await server?.close();await rm(profile,{recursive:true,force:true}).catch(()=>{})}
