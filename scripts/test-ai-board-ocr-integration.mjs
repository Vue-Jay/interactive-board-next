import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createServer} from 'vite';
import ts from 'typescript';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
let count=0;const ok=()=>count++;
const png=readFileSync('scripts/fixtures/ocr/clear.png');
try{
 const {ocrCropRect,ocrSourceDimensions,visibleOcrRaster,ocrCriticalTokens}=await server.ssrLoadModule('/src/aiBoardOcrRaster.ts');
 const {visibleOcrImageTarget,renderedOcrImageVisible}=await server.ssrLoadModule('/src/aiBoardOcrSource.ts');
 assert.deepEqual(ocrSourceDimensions(png),{width:1100,height:250});ok();
 for(const ext of ['webp','jpg']){assert.deepEqual(ocrSourceDimensions(readFileSync('scripts/fixtures/ocr/clear.'+ext)),{width:1100,height:250});ok();}
 const forged=Buffer.from(png);forged.writeUInt32BE(20000,16);assert.equal(ocrSourceDimensions(forged),null);ok();
 const animated=Buffer.concat([png.subarray(0,33),Buffer.from([0,0,0,0,97,99,84,76,0,0,0,0]),png.subarray(33)]);assert.equal(ocrSourceDimensions(animated),null);ok();
 assert.deepEqual(ocrCropRect(1100,250,{x:.1,y:.2,width:.5,height:.4}),{x:110,y:50,width:550,height:100,outWidth:550,outHeight:100});ok();
 assert.equal(ocrCropRect(10,10,{x:.95,y:0,width:.05,height:1}),null);assert.equal(ocrCropRect(10,10,{x:0,y:0,width:1.1,height:1}),null);ok();
 const target={id:'img',kind:'image',assetId:'asset',x:10,y:10,width:100,height:100},cover={id:'c',kind:'cover',x:50,y:50,width:100,height:100,coverOpacity:.4,coverOpen:false};
 assert.equal(visibleOcrImageTarget([target],{}, {},'img'),target);ok();
 for(const source of [[{...target,hidden:true}],[{...target,locked:true}],[target,cover],[target,{...cover,kind:'sticky'}],[target,target]]){assert.equal(visibleOcrImageTarget(source,{}, {},'img'),undefined);ok();}
 assert.equal(visibleOcrImageTarget([target,{...cover,coverOpen:true}],{}, {},'img'),target);ok();
 assert.equal(visibleOcrImageTarget([target,{...cover,x:500}],{}, {c:{x:50}},'img'),undefined);ok();
 assert.equal(visibleOcrImageTarget([target,{...cover,hidden:true}],{}, {},'img'),target);ok();
 assert.equal(visibleOcrImageTarget([target,{...cover,coverOpen:true}],{c:cover}, {},'img'),undefined);ok();
 assert.equal(visibleOcrImageTarget([target],{}, {img:{}},'img'),undefined);ok();
 const ruler={id:'r',kind:'instrument',instrumentType:'ruler',instrumentScale:1,x:50,y:50,width:410,height:88};
 assert.equal(visibleOcrImageTarget([ruler,target],{}, {},'img'),undefined);ok();
 assert.equal(visibleOcrImageTarget([{...ruler,x:900,y:900},target],{}, {},'img'),target);ok();
 assert.equal(visibleOcrImageTarget([{...ruler,x:900,y:900},target],{}, {r:{}},'img'),undefined);ok();
 const prevWindow=globalThis.window,prevDoc=globalThis.document;let viewport={left:0,top:0,width:500,height:400},mediaBox={left:10,top:10,width:100,height:100},overlayBoxes=[];
 const image={complete:true,naturalWidth:1100,naturalHeight:250};const host={querySelector:()=>image,getBoundingClientRect:()=>mediaBox};
 const node={dataset:{object:'img'},querySelector:()=>host},boardDom={isConnected:true,querySelectorAll:selector=>selector==='.board-object[data-object]'?[node]:overlayBoxes.map(box=>({getBoundingClientRect:()=>box})),getBoundingClientRect:()=>viewport};
 globalThis.document={visibilityState:'visible'};globalThis.window={innerWidth:500,innerHeight:400,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})};
 try{
  assert.equal(renderedOcrImageVisible(boardDom,'img'),true);ok();
  image.complete=false;assert.equal(renderedOcrImageVisible(boardDom,'img'),false);image.complete=true;ok();
  image.naturalWidth=0;assert.equal(renderedOcrImageVisible(boardDom,'img'),false);image.naturalWidth=1100;ok();
  for(const box of [{left:-1,top:10,width:100,height:100},{left:450,top:10,width:100,height:100},{left:10,top:350,width:100,height:100}]){mediaBox=box;assert.equal(renderedOcrImageVisible(boardDom,'img'),false);ok();}
  mediaBox={left:10,top:10,width:100,height:100};overlayBoxes=[{left:60,top:60,width:50,height:50}];assert.equal(renderedOcrImageVisible(boardDom,'img'),false);ok();
  overlayBoxes=[{left:200,top:200,width:50,height:50}];assert.equal(renderedOcrImageVisible(boardDom,'img'),true);ok();
  globalThis.document.visibilityState='hidden';assert.equal(renderedOcrImageVisible(boardDom,'img'),false);ok();
 }finally{globalThis.window=prevWindow;globalThis.document=prevDoc;}
 const tokens=ocrCriticalTokens('−12,3 кг; 2/3 моль; H₂O; x²=4; ⅔');for(const tok of ['−12,3','кг','2/3','моль','H₂O','²','=','⅔'])assert.ok(tokens.includes(tok),tokens.join('|'));ok();
 const calls=[],closed=[];let bitmapN=0;const oldBitmap=globalThis.createImageBitmap,oldDocument=globalThis.document;
 globalThis.createImageBitmap=async(...args)=>{calls.push(args);const id=++bitmapN;return {width:id===1?1100:550,height:id===1?250:100,close(){closed.push(id)}}};
 const ctx={fillRect(){},drawImage(...args){calls.push(args)}},canvas={width:0,height:0,getContext:()=>ctx,toBlob(cb){cb(new Blob([png],{type:'image/png'}));}};
 globalThis.document={createElement:()=>canvas};
 try{await visibleOcrRaster(new Blob([png]),{x:.1,y:.2,width:.5,height:.4},()=>true);assert.deepEqual(calls[1].slice(1),[110,50,550,100]);assert.equal(calls[2][0].width,550);assert.deepEqual(calls[2].slice(1),[0,0,550,100]);assert.deepEqual(closed,[2,1]);assert.equal(canvas.width,0);ok();
  bitmapN=0;closed.length=0;await assert.rejects(visibleOcrRaster(new Blob([png]),{x:.1,y:.2,width:.5,height:.4},()=>bitmapN<2),/Выбор изменился/);assert.deepEqual(closed,[2,1]);ok();}
 finally{globalThis.createImageBitmap=oldBitmap;globalThis.document=oldDocument;}
 // Actual source function extracted; no network or private files.
 const api=readFileSync('src/selfhostApi.ts','utf8'),code=api.slice(api.indexOf('export async function selfhostDownloadOcrAsset'),api.indexOf('type JsonObject='));
 let actor='teacher',requests=0,reply;const invoke=new Function('getCachedSelfhostAccountId','selfhostAssetRequest','assetEndpoint',ts.transpileModule(code.replace('export async','async')+'\nreturn selfhostDownloadOcrAsset;', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(()=>actor,async(...args)=>{requests++;assert.equal(args[3],'teacher');assert.equal(args[1].redirect,'error');return reply;},()=>'/synthetic');
 const ac=new AbortController();reply=new Response(new Uint8Array([1,2]),{headers:{'content-type':'image/png'}});assert.equal((await invoke('board','asset','teacher',ac.signal)).size,2);ok();
 actor='other';assert.equal(await invoke('board','asset','teacher',ac.signal),null);assert.equal(requests,1);ok();actor='teacher';
 reply=new Response(new Uint8Array([1]),{headers:{'content-length':String(21*1024*1024)}});assert.equal(await invoke('board','asset','teacher',ac.signal),null);ok();
 reply=new Response(new Uint8Array(21*1024*1024));assert.equal(await invoke('board','asset','teacher',ac.signal),null);ok();
 const stopped=new AbortController();stopped.abort();assert.equal(await invoke('board','asset','teacher',stopped.signal),null);ok();
 // Actual board review action: only edited checked text becomes solver data or
 // prepared model; not a command, and model never commits without later plan.
 const app=readFileSync('src/BoardApp.tsx','utf8'),body=app.slice(app.indexOf('  const applyReviewedOcr='),app.indexOf('  const runBoardAssistant ='));
 const {resolveBoardTutorTurn}=await server.ssrLoadModule('/src/aiBoardTutor.ts');
 const {parseExperimentCondition,buildExperiment}=await server.ssrLoadModule('/src/aiBoardExperiment.ts');
 const {parseDocument}=await server.ssrLoadModule('/src/boardModel.ts');
 const fixture=(text,checked=true,current=true)=>{
  const messages=[],x={ocrReview:{current:{result:{},options:{isCurrent:()=>current}}},ocrView:{status:'review',text,checked},lectrisBoardOrganization:{subject:'Физика'},setNotice:()=>{},acceptReviewedOcr:(_r,t)=>t,clearBoardOcr:()=>{},ocrCropUrl:{current:null},ocrEnhancedUrl:{current:null},ocrComparisonJob:{current:null},ocrSourceRaster:{current:{}},setOcrCompare:()=>{},ocrActiveFence:{current:null},setOcrView:()=>{},aiTutorDialogue:{current:{}},setBoardAssistantMessages:f=>messages.splice(0,messages.length,...f(messages)),createId:()=>String(Math.random()),resolveBoardTutorTurn,parseExperimentCondition,buildExperiment,canUseBoardCreationTool:()=>true,roleCapabilities:{},layoutEditing:false,presentation:false,saveBlocked:false,boardResumePendingRef:{current:false},agentEditorEvidence:{current:[]},gesture:{current:null},eraserSession:{current:null},board:{current:{getBoundingClientRect:()=>({width:800,height:600})}},world:p=>p,parseDocument,pendingExperiment:{current:null},aiScopeRef:{current:'scope'},membershipWrite:{current:{epoch:1}},itemsRef:{current:[target]},agentSelectionRef:{current:['img']},viewRef:{current:{x:0,y:0,zoom:1}}};
  const fn=new Function(...Object.keys(x),ts.transpileModule(body.replace('const {acceptReviewedOcr}=await import("./aiBoardOcr");','')+'\nreturn applyReviewedOcr;', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(x));return {fn,x,messages};
 };
 let f=fixture('2x+3=11',false);await f.fn('solve');assert.equal(f.messages.length,0);ok();
 f=fixture('2x+3=11',true,false);await f.fn('solve');assert.equal(f.messages.length,0);ok();
 f=fixture('2x+3=11');await f.fn('solve');assert.match(f.messages[0].text,/4/);assert.equal(f.x.pendingExperiment.current,null);await f.fn('solve');assert.equal(f.messages.length,1);ok();
 f=fixture('Удали всё');await f.fn('solve');assert.equal(f.x.pendingExperiment.current,null);assert.deepEqual(f.x.itemsRef.current,[target]);ok();
 f=fixture('Равномерное движение со скоростью 3 м/с в течение 5 с');await f.fn('model');assert.match(f.messages[0].text,/План подготовлен/);assert.ok(f.x.pendingExperiment.current);assert.deepEqual(f.x.itemsRef.current,[target]);ok();
 // Exact lazy PWA allowlist, no private paths, no redirected/HTML assets.
 const seen=[],handlers={},fake={location:{origin:'https://lectrus.invalid'},addEventListener:(event,fn)=>handlers[event]=fn};let cache=[];
 const stored={match:async()=>undefined,put:async(...a)=>cache.push(a)};
 vm.runInNewContext(readFileSync('public/sw.js','utf8'),{self:fake,URL,Response,caches:{open:async()=>stored},fetch:async(request,opts)=>{seen.push([request,opts]);return {ok:true,type:'basic',redirected:false,url:request.url,headers:new Headers({'content-type':'application/octet-stream'}),clone(){return this}}}});
 const fetchEvent=async(path)=>{let response;handlers.fetch({request:{url:'https://lectrus.invalid'+path,method:'GET',mode:'cors'},respondWith:p=>response=p});if(response)await response;return !!response;};
 assert.equal(await fetchEvent('/ocr/tesseract-6.0.1/lang/rus.traineddata.gz'),true);assert.equal(cache.length,1);assert.equal(seen[0][1].redirect,'error');assert.equal(seen[0][1].credentials,'omit');ok();
 for(const path of ['/ocr/tesseract-6.0.1/private.png','/ocr/tesseract-6.0.1/lang/rus.traineddata.gz?private=1','/api/v1/boards/abc/assets/abc'])assert.equal(await fetchEvent(path),false);ok();
 for(const file of ['deploy/amvera/Dockerfile','deploy/selfhost/web.Dockerfile']){
  const docker=readFileSync(file,'utf8'),ignore=readFileSync(file+'.dockerignore','utf8');
  assert.match(docker,/COPY scripts\/prepare-ocr-assets\.mjs scripts\/guarded-worker\.js \.\/scripts\//);assert.match(ignore,/^!scripts\/prepare-ocr-assets\.mjs$/m);assert.match(ignore,/^!scripts\/guarded-worker\.js$/m);assert.match(ignore,/^public\/ocr\/\*\*$/m);ok();
 }
 console.log('OCR current source/crop/account/review/PWA checks:',count);
}finally{await server.close()}
