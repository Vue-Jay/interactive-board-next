/** Real Chromium/React SVG regression; no production board or network traffic. */
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'vite';

const chromePath=process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(existsSync);
assert.ok(chromePath,'Chromium is required for this browser regression');
const server=await createServer({define:{"import.meta.env.VITE_LEKTRUS_BACKEND":JSON.stringify("selfhost"),
  "import.meta.env.VITE_LEKTRUS_API_ORIGIN":JSON.stringify("")},server:{host:'127.0.0.1',port:0}});
const profile=await mkdtemp(path.join(tmpdir(),'lektrus-vnext-renderer-'));
let chrome,ws;
try{
  await server.listen();
  await (await import("./test-ink-vnext-catalog.mjs")).testBoardCatalog(server);
  const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/ink-vnext-renderer.html`;
  const response=await fetch(url,{signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,200,'Vite fixture must be reachable before launching Chrome');
  // Chrome allocates its own debugging port; avoid racing another process
  // for a port released between net.listen() and Chrome startup.
  let debugPort;
  let startupLog='';
  chrome=spawn(chromePath,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--no-first-run','--disable-extensions','--remote-allow-origins=*',
    '--remote-debugging-port=0','--no-proxy-server',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
  chrome.stderr.on('data',chunk=>{if(startupLog.length<6000)startupLog+=String(chunk)});
  let target;
  const targetDeadline=Date.now()+60000;
  while(!target&&Date.now()<targetDeadline){
    if(chrome.exitCode!==null||chrome.signalCode!==null)throw Error(`Chromium exited before startup: ${startupLog}`);
    try{
      if(!debugPort){
        const portFile=await readFile(path.join(profile,'DevToolsActivePort'),'utf8');
        debugPort=Number(portFile.split('\n')[0]);
        if(!Number.isInteger(debugPort)||debugPort<=0)throw Error('Invalid debugging port');
      }
      const pages=await fetch(`http://127.0.0.1:${debugPort}/json/list`,{signal:AbortSignal.timeout(2500)}).then(r=>r.json());
      target=pages.find(page=>page.type==='page'&&page.url==='about:blank');
    }catch(error){
      if(error.code!=='ENOENT'&&error.name!=='TimeoutError'&&!(error instanceof TypeError))throw error;
    }
    if(!target)await delay(150);
  }
  assert.ok(target,`Browser fixture not found: ${startupLog}`);
  ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
  let id=0;
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const requestId=++id;
    const timeout=setTimeout(()=>{ws.removeEventListener('message',receive);reject(Error('CDP evaluation timed out'))},5000);
    function receive(event){
      const data=JSON.parse(event.data);
      if(data.id!==requestId)return;
      clearTimeout(timeout);ws.removeEventListener('message',receive);
      if(data.error||data.result?.exceptionDetails)reject(Error(JSON.stringify(data.error||data.result.exceptionDetails)));
      else resolve(data.result);
    }
    ws.addEventListener('message',receive);
    ws.send(JSON.stringify({id:requestId,method,params}));
  });
  const navigation=await call('Page.navigate',{url});
  assert.ok(!navigation.errorText,navigation.errorText);
  let result;
  const renderDeadline=Date.now()+60000;
  while(!result&&Date.now()<renderDeadline){
    try{
      const evaluated=await call('Runtime.evaluate',{expression:'window.result',returnByValue:true});
      result=evaluated?.result?.value;
    }catch(error){
      if(!/context|navigat/i.test(String(error)))throw error;
    }
    if(!result)await delay(150);
  }
  assert.ok(result,'Browser regression did not finish');
  assert.ok(!result.error,result.error);
  assert.equal(result.ok,true);
  assert.equal(result.packets,200);
  assert.equal(result.initialStrokes,10000);
  assert.equal(result.idbReopen,true);
  assert.equal(result.mixedBaseline,true);
  assert.equal(result.pdfPreview,true);
  assert.equal(result.mixedAttachments,true);
  assert.equal(result.mixedSlots,true);
  assert.equal(result.objectPoseSlots,true);
  assert.equal(result.mixedStreaming.interleavedPackets,400);
  assert.equal(result.mixedStreaming.initialStrokes,1000);
  assert.equal(result.mixedStreaming.wireRenderer,true);
  assert.equal(result.mixedLocal,true);
  assert.equal(result.mixedGestureSlots,true);
  assert.equal(result.mixedGestureRenderer,true);
  console.log('Ink vNext real Chromium:',JSON.stringify(result));
  // Real trusted mouse/touch input on a separately mounted composed session.
  // Network authority is controlled in-process; actual IndexedDB, Web Locks,
  // pointer capture, screen matrix and SVG rendering run in Chromium.
  const surfaceUrl=new URL('/tests/fixtures/ink-vnext-surface.html',url).href;
  await call('Page.bringToFront');
  const nav=await call('Page.navigate',{url:surfaceUrl});
  assert.ok(!nav.errorText,nav.errorText);
  async function evaluate(expression){
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    return r.result.value;
  }
  async function until(expression,label){
    const deadline=Date.now()+15000;
    while(Date.now()<deadline){
      let value;
      try{value=await evaluate(expression)}catch(error){if(!/context|navigat/i.test(String(error)))throw error}
      if(value)return value;
      await delay(30);
    }
    throw Error(label+' '+JSON.stringify(await evaluate('window.fixtureError??{status:window.fixture?.status(),view:window.fixture?.view(),dom:window.fixture?.dom(),errors:window.fixture?.errors(),events:window.fixture?.events()}')));
  }
  await until('window.fixtureError || window.fixture?.status().writable','surface startup');
  assert.equal(await evaluate('window.fixtureError??null'),null);
  const mouse=(type,x,y,buttons)=>call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons,clickCount:1});
  await mouse('mouseMoved',40,50,0);
  await mouse('mousePressed',40,50,1);
  await until('window.fixture.status().pointer==="draw"','primary pointer down');
  await mouse('mouseMoved',60,70,1);
  await until('window.fixture.dom().length===1 && window.fixture.dom()[0].d.includes("20 20")','local pen visible before release and ACK');
  assert.deepEqual((await evaluate('window.fixture.view()'))[0].points,[[10,10],[20,20]]);
  await mouse('mouseReleased',80,90,0);
  // Drain all draw packets including the final release point.
  const drain=async()=>{
    const deadline=Date.now()+15000;
    while(Date.now()<deadline){
      if(await evaluate('window.fixture.pending()'))await evaluate('window.fixture.commit()');
      const s=await evaluate('window.fixture.status()');
      if(!s.pendingDraw&&!s.move&&!s.erase&&!s.history.pending&&!s.inFlight)return;
      await delay(30);
    }
    throw Error('session drain timed out '+JSON.stringify(await evaluate('window.fixture.status()')));
  };
  await drain();
  const drawn=(await evaluate('window.fixture.view()'))[0];
  assert.deepEqual(drawn.points,[[10,10],[20,20],[30,30]]);
  assert.equal(drawn.finished,true);
  await evaluate('window.fixture.move()');
  await mouse('mouseMoved',60,70,0);
  await mouse('mousePressed',60,70,1);
  await until('window.fixture.status().pointer==="move"','move pointer down');
  await mouse('mouseMoved',100,110,1);
  await until('window.fixture.dom()[0]?.transform==="translate(20 20) rotate(0)"','local group movement');
  await mouse('mouseReleased',120,130,0);
  await drain();
  assert.deepEqual((await evaluate('window.fixture.view()'))[0].translation,[30,30]);
  async function shortcut(key){
    await call('Input.dispatchKeyEvent',{type:'keyDown',key,code:'Key'+key.toUpperCase(),modifiers:2});
    await call('Input.dispatchKeyEvent',{type:'keyUp',key,code:'Key'+key.toUpperCase(),modifiers:2});
    await drain();
  }
  await shortcut('z');
  assert.deepEqual((await evaluate('window.fixture.view()'))[0].translation,[0,0]);
  await shortcut('z');
  assert.deepEqual(await evaluate('window.fixture.view()'),[]);
  await shortcut('y');
  assert.equal((await evaluate('window.fixture.view()'))[0].id,drawn.id);
  // Return to drawing and issue a real touch gesture. The browser emits
  // pointer events with primary touch identity, not a synthetic JS click.
  await evaluate('window.fixture.draw()');
  await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:200,y:150}]});
  await call('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:220,y:170}]});
  await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await drain();
  assert.equal((await evaluate('window.fixture.view()')).length,2);
  assert.deepEqual((await evaluate('window.fixture.view()'))[1].points,[[90,60],[100,70]]);
  assert.deepEqual(await evaluate('window.fixture.errors()'),[]);
  const edits=(await evaluate('window.fixture.committed()')).filter(op=>["translate","erase","restore"].includes(op.type));
  assert.ok(edits.some(op=>op.type==="translate")&&edits.some(op=>op.type==="erase")&&edits.some(op=>op.type==="restore"));
  assert.ok(edits.every(op=>/^d2_[A-Za-z0-9_-]{110}$/.test(op.op_id)),"negotiated gestures/history use exact bound IDs");
  assert.equal(new Set(edits.map(op=>op.op_id)).size,edits.length);
  const finished=await evaluate('window.fixture.finish()');
  assert.deepEqual(finished,{ok:true,lock:true,errors:[]});
  console.log('Ink vNext real Chromium surface:',JSON.stringify(finished));
  // Both production loaders must use the shared board shell, never a
  // separate engine-specific status element in the editor's normal flow.
  for(const name of ["ApplicationInkBoard.tsx","NativeAuthorityBoard.tsx"]){
    const source=await readFile(new URL("../src/"+name,import.meta.url),"utf8");
    assert.ok(source.includes("<BoardLoadingScreen/>"),name+" must reuse the normal loader");
    assert.doesNotMatch(source,/Подключаем новый движок/);
  }
  const platform=await readFile(new URL("../src/lektrusPlatform.css",import.meta.url),"utf8");
  const layout=await evaluate(`(()=>{
    const results=[];
    const frame=document.createElement("iframe");
    frame.style.cssText="position:fixed;left:0;top:0;border:0;";
    document.body.append(frame);
    const d=frame.contentDocument;
    d.open();d.write('<!doctype html><html class="lektrus-native-board"><head></head><body style="margin:0"><div id="root"></div></body></html>');d.close();
    const sheet=d.createElement("style");sheet.textContent=".app{width:100vw;height:100vh}#root{padding-left:40px;padding-top:24px}"+${JSON.stringify(platform)};
    d.head.append(sheet);
    const root=d.getElementById("root");
    for(const [width,height] of [[844,390],[1024,600]]){
      frame.style.width=width+"px";frame.style.height=height+"px";
      const rect=()=>{const el=d.querySelector(".app"),r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height,d.defaultView.getComputedStyle(el).position]};
      root.innerHTML='<div class="app"></div>';const legacy=rect();
      root.innerHTML='<div data-board-authority="vnext" style="display:contents"><div class="app"></div></div>';const vnext=rect();
      results.push({legacy,vnext,viewport:[width,height]});
    }
    frame.remove();return results;
  })()`);
  for(const {legacy,vnext,viewport} of layout){
    assert.deepEqual(legacy,[0,0,...viewport,"fixed"],"native Legacy must fill the viewport");
    assert.deepEqual(vnext,legacy,"vNext wrapper must preserve the identical fixed surface");
  }
  console.log("Native board shell: Legacy and vNext geometry identical in Chromium",JSON.stringify(layout));
  // Mount the production editor against a controlled authoritative session.
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:840,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:new URL('/tests/fixtures/board-native-actions.html',url).href});
  const source=await until(`(()=>{const el=document.querySelector('[data-object="source"]');if(!el)return;
    const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`,"native selection");
  const alt=(type,dx,dy)=>call('Input.dispatchMouseEvent',{type,modifiers:1,
    x:source[0]+dx,y:source[1]+dy,button:type==='mouseMoved'?'none':'left',
    buttons:type==='mouseReleased'?0:1,clickCount:1});
  await alt("mousePressed",0,0);
  await alt("mouseMoved",50,25);
  await until("document.querySelector('[data-native-group-preview]')!==null","Alt drag preview");
  assert.equal(await evaluate("writes.length"),0);
  await call("Input.dispatchKeyEvent",{type:"keyDown",code:"Escape",key:"Escape"});
  await call("Input.dispatchKeyEvent",{type:"keyUp",code:"Escape",key:"Escape"});
  await alt("mouseReleased",50,25);
  await until("!document.querySelector('[data-native-group-preview]')","cancel Alt drag");
  assert.equal(await evaluate("writes.length"),0);
  await alt("mousePressed",0,0);
  await alt("mouseMoved",50,25);
  await alt("mouseReleased",80,40);
  await until("writes.length===1","Alt drag copy");
  const copy=await evaluate("writes[0][0]");
  assert.notEqual(copy.id,"source");
  assert.deepEqual([copy.generation,copy.body.text,copy.x,copy.y],[0,"Образец",330,190]);
  await evaluate("document.querySelector('.toolbar-ai-button').click()");
  await until("!!document.querySelector('.board-ai-field input')","assignment editor");
  await evaluate(`(()=>{const input=document.querySelector('.board-ai-field input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Сложение чисел");
    input.dispatchEvent(new Event("input",{bubbles:true}))})()`);
  await until("document.querySelector('.board-ai-panel footer .secondary')?.disabled===false","generate enabled");
  await evaluate("document.querySelector('.board-ai-panel footer .secondary').click()");
  await until("!!document.querySelector('.board-ai-preview li')","generated exercises");
  await evaluate("window.rejectWrite=true;document.querySelector('.board-ai-panel footer .primary').click()");
  await until("writes.length===2&&!document.querySelector('.board-ai-panel footer .primary').disabled","rejected assignment retained");
  await evaluate("window.rejectWrite=false;document.querySelector('.board-ai-panel footer .primary').click()");
  await until("writes.length===3&&!document.querySelector('.board-ai-panel')","assignment accepted");
  const checklist=await evaluate("writes[2][0].body");
  assert.equal(checklist.kind,"checklist");
  assert.ok(checklist.checklistItems.length>0);
  assert.deepEqual(checklist.checklistDone,checklist.checklistItems.map(()=>false));
  console.log("Native Alt-drag and teacher assignment with rejected write and retry passed");
  await evaluate(`(()=>{
    localStorage.setItem("lektrus.selfhost.session.v1",JSON.stringify({
      access_token:"fixture",refresh_token:"fixture",user:{id:"test"},expires_at:Date.now()/1000+3600
    }));
    window.snapshotRequests=[];
    window.imports=[];
    const metadata={revision:2,title:"Тест",subject:"Математика",background:{mode:"dots",color:"#fbfcfe",opacity:100},backgroundShared:true};
    window.confirm=()=>false;
    window.fetch=async (input,init)=>{
      const url=new URL(input,location.href);
      if(url.pathname.endsWith("/ink-vnext/metadata")){window.metadataLoaded=true;return Response.json(metadata)}
      if(url.pathname.endsWith("/ink-vnext/replace")){
        const data=JSON.parse(init.body);
        imports.push([init.method,url.search,data.items.map(item=>item.kind)]);
        metadata.title=data.title;metadata.revision++;
        return Response.json({backup:{title:"Старый урок",id:"backup"},sequence:10,metadata});
      }
      if(url.pathname.endsWith("/ink-vnext/history"))return Response.json({
        complete:false,snapshot:{epoch:1,checkpoint:4},entries:[3,7].map(n=>({
          id:100+n,last_sequence:n,first_sequence:n,recorded_at:"2026-01-01",author:"Учитель",operation_count:1
        }))
      });
      if(url.pathname.endsWith("/ink-vnext/snapshot")){
        snapshotRequests.push([init.method,url.search]);
        return Response.json({title:"Копия урока",sequence:7,id:"copy"},{status:201});
      }
      return Response.json({},{status:404});
    };
    document.querySelector('[title="Журнал подтверждённых действий"]').click();
  })()`);
  await until("document.querySelectorAll('.history-list .history-row').length===2","server history");
  assert.equal(await evaluate("document.querySelectorAll('.history-list button').length"),1);
  await evaluate("document.querySelector('.history-list button').click()");
  assert.deepEqual(await evaluate("snapshotRequests"),[]);
  await evaluate("window.confirm=()=>true;document.querySelector('.history-list button').click()");
  await until("document.querySelector('.history-modal [role=status]')?.textContent.includes('Копия урока')","snapshot copied");
  assert.deepEqual(await evaluate("snapshotRequests"),[["POST","?epoch=1&entry=107"]]);
  assert.equal(await evaluate("writes.length"),3);
  console.log("Native version copy honours compaction, cancellation and source isolation");
  await until("window.metadataLoaded===true","metadata loaded");
  await evaluate(`(()=>{
    const input=document.querySelector('[aria-label="Файл резервной копии"]');
    window.chooseBackup=()=>{
      const doc={version:1,title:"Другой урок",view:{x:0,y:0,zoom:1},items:[
        {kind:"text",text:"A",x:2,y:3,width:100,height:40,id:"t"},
        {kind:"pen",text:"",x:5,y:6,width:20,height:30,id:"p",color:"#123456",weight:3,points:[{x:0,y:0},{x:20,y:30}]}]};
      const files=new DataTransfer();
      files.items.add(new File([JSON.stringify(doc)],"backup.json",{type:"application/json"}));
      input.files=files.files;input.dispatchEvent(new Event("change",{bubbles:true}));
    };
    window.confirm=()=>{window.cancelledImport=true;return false};
    chooseBackup();
  })()`);
  await until("window.cancelledImport===true","confirmation requested");
  assert.deepEqual(await evaluate("imports"),[]);
  await evaluate("window.confirm=()=>true;chooseBackup()");
  await until("imports.length===1","import request");
  assert.deepEqual(await evaluate("imports"),[["POST","?epoch=1&head=7&revision=2",["text","pen"]]]);
  assert.equal(await evaluate("writes.length"),3);
  console.log("Owner file import, cancellation, mixed content and version fence PASS");
  await call('Page.navigate',{url:new URL('/tests/fixtures/board-native-actions.html?mixed',url).href});
  await until("location.search==='?mixed'&&!!document.querySelector('[data-object=source]')","mixed board");
  for(const key of ["a","d"]){
    for(const type of ["keyDown","keyUp"])
      await call("Input.dispatchKeyEvent",{type,modifiers:2,code:"Key"+key.toUpperCase(),key});
    await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
  }
  const mixed=await until("window.mixedRequest","mixed duplication");
  assert.equal(mixed.batch.length,1);
  assert.equal(mixed.ink.length,1);
  assert.equal(mixed.batch[0].body.kind,"sticky");
  assert.deepEqual(mixed.ink[0].points,[[64,49],[84,79]]);
  assert.deepEqual(mixed.order,[mixed.ink[0].id,mixed.batch[0].id]);
  console.log("BoardApp Ctrl+A and Ctrl+D preserve mixed order and copy world coordinates in one command PASS");
  await call('Page.navigate',{url:new URL('/tests/fixtures/board-native-actions.html?worksheet',url).href});
  await until("location.search==='?worksheet'&&!!document.querySelector('.lektrus-desktop-subject-trigger')","subject tools");
  await evaluate("document.querySelector('.lektrus-desktop-subject-trigger').click()");
  await until("!!document.querySelector('.is-subject-task')","worksheet tool");
  await evaluate("document.querySelector('.is-subject-task').click()");
  await until("!!document.querySelector('.lektrus-subject-task-prompt textarea')","worksheet editor");
  await evaluate(`(()=>{
    const input=document.querySelector('.lektrus-subject-task-prompt textarea');
    input.focus();window.holdWrite=true;
    for(const value of ["П","Пр","Пример"]){
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
  })()`);
  await until("typeof window.releaseWrite==='function'","first worksheet write");
  assert.equal(await evaluate("writes.length"),2);
  assert.equal(await evaluate("document.querySelector('.lektrus-subject-task-prompt textarea').value"),"Пример");
  await evaluate("window.holdWrite=false;window.releaseWrite()");
  await until("writes.length===3","queued worksheet write");
  assert.deepEqual(await evaluate("writes.map(([e])=>[e.generation,e.body.subjectBoardEntries[0].prompt])"),
    [[0,""],[1,"П"],[2,"Пример"]]);
  console.log("BoardApp worksheet creation and typing through delayed confirmation PASS");
  await call('Page.navigate',{url:new URL('/tests/fixtures/board-native-actions.html?editors',url).href});
  await until("location.search==='?editors'&&!!document.querySelector('[data-object=math-geometry]')","existing diagrams");
  const openSubject=id=>evaluate(`document.querySelector('[data-object="${id}"]').dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))`);
  await openSubject("math-geometry");
  await until("!!document.querySelector('.lektrus-geometry-header-catalog button')","geometry editor");
  await evaluate("document.querySelector('.lektrus-geometry-header-catalog button').click()");
  const graphInput=`document.querySelector('.lektrus-math-presets input[maxlength="100"]')`;
  await until("!!"+graphInput,"geometry title input");
  await evaluate(`(()=>{
    const input=${graphInput};
    window.holdWrite=true;
    for(const value of ["A","AB","ABC"]){
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
  })()`);
  await until("writes.length===1&&typeof window.releaseWrite==='function'","pending geometry edit");
  assert.equal(await evaluate(graphInput+".value"),"ABC");
  await evaluate("window.holdWrite=false;window.releaseWrite()");
  await until("writes.length===2","queued geometry edit");
  assert.deepEqual(await evaluate("writes.map(([e])=>[e.generation,e.body.text])"),[[1,"A"],[2,"ABC"]]);
  await evaluate("peerEdit('math-geometry',{text:'Изменено учеником',x:200})");
  await until(graphInput+".value==='Изменено учеником'","incoming title change");
  await evaluate("document.querySelector('.lektrus-geometry-modal-close').click()");
  await until("!document.querySelector('.lektrus-graph-dialog')","geometry close");
  assert.equal(await evaluate("writes.length"),2,"closing does not replay a stale draft");
  await openSubject("physics-mechanics");
  await until("!!document.querySelector('.lektrus-mechanics-check input')","mechanics editor");
  const grid=await evaluate("document.querySelector('.lektrus-mechanics-check input').checked");
  await evaluate("document.querySelector('.lektrus-mechanics-check input').click()");
  await until("writes.length===3","live mechanics edit");
  assert.equal(await evaluate("writes[2][0].body.scienceMechanics.grid"),!grid);
  await evaluate("peerEdit('physics-mechanics',{scienceMechanics:{...writes[2][0].body.scienceMechanics,grid:"+grid+"}})");
  await until("document.querySelector('.lektrus-mechanics-check input').checked==="+grid,"incoming grid change");
  await evaluate(`document.querySelector('.lektrus-mechanics-header [aria-label="Закрыть редактор"]').click()`);
  await until("!document.querySelector('.lektrus-mechanics-editor')","mechanics close");
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Настройки разработчика')).click()");
  await until("!!document.querySelector('#lektrus-developer-role-preview')","owner preview");
  await evaluate("document.querySelectorAll('#lektrus-developer-role-preview button')[1].click()");
  await until("!!document.querySelector('.lektrus-developer-role-banner')&&!document.querySelector('.lektrus-desktop-subject-trigger')","student preview");
  await evaluate("document.querySelector('.lektrus-developer-role-banner button').click()");
  await until("!!document.querySelector('.lektrus-desktop-subject-trigger')","restore real role");
  assert.equal(await evaluate("writes.length"),3,"incoming model, close and role preview do not write");
  execFileSync("python3",["-B","-c",`
import json,sys
from ink_native_objects import native_pose
for edit in json.load(sys.stdin):
    native_pose(edit["id"],edit["x"],edit["y"],edit["body"],edit["generation"]+1)
`],{cwd:"server",input:JSON.stringify(await evaluate("writes.flat()"))});
  console.log("BoardApp live geometry, mechanics, incoming edits, role preview and restore PASS");
  await evaluate("document.activeElement?.blur()");
  for(const type of ["keyDown","keyUp"])
    await call("Input.dispatchKeyEvent",{type,modifiers:2,code:"KeyA",key:"a"});
  await until("!!document.querySelector('.selection-more summary')","selection menu");
  await evaluate("document.querySelector('.selection-more summary').click()");
  await evaluate("[...document.querySelectorAll('.selection-more button')].find(b=>b.textContent.includes('Фрейм вокруг выделения')).click()");
  const order=await until("window.layerWrite?.order","frame layout");
  assert.equal(await evaluate("writes[3][0].body.kind"),"frame");
  assert.deepEqual(order,[await evaluate("writes[3][0].id"),"math-geometry","physics-mechanics"]);
  console.log("BoardApp frame created behind its contents PASS");
  await call('Page.navigate',{url:new URL('/tests/fixtures/board-native-actions.html?parts',url).href});
  const bodyX="document.querySelector('.lektrus-mechanics-part circle')?.getAttribute('cx')";
  await until("location.search==='?parts'&&"+bodyX+"==='450'","mechanics body");
  await evaluate("incoming(1,[520,260])");
  await until(bodyX+"==='520'","peer movement preview");
  await evaluate("incoming(1,null)");
  await until(bodyX+"==='450'","cancelled movement");
  assert.equal(await evaluate("writes.length"),0);
  const point=await evaluate(`(()=>{const box=document.querySelector('.lektrus-mechanics-part .mechanics-hit').getBoundingClientRect();
    return [box.x+box.width/2,box.y+box.height/2]})()`);
  await mouse("mousePressed",...point,1);
  await mouse("mouseMoved",point[0]+45,point[1]+24,1);
  await until("previews.length===1","outgoing preview");
  assert.equal(await evaluate("writes.length"),0,"intermediate positions are disposable");
  await mouse("mouseReleased",point[0]+45,point[1]+24,0);
  const moved=await until("writes[0]?.[0].body.scienceMechanics.bodies[0].x","one final placement");
  assert.notEqual(moved,450);
  await evaluate("incoming(1,[200,300])");
  await delay(110);
  assert.equal(await evaluate(bodyX),String(moved),"ignore preview from old generation");
  const photo=await until(`(()=>{const el=document.querySelector('.media-image');if(!el?.naturalWidth)return;
    const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`,"image loading");
  await evaluate("window.gestureBusy=true");
  await mouse("mousePressed",...photo,1);await mouse("mouseReleased",...photo,0);
  await delay(175);
  assert.equal(await evaluate("writes.length"),1,"no image write during an active gesture");
  await evaluate("window.gestureBusy=false");
  const fitted=await until("writes[1]?.[0].body","image automatic crop");
  assert.equal(fitted.assetId,"scan");
  assert.equal(fitted.imageSourceAspect,2);
  assert.ok(fitted.imageCrop.width<.55&&fitted.imageCrop.width>.39);
  assert.equal(await evaluate("writes.length"),2);
  console.log("BoardApp physics previews, generation fence and non-destructive image auto-fit PASS");
}finally{
  ws?.close();
  if(chrome&&chrome.exitCode===null&&chrome.signalCode===null){
    const exiting=new Promise(resolve=>chrome.once('exit',resolve));
    chrome.kill();await exiting;
  }
  await server.close();
  // Chrome's renderer subprocesses may still finish writing profile files
  // immediately after the browser process exits. Retry the isolated cleanup.
  await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
