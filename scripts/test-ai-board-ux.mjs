/** Real editable /board route in opt-in local test mode; no real user data or server. */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {createServer} from "vite";

const chromePath=process.env.CHROME_PATH||["/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"].find(existsSync);
assert.ok(chromePath,"Set CHROME_PATH");
process.env.VITE_LEKTRUS_LOCAL_TEST="true";
delete process.env.VITE_LEKTRUS_BACKEND;
delete process.env.VITE_LEKTRUS_API_ORIGIN;
const server=await createServer({cacheDir:path.join(tmpdir(),"lektrus-ai-ux-vite-"+process.pid),server:{host:"127.0.0.1",port:0}});
let chrome,profile,socket;
const boardId="00000000-0000-4000-8000-00000000b301";
const ownerId="00000000-0000-4000-8000-00000000a11f";
const fixture=[{id:boardId,title:"AI UX fixture",ownerId,role:"owner",createdAt:"2026-01-01T00:00:00Z",updatedAt:"2026-01-01T00:00:00Z"}];
try{
  await server.listen();
  const base="http://127.0.0.1:"+server.httpServer.address().port;
  const portServer=net.createServer();
  await new Promise(resolve=>portServer.listen(0,"127.0.0.1",resolve));
  const port=portServer.address().port;
  await new Promise(resolve=>portServer.close(resolve));
  profile=await mkdtemp(path.join(tmpdir(),"lektrus-ai-ux-"));
  chrome=spawn(chromePath,["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--no-first-run",
    "--remote-allow-origins=*","--remote-debugging-port="+port,"--user-data-dir="+profile,"--window-size=1440,1000",base+"/app"],{stdio:["ignore","ignore","pipe"]});
  let chromeStderr="";chrome.stderr.on("data",chunk=>{chromeStderr=(chromeStderr+chunk.toString()).slice(-4000)});
  let page;
  for(let i=0;i<300&&!page;i++){
    if(chrome.exitCode!==null||chrome.signalCode!==null)break;
    try { page=(await fetch("http://127.0.0.1:"+port+"/json/list").then(r=>r.json())).find(t=>t.type==="page"&&t.url.startsWith(base)); } catch {}
    if(!page)await delay(100);
  }
  assert.ok(page,"Chrome did not start; "+chromeStderr);
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true})});
  let id=0;const pending=new Map();
  socket.addEventListener("message",event=>{const data=JSON.parse(event.data),job=pending.get(data.id);if(!job)return;pending.delete(data.id);data.error?job.reject(new Error(data.error.message)):job.resolve(data.result)});
  const call=(method,params={})=>new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))});
  const evalJs=async expression=>{const result=await call("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result?.value};
  const wait=async (expr,description)=>{for(let i=0;i<300;i++){if(await evalJs(expr))return;await delay(100)}throw new Error(description+"; "+await evalJs("document.body.innerText.slice(0,1000)"))};
  const click=async selector=>assert.equal(await evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.scrollIntoView({block:"center"});e.click();return true})()`),true,"Missing "+selector);
  const input=async (selector,value)=>{await evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error("Missing "+${JSON.stringify(selector)});const p=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value").set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event("input",{bubbles:true}));})()`)};
  await call("Runtime.enable");await call("Page.enable");
  await wait("!!document.querySelector('.lektrus-calendar-grid')","Local test home not loaded");
  await evalJs(`localStorage.setItem("lesson-board.local-test.boards.v1",${JSON.stringify(JSON.stringify(fixture))});true`);
  await call("Page.navigate",{url:base+"/board/"+boardId});
  await wait("!!document.querySelector('.toolbar-ai-button')","Editable real board didn't expose assistant");
  const checkGeometry=async(width,height)=>{
    const g=await evalJs(`(()=>{const p=document.querySelector('.board-ai-panel'),r=p.getBoundingClientRect(),form=p.querySelector('.board-ai-chat-compose'),elements=[...p.querySelectorAll('button,input,textarea,select')].filter(e=>e.getBoundingClientRect().width>0);return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,scrollWidth:p.scrollWidth,width:p.clientWidth,height:p.clientHeight,form:!!form,targets:elements.every(e=>e.getBoundingClientRect().left>=r.left-1&&e.getBoundingClientRect().right<=r.right+1),scrollable:getComputedStyle(p.querySelector(".board-ai-history-scroll,.board-ai-assignment-body")??p).overflowY,panelScrollable:getComputedStyle(p).overflowY}})()`);
    assert.ok(g.left>=-1&&g.right<=width+1&&g.top>=-1&&g.bottom<=height+1&&g.scrollWidth<=g.width+2&&g.targets&&(g.scrollable==="auto"||g.panelScrollable==="auto"),JSON.stringify({width,height,g}));
    return g;
  };
  // Actual desktop/mobile UI entry, then test a keyboard-short viewport as well.
  for(const [width,height] of [[1440,900],[320,640],[390,844],[844,390],[390,360]]){
    await call("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
    await delay(200);
    const toolbarVisible=await evalJs("document.querySelector('.toolbar-ai-button')?.getBoundingClientRect().width>0");
    if(toolbarVisible)await click(".toolbar-ai-button");
    else{await click(".mobile-tools-more");await click('.mobile-tools-sheet button[aria-label="AI-помощник"]')}
    await wait("!!document.querySelector('.board-ai-panel')","Assistant dialog not opened");
    console.log("Assistant geometry",width,height,await checkGeometry(width,height));
    const compose=".board-ai-chat-compose input";
    const send=async(prompt,expected)=>{
      await click(compose);await input(compose,prompt);await click(".board-ai-chat-compose button");
      await wait(`(()=>{const u=[...document.querySelectorAll('.board-ai-chat-message.user p')].at(-1);const a=[...document.querySelectorAll('.board-ai-chat-message.assistant p')].at(-1);return u?.textContent===${JSON.stringify(prompt)}&&!!a?.textContent.includes(${JSON.stringify(expected)})&&!document.querySelector('.board-ai-chat-pending')})()`,"Assistant did not complete "+prompt);
    };
    if(width===1440){
      await send("создай текст: LEKTRUS_RELEASE_SMOKE","Создал текстовый объект и выделил");
      await send("найди LEKTRUS_RELEASE_SMOKE","Нашёл 1 элемент и выделил");
      assert.equal(await evalJs("[...document.querySelectorAll('.board-object.object-text')].some(item=>item.innerText.includes('LEKTRUS_RELEASE_SMOKE'))"),true,"Original release smoke: assistant-created text must appear on the board");
    }
    if(width===1440){
      await send("Создай список: 1+2; 2x + 3 = 11","Создал");
      await send("Реши вторую задачу","Ответ: x = 4");
      await send("Поясни шаг 1","Почему:");
    }
    const studyBefore=await evalJs("document.querySelectorAll('.board-object').length");
    await send("Реши 2x + 3 = 11","x = 4");
    await send("Поясни шаг 1","Почему:");
    await send("Подскажи, как решить 2x + 3 = 11","Подсказка (без ответа)");
    await send("Мой ответ: 4","Верно!");
    await send("Объясни правило -тся и -ться","учится");
    await send("Найди силу тока: напряжение 12 В, сопротивление 4 Ом.","I = 3 А");
    await send("Вычисли молярную массу NaCl","58,5 г/моль");
    assert.equal(await evalJs("document.querySelectorAll('.board-object').length"),studyBefore,"Academic dialogue must not create objects");
    await send("Сводка доски","На доске");
    await checkGeometry(width,height);
    if(process.env.AI_UX_SCREENSHOTS){
      const image=await call("Page.captureScreenshot",{format:"png"});
      await writeFile(path.join(process.env.AI_UX_SCREENSHOTS,`assistant-${width}x${height}.png`),Buffer.from(image.data,"base64"));
    }
    await click('.board-ai-panel>header button[aria-label="Закрыть"]');
  }
  console.log("Assistant real /board route passed desktop and mobile narrow/landscape/keyboard layouts.");
  if(!process.argv.includes("--preview"))process.exitCode=0;
  else {
    await call("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
    const visible=await evalJs("document.querySelector('.toolbar-ai-button')?.getBoundingClientRect().width>0");
    if(visible)await click(".toolbar-ai-button");else{await click(".mobile-tools-more");await click('.mobile-tools-sheet button[aria-label="AI-помощник"]')}
    const compose=".board-ai-chat-compose input";
    const beforeCount=await evalJs("document.querySelectorAll('.board-object').length");
    await input(compose,"Подготовь 3 задания по математике на дроби для 5 класса");
    await click(".board-ai-chat-compose button");
    await wait("!!document.querySelector('.board-ai-draft')","Natural assistant request did not open an editable draft");
    assert.equal(await evalJs("document.querySelectorAll('.board-object').length"),beforeCount,"Natural request must not insert into shared board automatically");
    await click('.board-ai-draft-actions .secondary');
    await wait("!document.querySelector('.board-ai-draft')","Natural draft cancellation failed");
    await input('.board-ai-field input',"5 задач по математике, дроби, 5 класс");
    await click('.board-ai-assignment-body>footer button.secondary');
    await wait("!!document.querySelector('.board-ai-draft')","Generation did not show editable draft");
    await checkGeometry(390,844);
    const draftSelector=".board-ai-draft-items textarea";
    const boardHasNewItem=async()=>await evalJs('document.querySelector(\"section.board\")?.innerText.includes(\"Проверенная задача для теста\")');
    assert.ok(await evalJs("document.querySelectorAll('.board-ai-draft-items textarea').length>=5"));
    assert.equal(await evalJs("document.querySelector('.board-ai-draft-answer-toggle input').checked"),false);
    await input(draftSelector,"");
    assert.equal(await evalJs("document.querySelector('.board-ai-draft-actions button.primary').disabled"),true);
    await input(draftSelector,"Проверенная задача для теста");
    assert.equal(await boardHasNewItem(),false,"Draft appeared on the board before confirmation");
    assert.equal(await evalJs("document.querySelector('.board-ai-draft-actions button.primary').disabled"),false);
    await click(".board-ai-draft-key summary");
    assert.equal(await evalJs("document.querySelector('.board-ai-draft-key').open"),true);
    await click(".board-ai-draft-answer-toggle input");
    assert.ok((await evalJs("document.querySelector('.board-ai-draft-warning').innerText")).includes("ученики"));
    await click(".board-ai-draft-answer-toggle input");
    if(process.env.AI_UX_SCREENSHOTS){
      const image=await call("Page.captureScreenshot",{format:"png"});
      await writeFile(path.join(process.env.AI_UX_SCREENSHOTS,"draft-mobile.png"),Buffer.from(image.data,"base64"));
    }
    await click(".board-ai-draft-actions .secondary");
    await wait("!document.querySelector('.board-ai-draft')","Discard did not clear draft");
    assert.equal(await boardHasNewItem(),false,"Discard changed board");
    await click('.board-ai-assignment-body>footer button.secondary');
    await wait("!!document.querySelector('.board-ai-draft')","Generation after discard failed");
    await input(draftSelector,"Проверенная задача для теста");
    await click(".board-ai-draft-actions .primary");
    await wait("!document.querySelector('.board-ai-panel')","Insert did not close dialog");
    await wait('document.querySelector("section.board")?.innerText.includes("Проверенная задача для теста")',"Edited text absent from board");
    assert.ok(!(await evalJs('document.querySelector("section.board")?.innerText')).includes("Ответ:"));
    console.log("Preview on real /board: no early mutation, edit/empty validation, private key by default, answer exposure warning, discard and explicit insertion passed.");
  }
}finally{socket?.close();chrome?.kill();await server.close();if(profile)await rm(profile,{recursive:true,force:true}).catch(()=>{})}
