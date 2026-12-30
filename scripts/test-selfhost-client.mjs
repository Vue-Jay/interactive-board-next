// Browser-facing self-hosted client contract, with mocked HTTPS and WS only.
// The production Supabase session and main routes are deliberately untouched.
import assert from "node:assert/strict";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";

// Registration must confirm the password before sending credentials to the API.
const registrationForm=readFileSync(new URL("../src/AuthScreen.tsx",import.meta.url),"utf8");
assert.match(registrationForm,/Повторите пароль/);
assert.match(registrationForm,/password!==passwordConfirmation/);
assert.match(registrationForm,/mode==="register"&&!awaitingConfirmation&&password!==passwordConfirmation/);
assert.match(registrationForm,/auth-shell-register/);
const registrationStyles=readFileSync(new URL("../src/lektrusAuthLayout.css",import.meta.url),"utf8");
const appSource=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
assert.match(appSource,/const cached=isSelfhostBackendEnabled\(\)\?getCachedCurrentUser\(\):null;\s*setAuthUser\(cached\);setAuthReady\(true\);\s*if\(cached\)retrySession\(cached.id\)/,
  "A temporary session restore failure must not discard the saved account");
assert.match(registrationStyles,/\.auth-shell-register \.auth-card/);
assert.match(registrationStyles,/grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
assert.match(registrationStyles,/@media \(min-width: 760px\)/);
assert.match(registrationStyles,/\.auth-shell-register \.auth-form > \.auth-field/);
assert.match(registrationStyles,/\.auth-shell-register \.auth-form > \.auth-submit/);

async function loadSelfhost(enabled, platform="web", timerHooks={setTimeout,clearTimeout}) {
  let source=readFileSync(new URL("../src/selfhostApi.ts",import.meta.url),"utf8");
  source=source
    .replaceAll("import.meta.env.VITE_LEKTRUS_BACKEND",JSON.stringify(enabled?"selfhost":""))
    .replaceAll("import.meta.env.VITE_LEKTRUS_API_ORIGIN",JSON.stringify("https://pilot.lektrus.example"))
    .replaceAll("import.meta.env.DEV","false")
    .replaceAll("import.meta.env.VITE_LEKTRUS_JOURNAL_BUILD",JSON.stringify("journal-test-build"));
  const compiled=ts.transpileModule(source,{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const data=new Map([["lesson-board.supabase.session.v1","production-must-remain"]]);
  const record=[];
  let expires=900,refreshes=0,documentVersion=3,documentFailures=0,healthStatus=200,healthBody={ok:true,service:'lektrus-selfhost'};
  let refreshStatus=200,rotations=0,activeRefresh="refresh-first",rejectOldAccess=false,transientRefresh401=false;
  let refreshGate=null;
  let boardAccess=200,boardResponseOverride=null,writeAckOverride=null,journalStatus=200,combinedEntry=true;
  let lockTail=Promise.resolve();
  const locks={request(_name,callback){
    const result=lockTail.then(callback);lockTail=result.catch(()=>{});return result;
  }};
  const nativeBoardId="00000000-0000-4000-8000-000000000004";
  let nativeDoc=null,nativeVersion=0,nativeDelta=null,brokenChain=false;let pointCapability=false;
  let mockHttpRebase=false,mockHttpCovered=false,nativeWriteReplyGate=null,nativeReadGate=null,nextNativeWriteStatus=null;
  let capturedReadGate=null,entryRole="owner";
  const nativeComment={id:"comment-root",board_id:nativeBoardId,
    author_id:"00000000-0000-4000-8000-000000000001",author_name:"Учитель",
    parent_id:null,body:"Проверьте решение",resolved:false,
    created_at:"2026-11-14T10:00:00Z",updated_at:"2026-11-14T10:00:00Z"};
  const user={
    id:"00000000-0000-4000-8000-000000000001",
    email:"teacher@example.test",user_metadata:{display_name:"Учитель"},
    account_role:"teacher",teacher_status:"approved",is_admin:false,
  };
  const sessionStorage={
    getItem(key){return data.get(key)??null},
    setItem(key,value){data.set(key,String(value))},
    removeItem(key){data.delete(key)},
  };
  const fetch=async(input,options)=>{
    const u=new URL(String(input));
    assert.equal(u.origin,"https://pilot.lektrus.example");
    assert.ok(u.pathname.startsWith("/api/v1/"));
    assert.equal(options.credentials,"omit");
    const headers=new Headers(options.headers);
    record.push({path:u.pathname,method:options.method||"GET",
      bearer:headers.get("Authorization"),
      query:u.search,redirect:options.redirect,
      body:typeof options.body==="string"?JSON.parse(options.body):
        options.body instanceof Blob?{size:options.body.size,type:options.body.type}:null});
    const ok=(value,status=200)=>Response.json(value,{status});
    if(u.pathname==="/api/v1/health"){
      assert.equal(headers.get("Authorization"),null);
      return ok(healthBody,healthStatus);
    }
    if(u.pathname==="/api/v1/auth/login"){
      assert.equal(headers.get("Authorization"),null);
      return ok({access_token:"token-first",refresh_token:"refresh-first",expires_in:expires,user});
    }
    if(u.pathname==="/api/v1/auth/refresh"){
      refreshes++;
      if(refreshGate)await refreshGate;
      if(transientRefresh401){transientRefresh401=false;return ok({detail:"Update in progress"},401);}
      if(refreshStatus!==200)return ok({detail:"Session service unavailable"},refreshStatus);
      if(JSON.parse(options.body).refresh_token!==activeRefresh)return ok({detail:"Already rotated"},401);
      const suffix=++rotations===1?"":"-"+rotations;
      activeRefresh="refresh-refreshed"+suffix;
      return ok({access_token:"token-refreshed"+suffix,refresh_token:activeRefresh,expires_in:900,user});
    }
    if(u.pathname==="/api/v1/admin/users/student-1"&&options.method==="DELETE"){
      assert.deepEqual(JSON.parse(options.body),{email:"student@example.test"});
      return ok({ok:true,files_pending:0});
    }
    if(u.pathname==="/api/v1/admin/feedback-mail/test"&&options.method==="POST"){
      const body=JSON.parse(options.body);
      assert.deepEqual(body,{email:"recipient@example.test",kinds:["password_reset","reply"]});
      return ok({email:body.email,results:[{kind:"password_reset",status:"sent"},{kind:"reply",status:"failed"}]});
    }
    if(u.pathname==="/api/v1/auth/me"){
      if(!headers.get("Authorization")?.startsWith("Bearer "))return ok({detail:"Unauthorized"},401);
      return ok(user);
    }
    if(u.pathname==="/api/v1/auth/logout")return new Response(null,{status:200});
    if(u.pathname==="/api/v1/boards"&&options.method==="POST"){
      const body=JSON.parse(options.body);
      if(body.is_pilot===false){
        assert.equal(body.title,"Нативная доска");
        return ok({id:nativeBoardId,role:"owner",title:body.title});
      }
      assert.deepEqual(body,{title:"Тест",is_pilot:true});
      return ok({id:"board-1",role:"owner",title:"Тест"});
    }
    // Hold actual request boundaries without changing auth/session behavior.
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`){
      const writing=options.method==="PUT"||options.method==="PATCH";
      if(writing&&nextNativeWriteStatus!==null){
        const status=nextNativeWriteStatus;nextNativeWriteStatus=null;
        if(nativeWriteReplyGate)await nativeWriteReplyGate;
        return ok({detail:"Test write rejected"},status);
      }
      if(!writing&&nativeReadGate)await nativeReadGate;
    }
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`&&options.method==="PUT"){
      const body=JSON.parse(options.body);
      assert.equal(body.expected_version,nativeVersion);
      nativeDoc=body.document;nativeVersion++;nativeDelta=null;
      if(nativeWriteReplyGate)await nativeWriteReplyGate;
      return ok({board_id:nativeBoardId,version:nativeVersion,document:body.document,
        updated_by:user.id,updated_at:"2026-11-14T10:00:00Z"});
    }
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`&&options.method==="PATCH"){
      const body=JSON.parse(options.body);
      if(mockHttpCovered&&body.expected_version===nativeVersion-1&&u.searchParams.get("covered_erase_ack")==="true")
        return ok({version:nativeVersion,rebased:true,covered_roots:["old"]});
      const rebased=mockHttpRebase&&body.expected_version===nativeVersion-1&&u.searchParams.get("disjoint_ink_rebase")==="true";
      if(!rebased)assert.equal(body.expected_version,nativeVersion);
      nativeDoc=JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(nativeDoc,body.delta)));
      nativeDelta=body.delta;nativeVersion++;
      if(nativeWriteReplyGate)await nativeWriteReplyGate;
      return ok({version:nativeVersion,...(rebased?{rebased:true}:{})});
    }
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`&&capturedReadGate){
      const release=capturedReadGate;capturedReadGate=null;
      const snapshot=JSON.parse(JSON.stringify({board_id:nativeBoardId,version:nativeVersion,document:nativeDoc}));
      await release;return ok(snapshot);
    }
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`&&u.searchParams.get("since_version")===String(nativeVersion))
      return ok({board_id:nativeBoardId,version:nativeVersion,base_version:nativeVersion,document:null,patches:[],updated_by:user.id,updated_at:"2026-11-14T10:00:00Z"});
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`&&u.searchParams.get("since_version")===String(nativeVersion-1)&&nativeDelta)
      return ok({board_id:nativeBoardId,document:null,version:nativeVersion,base_version:nativeVersion-1,
        patches:brokenChain?[{items:{order:[]}}]:[nativeDelta],updated_by:user.id,updated_at:"2026-11-14T10:00:00Z"});
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/document`)
      return ok({board_id:nativeBoardId,version:nativeVersion,document:nativeDoc,
        ...(u.searchParams.get("include_board")==="true"?{board:{id:nativeBoardId,title:"Нативная доска",owner_id:user.id,
          created_at:"2026-11-14T10:00:00Z",updated_at:"2026-11-14T10:00:00Z",role:entryRole,
          participant_role:entryRole==="viewer"?"observer":entryRole==="editor"?"student":"owner",plan_read_only:false},
          ...(u.searchParams.get("entry_protocol")==="true"?{writer_admission:{state:"legacy",epoch:0,version:nativeVersion}}:{})}:{}),
        ...(pointCapability?{ink_point_deltas:true}:{}),updated_by:user.id,updated_at:"2026-11-14T10:00:00Z"});
    const assetBase=`/api/v1/boards/${nativeBoardId}/assets/`;
    if(u.pathname===assetBase+"asset_1"&&options.method==="HEAD")
      return new Response(null,{status:200});
    if(u.pathname===assetBase+"missing"&&options.method==="HEAD")
      return new Response(null,{status:404});
    if(u.pathname===assetBase+"asset_1"&&options.method==="POST"){
      assert.equal(headers.get("Content-Type"),"image/png");
      assert.equal(options.body instanceof Blob,true);
      return ok({name:nativeBoardId+"/asset_1"},201);
    }
    if(u.pathname===assetBase+"asset_1"&&options.method==="GET")
      return new Response(new Blob(["stored asset"],{type:"image/png"}),{
        status:200,headers:{"Content-Type":"image/png"},
      });
    if(u.pathname==="/api/v1/students")return ok([{
      user_id:"student-1",name:"Ученик",email:"student@example.test",
      board_ids:[nativeBoardId],board_titles:["Нативная доска"],last_board_at:"2026-11-14T10:00:00Z",
      note:"Заметка",tags:["математика"],
    }]);
    if(u.pathname==="/api/v1/students/student-1/profile"&&options.method==="PUT"){
      assert.equal(JSON.parse(options.body).note,"Новая заметка");return ok({ok:true});
    }
    if(u.pathname==="/api/v1/students/student-1/sessions")return ok([{
      id:"session-1",student_id:"student-1",board_id:nativeBoardId,
      board_title:"Нативная доска",date:"2026-11-14T10:00:00Z",
      duration_minutes:45,topic:"Алгебра",homework:"№ 5",result:"Готово",
    }]);
    if(u.pathname==="/api/v1/student-sessions/session-1"&&options.method==="PUT"){
      assert.equal(JSON.parse(options.body).duration_minutes,45);return ok({ok:true});
    }
    if(u.pathname==="/api/v1/student-sessions/session-1"&&options.method==="DELETE")return new Response(null,{status:204});
    if(u.pathname==="/api/v1/assignments"&&(options.method||"GET")==="GET")return ok([]);
    if(u.pathname==="/api/v1/assignments"&&options.method==="POST"){
      assert.equal(JSON.parse(options.body).student_id,"student-1");return ok({ok:true,id:"assignment-1"},201);
    }
    if(u.pathname==="/api/v1/assignments/assignment-1"&&options.method==="DELETE")return new Response(null,{status:204});
    if(u.pathname==="/api/v1/assignments/assignment-1/submit"){
      assert.equal(JSON.parse(options.body).content,"Ответ");return ok({ok:true});
    }
    if(u.pathname==="/api/v1/assignments/assignment-1/review"){
      assert.equal(JSON.parse(options.body).score,9);return ok({ok:true});
    }
    if(u.pathname==="/api/v1/schedule"&&(options.method||"GET")==="GET")return ok([]);
    if(u.pathname==="/api/v1/schedule"&&options.method==="POST"){
      assert.equal(JSON.parse(options.body).items.length,1);return ok({ok:true,created:1},201);
    }
    if(u.pathname==="/api/v1/schedule/schedule-1"&&options.method==="PATCH"){
      assert.equal(JSON.parse(options.body).title,"Новое занятие");return ok({ok:true});
    }
    if(u.pathname==="/api/v1/schedule/schedule-1"&&options.method==="DELETE")return new Response(null,{status:204});
    if(u.pathname==="/api/v1/schedule/schedule-1/start")return ok({ok:true});
    if(u.pathname==="/api/v1/schedule/schedule-1/complete")return ok({ok:true});
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/lessons/active`)return ok(null);
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/lessons`&&options.method==="POST"){
      assert.equal(JSON.parse(options.body).student_id,"student-1");
      return ok({id:"lesson-1",board_id:nativeBoardId,student_id:"student-1",
        student_name:"Ученик",topic:"Тема",started_at:"2026-11-14T10:00:00Z",ended_at:null});
    }
    if(u.pathname==="/api/v1/lessons/lesson-1/finish")return ok({ok:true,minutes:45});
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/comments`){
      if(options.method==="POST"){
        const body=JSON.parse(options.body);
        assert.deepEqual(body,{body:"Ответ ученика",parent_id:"comment-root"});
        return ok({...nativeComment,id:"comment-reply",body:body.body,parent_id:body.parent_id},201);
      }
      return ok([nativeComment]);
    }
    if(u.pathname===`/api/v1/boards/${nativeBoardId}/comment-participants`)
      return ok([{user_id:user.id,display_name:"Учитель"}]);
    if(u.pathname==="/api/v1/comments/comment-root"&&options.method==="PATCH"){
      assert.deepEqual(JSON.parse(options.body),{resolved:true});
      return ok({...nativeComment,resolved:true});
    }
    if(u.pathname==="/api/v1/boards"){
      if(rejectOldAccess&&headers.get("Authorization")==="Bearer token-first")return ok({detail:"Expired"},401);
      return ok([{id:"board-1",title:"Тест",role:"owner"}]);
    }
    const entryBoard={id:"board-1",owner_id:user.id,title:"Тест",role:"owner",participant_role:"owner",plan_read_only:false,
      created_at:"2026-11-14T10:00:00Z",updated_at:"2026-11-14T10:00:00Z"};
    if(u.pathname==="/api/v1/boards/board-1")return ok(entryBoard);
    if(u.pathname==="/api/v1/boards/board-2/document")
      return ok({board_id:"board-2",version:3,document:{pilot_schema:1,items:[],ink:[]}});
    if(u.pathname==="/api/v1/boards/board-1/document"&&options.method==="PUT"){
      assert.equal(u.searchParams.get("version_only"),"true");
      if(JSON.parse(options.body).expected_version!==3)
        return ok({detail:"Версия изменилась."},409);
      return ok(writeAckOverride??{version:4});
    }
    if(u.pathname==="/api/v1/boards/board-1/document"){
      if(boardAccess!==200)return ok({detail:"Board temporarily unavailable"},boardAccess);
      if(u.searchParams.get("version_only")==="true")return ok({version:documentVersion});
      if(boardResponseOverride)return ok(boardResponseOverride);
      if(documentFailures>0){
        documentFailures--;
        return ok({detail:"Temporary error"},503);
      }
      return ok({board_id:"board-1",version:documentVersion,document:{pilot_schema:1,items:[],ink:[],note:"hi"},
        ...(combinedEntry&&u.searchParams.get("include_board")==="true"?{board:entryBoard}:{})});
    }
    if(u.pathname==="/api/v1/boards/board-1/pilot/ink"&&options.method==="POST"){
      assert.equal(options.body!==undefined,true);
      assert.equal(JSON.parse(options.body).stroke_id,"stroke_test");
      return ok({operation_id:"00000000-0000-4000-8000-000000000501",
        stroke_id:"stroke_test",version:5,duplicate:false},201);
    }
    if(u.pathname==="/api/v1/boards/board-1/pilot/ink/undo"&&options.method==="POST")
      return ok({operation_id:"00000000-0000-4000-8000-000000000502",
        stroke_id:"stroke_test",version:6,duplicate:false});
    if(u.pathname==="/api/v1/boards/board-1/pilot/history")
      return ok([{operation_id:"00000000-0000-4000-8000-000000000501",
        actor_id:user.id,type:"ink_append",stroke_id:"stroke_test",version:5}]);
    if(u.pathname==="/api/v1/boards/board-1/pilot/objects"&&options.method==="POST"){
      const body=JSON.parse(options.body);
      assert.equal(body.object_id,"rect_1");
      assert.equal(body.kind,"pilot_rect");
      return ok({operation_id:body.operation_id,object_id:body.object_id,
        object_revision:1,version:7,duplicate:false},201);
    }
    if(u.pathname==="/api/v1/boards/board-1/pilot/objects/rect_1/move"&&options.method==="POST"){
      const body=JSON.parse(options.body);
      assert.equal(body.expected_revision,1);
      assert.equal(body.x,240);
      return ok({operation_id:body.operation_id,object_id:"rect_1",
        object_revision:2,version:8,duplicate:false});
    }
    if(u.pathname==="/api/v1/boards/board-1/invitations")return ok({kind:"invite"});
    if(u.pathname==="/api/v1/invitations/claim")return ok({claimed:1});
    if(u.pathname==="/api/v1/auth/signup")return ok({ok:true,message:"email sent"},202);
    if(u.pathname==="/api/v1/auth/verify-email")return ok({access_token:"token-verified",refresh_token:"refresh-verified",expires_in:900,user});
    if(u.pathname.endsWith("/sync-journal"))return ok(journalStatus===200?{ok:true}:{detail:"Diagnostic upload unavailable"},journalStatus);
    throw new Error("Unexpected pilot request "+u.pathname);
  };
  const nativeRequests=[];
  let nativeFailure=null,claimFailure=false,loginFailure=false;
  const bridge={Capacitor:{getPlatform:()=>platform,isPluginAvailable:name=>name==="CapacitorHttp"},CapacitorHttp:{
    async request(options){
      nativeRequests.push(options);
      assert.equal(options.disableRedirects,true);
      assert.equal(options.headers["cache-control"],"no-store");
      if(nativeFailure)throw {code:nativeFailure};
      const pathname=new URL(options.url).pathname;
      if(pathname==="/api/v1/auth/login"&&loginFailure)return loginFailure===429?{status:429,data:{detail:"Слишком много попыток. Попробуйте позже."}}:{status:401,data:{detail:"Неверный email или пароль."}};
      if(pathname==="/api/v1/invitations/claim"&&claimFailure)return {status:503,data:{detail:"Unavailable"}};
      const response=await fetch(options.url,{method:options.method,headers:options.headers,body:options.data,credentials:"omit"});
      const raw=await response.text();
      return {status:response.status,data:raw?JSON.parse(raw):""};
    },
  }};
  const sockets=[];
  class Socket {
    static OPEN=1;
    readyState=0;
    bufferedAmount=0;
    sent=[];
    constructor(url){this.url=url;sockets.push(this)}
    send(value){this.sent.push(JSON.parse(value))}
    close(){this.readyState=3}
    emit(data){this.onmessage?.({data:JSON.stringify(data)})}
    reject(code=4401){this.readyState=3;this.onclose?.({code})}
    open(){this.readyState=1;this.onopen?.()}
  }
  const listeners=new Map();
  const makeContext=(withLocks=true)=>vm.createContext({
    exports:{},require:name=>{if(name==="./boardIdle"){const out={};new Function("exports",ts.transpileModule(readFileSync(new URL("../src/boardIdle.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(out);return out;}assert.equal(name,"@capacitor/core");return bridge;},fetch,URL,Headers,Response,AbortController,DOMException,FormData,TextEncoder,queueMicrotask,
    navigator:{onLine:true,locks:withLocks?locks:undefined},
    document:{hidden:false,visibilityState:"visible",addEventListener(){},removeEventListener(){}},
    WebSocket:Socket,
    localStorage:sessionStorage,sessionStorage,setTimeout:timerHooks.setTimeout,clearTimeout:timerHooks.clearTimeout,setInterval:timerHooks.setInterval??setInterval,clearInterval:timerHooks.clearInterval??clearInterval,Date,
    window:{location:{origin:"https://pilot.lektrus.example"},
      addEventListener(name,fn){listeners.set(name,fn)},
      removeEventListener(name){listeners.delete(name)}},
  });
  const context=makeContext();
  vm.runInContext(compiled,context);
  const api=context.exports;
  const broadcastSource=readFileSync(new URL("../src/boardBroadcast.ts",import.meta.url),"utf8");
  const broadcastContext=vm.createContext({exports:{},require:name=>name==="./selfhostApi"?api:{isRemoteBackendEnabled:()=>false},setTimeout,clearTimeout,Date,Math,Map,crypto:globalThis.crypto});
  vm.runInContext(ts.transpileModule(broadcastSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,broadcastContext);
  return {api,broadcast:broadcastContext.exports,records:record,storage:data,refreshCount:()=>refreshes,sockets,listeners,nav:context.navigator,doc:context.document,sessionStorage,nativeRequests,setHealth:(status,body)=>{healthStatus=status;healthBody=body;},setNativeFailure:value=>{nativeFailure=value;},setClaimFailure:value=>{claimFailure=value;},setLoginFailure:value=>{loginFailure=value;},changeExpires:v=>{expires=v},changeDocument:(v,failures=0)=>{documentVersion=v;documentFailures=failures},
    setJournalStatus:v=>{journalStatus=v},setBoardAccess:v=>{boardAccess=v},setBoardResponse:v=>{boardResponseOverride=v},setWriteAck:v=>{writeAckOverride=v},setCombinedEntry:v=>{combinedEntry=v},
    forkApi:(withLocks=true)=>{const tab=makeContext(withLocks);vm.runInContext(compiled,tab);return tab.exports},
    holdRefresh:()=>{let release;refreshGate=new Promise(resolve=>{release=resolve});return ()=>{refreshGate=null;release();}},
    holdNativeWriteReply:()=>{let release;nativeWriteReplyGate=new Promise(resolve=>{release=resolve});return ()=>{nativeWriteReplyGate=null;release()}},
    holdNativeRead:()=>{let release;nativeReadGate=new Promise(resolve=>{release=resolve});return ()=>{nativeReadGate=null;release()}},
    holdCapturedNativeRead:()=>{let release;capturedReadGate=new Promise(resolve=>{release=resolve});return release},
    setNativeEntryRole:role=>{entryRole=role},
    rejectNextNativeWrite:status=>{nextNativeWriteStatus=status},
    setRefreshStatus:v=>{refreshStatus=v},setTransientRefresh401:()=>{transientRefresh401=true},rejectOldAccess:()=>{rejectOldAccess=true},
    enablePointCapability:()=>{pointCapability=true},enableHttpRebase:()=>{mockHttpRebase=true},enableHttpCovered:()=>{mockHttpCovered=true},remoteNativeEdit:(delta,broken=false)=>{nativeDoc=JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(nativeDoc,delta)));nativeVersion++;nativeDelta=delta;brokenChain=broken}};
}

const disabled=await loadSelfhost(false);
assert.equal(disabled.api.SELFHOST_BACKEND_ENABLED,false);
assert.throws(()=>disabled.api.selfhostOrigin(),/не подключён/);
assert.equal(disabled.storage.get("lesson-board.supabase.session.v1"),"production-must-remain");

const env=await loadSelfhost(true);
const {api,storage,records,sockets}=env;
assert.equal(api.SELFHOST_BACKEND_ENABLED,true);
assert.equal(api.selfhostOrigin(),"https://pilot.lektrus.example");
const session=await api.selfhostLogin(" Teacher@Example.Test ","test-password");
assert.equal(session.user.account_role,"teacher");
assert.equal(api.cachedSelfhostSession().user.id,session.user.id);
assert.equal(storage.get("lesson-board.supabase.session.v1"),"production-must-remain");
assert.equal(records[0].body.email,"teacher@example.test");
assert.equal((await api.selfhostBoards()).length,1);
assert.equal(env.nativeRequests.length,0,"The regular browser must keep its own Fetch transport");
const journalBoard="00000000-0000-4000-8000-000000000004";
api.selfhostLogBoardSync(journalBoard,{event:"object_change",count:1}); // no board session yet
const endJournal=api.selfhostStartBoardJournal(journalBoard,"owner");
api.selfhostLogBoardSync(journalBoard,{event:"revision_waiting",version:8,reason:"gesture"});
api.selfhostLogBoardSync(journalBoard,{event:"revision_deferred",version:8,transport:"socket"});
api.selfhostLogBoardSync(journalBoard,{event:"revision_deferred",version:9,transport:"socket"});
api.selfhostLogBoardSync(journalBoard,{event:"revision_settled",version:9,expected_version:8,elapsed_ms:42});
endJournal();
api.selfhostLogBoardSync(journalBoard,{event:"object_change",count:2}); // late socket callback
await api.selfhostExportBoardSync(journalBoard);
const journalRows=records.find(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").body.events;
assert.deepEqual(journalRows.map(r=>r.event),["session_start","revision_waiting","revision_deferred","revision_settled","session_end"]);
assert.equal(new Set(journalRows.map(r=>r.session_id)).size,1);
assert.deepEqual(journalRows.map(r=>r.sequence),[1,2,3,5,6]);
assert.equal(journalRows[2].first_version,8);assert.equal(journalRows[2].version,9);assert.equal(journalRows[2].sequence_end,4);assert.equal(journalRows[2].event_count,2);
assert.ok(journalRows.every(r=>r.occurred_at_ms>0&&r.build_id==="journal-test-build"&&r.platform==="web"));
assert.equal(records.find(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").redirect,"error","Diagnostic requests cannot follow redirects");
// Both competing reader paths must share a single authoritative request.
// A caller needing a newer revision must not accept an older shared result.
{
  const fresh=await loadSelfhost(true);
  await fresh.api.selfhostLogin("teacher@example.test","test-password");
  fresh.changeDocument(25);
  const start=fresh.records.length;
  const [a,b]=await Promise.all([
    fresh.api.selfhostReadReconcileDocument("board-1",25),
    fresh.api.selfhostReadReconcileDocument("board-1",25),
  ]);
  assert.equal(a.version,25);assert.equal(b.version,25);
  assert.equal(fresh.records.slice(start).filter(r=>r.path.endsWith("/document")&&r.method==="GET").length,1);
  fresh.changeDocument(26);
  assert.equal((await fresh.api.selfhostReadReconcileDocument("board-1",26)).version,26);
  const abort=new AbortController();abort.abort();
  await assert.rejects(fresh.api.selfhostReadReconcileDocument("board-1",26,abort.signal),/cancelled/);
  const end=fresh.api.selfhostStartBoardJournal(journalBoard,"owner");
  for(let i=0;i<96;i++)fresh.api.selfhostLogBoardSync(journalBoard,{event:"save_error",status:409,version:i+1,conflict_source:"known_peer_revision"});
  fresh.listeners.get("offline")();
  fresh.listeners.get("online")();
  end();
  await fresh.api.selfhostExportBoardSync(journalBoard);
  const events=fresh.records.filter(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").flatMap(r=>r.body.events);
  assert.equal(events.filter(r=>r.event==="save_error").length,96);
  assert.equal(events.filter(r=>r.event==="network_offline").length,1);
  assert.equal(events.filter(r=>r.event==="network_online").length,1);
  assert.equal(events.length,100);
  assert.equal(fresh.records.filter(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").length,1);
  console.log("Concurrent revision recovery: one GET; 100 diagnostic rows and offline/online retained in one bounded batch");
}



// Simulate the actual Android HTTP bridge, checking the transport boundary,
// HTTP statuses, signed-in requests, cancellation, and no accidental retries.
const android=await loadSelfhost(true,"android");
android.setLoginFailure(true);
await assert.rejects(android.api.selfhostLogin("fake@example.test","invalid"),e=>e.status===401&&e.message==="Неверный email или пароль.");
assert.equal(android.api.cachedSelfhostSession(),null);
assert.equal(android.nativeRequests.length,1);
assert.equal(android.nativeRequests[0].connectTimeout,30000);
assert.equal(JSON.parse(android.nativeRequests[0].data).email,"fake@example.test");
android.setLoginFailure(429);
await assert.rejects(android.api.selfhostLogin("fake@example.test","invalid"),e=>e.status===429&&e.message==="Слишком много попыток. Попробуйте позже.");
assert.equal(android.nativeRequests.length,2,"Rate-limited login must not be automatically replayed");
assert.equal(android.api.cachedSelfhostSession(),null);
android.setLoginFailure(false);
const authSource=readFileSync(new URL("../src/authStore.ts",import.meta.url),"utf8");
const authContext=vm.createContext({exports:{},require:name=>name==="./selfhostApi"?android.api:{},localStorage:android.sessionStorage});
vm.runInContext(ts.transpileModule(authSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,authContext);
android.setClaimFailure(true);
const androidUser=await authContext.exports.loginUser({email:"teacher@example.test",password:"test-password"});
assert.equal(androidUser.id,android.api.cachedSelfhostSession().user.id,"Claim failure must not fail a completed login");
assert.equal(android.nativeRequests.at(-1).connectTimeout,5000);
android.setClaimFailure(false);
await authContext.exports.retrySelfhostInvitations(androidUser.id);
assert.equal(android.nativeRequests.at(-1).headers.authorization,"Bearer token-first");
assert.equal((await android.api.selfhostBoards()).length,1);
const nativeCount=android.nativeRequests.length;
await android.api.selfhostAssetExists("00000000-0000-4000-8000-000000000004","missing");
assert.equal(android.nativeRequests.length,nativeCount,"Binary asset requests must not use the JSON bridge");
android.setNativeFailure("UnknownHostException");
const attempts=android.nativeRequests.length;
const webFallbacks=android.records.length;
await assert.rejects(android.api.selfhostLogin("fake@example.test","invalid"),/DNS/);
assert.equal(android.nativeRequests.length,attempts+1,"Do not replay authentication on network failure");
assert.equal(android.records.length,webFallbacks,"Do not fall back to Fetch after native POST may have arrived");
android.setNativeFailure("SSLHandshakeException");
await assert.rejects(android.api.selfhostBoards(),/TLS/);
android.setNativeFailure("SocketTimeoutException");
await assert.rejects(android.api.selfhostBoards(),/вовремя/);
console.log("Android JSON transport: 401, session, invitation recovery, bearer, binary isolation, DNS/TLS/timeout and no replay OK.");
assert.equal((await api.selfhostCreateBoard("Тест",true)).id,"board-1");
assert.equal((await api.selfhostReadDocument("board-1")).version,3);
{
 const from=records.length;
 const entry=await api.selfhostReadBoardEntry("board-1");
 assert.equal(entry.board.role,"owner");
 assert.equal(entry.document.version,3);
 assert.deepEqual(records.slice(from).map(r=>r.path),["/api/v1/boards/board-1/document"]);
 assert.ok(records[from].query.includes("include_board=true"));
 assert.ok(records[from].query.includes("entry_protocol=true"));
 // Do not fall back, rebase or read metadata when the normal entry receives
 // an incompatible writer state, even with an otherwise valid document.
 for(const writer_admission of [
   {state:"pilot",epoch:1,version:3},{state:"preparing",epoch:0,version:3},
   {state:"legacy",epoch:1,version:3},{state:"legacy",epoch:0,version:4},null
 ]){
   env.setBoardResponse({board_id:"board-1",version:3,document:{items:[]},writer_admission});
   const start=records.length;
   await assert.rejects(api.selfhostReadBoardEntry("board-1"),e=>e.status===409&&e.code==="ink_writer_admission_required");
   assert.equal(records.length,start+1);
 }
 env.setBoardResponse({board_id:"board-1",version:3,document:{items:[]},writer_admission:{state:"legacy",epoch:0,version:3}});
 assert.equal((await api.selfhostReadDocument("board-1",undefined,true,false,true)).version,3);
 assert.ok(records.at(-1).query.includes("entry_protocol=true"));
 env.setBoardResponse(null);
 env.setCombinedEntry(false);
 const legacyStart=records.length;
 assert.equal((await api.selfhostReadBoardEntry("board-1")).board.id,"board-1");
 assert.deepEqual(records.slice(legacyStart).map(r=>r.path),["/api/v1/boards/board-1/document","/api/v1/boards/board-1"]);
 env.setCombinedEntry(true);
 env.setBoardResponse({board_id:"board-1",version:3,document:{items:[]},board:{id:"other",role:"owner"}});
 const malformedStart=records.length;
 await assert.rejects(api.selfhostReadBoardEntry("board-1"),/Invalid board entry/);
 assert.equal(records.length,malformedStart+1,"Malformed combined summary cannot fall back to different board");
 env.setBoardResponse(null);
}
const nativeBoard=await api.selfhostCreateBoard("Нативная доска",false);
const expectedComment={id:"comment-root",board_id:nativeBoard.id,
  author_id:session.user.id,author_name:"Учитель",parent_id:null,
  body:"Проверьте решение",resolved:false,
  created_at:"2026-11-14T10:00:00Z",updated_at:"2026-11-14T10:00:00Z"};
assert.equal(nativeBoard.id,"00000000-0000-4000-8000-000000000004");
const nativeDocument={version:1,title:"Нативная доска",
  view:{x:0,y:0,zoom:1},items:Array.from({length:1000},(_,i)=>({id:"item-"+i,kind:"text",text:"Пример ".repeat(30),x:i,y:0}))};
const nativeSaved=await api.selfhostSaveDocument(
  nativeBoard.id,0,nativeDocument
);
assert.equal(nativeSaved.version,1);
assert.equal((await api.selfhostReadDocument(nativeBoard.id)).document.title,"Нативная доска");
const nextDoc={...nativeDocument,items:[...nativeDocument.items,{id:"new-ink",kind:"pen",points:[{x:1,y:2}]}]};
const normalizedBase=JSON.parse(JSON.stringify(nativeDocument));
const prepared=api.prepareSmallDocumentDelta(normalizedBase,nextDoc,1);
assert.ok(prepared,"Large boards with small deltas avoid full JSON serialization");
assert.equal(prepared.next.items[0],normalizedBase.items[0],"Reuse an acknowledged detached item");
assert.notEqual(prepared.next.items.at(-1),nextDoc.items.at(-1),"New object belongs to the isolated save snapshot");
assert.deepEqual(JSON.parse(JSON.stringify(prepared.next)),nextDoc);
const unusual={...nextDoc,subject:undefined,items:nextDoc.items.map((item,i)=>i===0?{...item,text:undefined,optional:[undefined,NaN],nested:{toJSON(key){return key}}}:item)};
const normalizedUnusual=api.prepareSmallDocumentDelta(normalizedBase,unusual,1);
assert.deepEqual(JSON.parse(JSON.stringify(normalizedUnusual.next)),JSON.parse(JSON.stringify(unusual)));
assert.deepEqual(JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(normalizedBase,JSON.parse(normalizedUnusual.body).delta))),JSON.parse(JSON.stringify(unusual)));
assert.equal(api.prepareSmallDocumentDelta(normalizedBase,{...nextDoc,items:nextDoc.items.slice(0,2)},1),null);
assert.equal(api.prepareSmallDocumentDelta(normalizedBase,{...nextDoc,toJSON(){return nextDoc}},1),null);
assert.equal(api.prepareSmallDocumentDelta(normalizedBase,{...nextDoc,title:"x".repeat(20_000)},1),null);
// A student checkpoint reuses the actual detached wire objects, including
// immutable stroke geometry. Instrument point traversal rather than rely
// on a flaky wall-clock threshold on shared CI runners.
{
 let pointReads=0;
 const wireItems=Array.from({length:4551},(_,i)=>({
   id:"dense-wire-"+i,kind:"pen",x:i,y:0,width:24,height:2,
   createdBy:"teacher",
   points:new Proxy(Array.from({length:24},(_,j)=>({x:j,y:j%2})),{
     get(target,key,receiver){pointReads++;return Reflect.get(target,key,receiver);}
   })
 }));
 const raw={version:1,title:"Dense wire lesson",items:wireItems};
 const canonical={...raw,items:wireItems.map(item=>({...item,points:Array.from(item.points,p=>({...p}))}))};
 let baseline=canonical,stored=raw;
 pointReads=0;
 for(let revision=1;revision<=40;revision++){
   const added={id:"pupil-wire-"+revision,kind:"pen",x:0,y:0,width:4,height:2,
     createdBy:"student",points:[{x:0,y:0},{x:4,y:2}]};
   const next={...baseline,items:[...baseline.items,added]};
   const projected=api.projectStudentDocument(stored,baseline,next);
   const patch=api.prepareSmallDocumentDelta(stored,projected,revision,added.id);
   assert.ok(patch);
   assert.equal(patch.next.items[0],wireItems[0]);
   assert.deepEqual(JSON.parse(patch.body),{expected_version:revision,delta:{items:{upsert:[added]}}});
   baseline=next;stored=patch.next;
 }
 assert.equal(pointReads,0,"Unchanged wire ink must not be traversed during 40 checkpoints");
 const edited={...baseline.items[25],points:[{x:1,y:0},{x:9,y:2}]};
 const changed={...baseline,items:baseline.items.map((item,i)=>i===25?edited:item)};
 const projected=api.projectStudentDocument(stored,baseline,changed);
 const patch=api.prepareSmallDocumentDelta(stored,projected,41);
 assert.ok(patch);
 assert.deepEqual(JSON.parse(JSON.stringify(patch.next.items[25].points)),edited.points);
 assert.equal(patch.next.items[0],wireItems[0]);
 assert.deepEqual(JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(stored,JSON.parse(patch.body).delta))),
   JSON.parse(JSON.stringify(patch.next)));
 console.log("Dense student wire checkpoints: 4551 peer strokes, 40 writes, zero unchanged point traversals; actual point change preserved");
}
const sampleTimings=fn=>{
  const values=[];
  for(let i=0;i<25;i++){const start=performance.now();fn();values.push(performance.now()-start);}
  return values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
};
const fullMedian=sampleTimings(()=>api.diffSelfhostDocument(normalizedBase,JSON.parse(JSON.stringify(nextDoc))));
const preparedMedian=sampleTimings(()=>api.prepareSmallDocumentDelta(normalizedBase,nextDoc,1));
console.log(`Large-board delta preparation median: ${fullMedian.toFixed(2)} -> ${preparedMedian.toFixed(2)} ms`);
assert.equal((await api.selfhostSaveDocument(nativeBoard.id,1,nextDoc)).version,2);
const patchRequest=records.at(-1);
assert.equal(patchRequest.method,"PATCH");
assert.deepEqual(patchRequest.body.delta,{items:{upsert:[nextDoc.items.at(-1)]}});
const fullBytes=Buffer.byteLength(JSON.stringify({expected_version:1,document:nextDoc}));
const deltaBytes=Buffer.byteLength(JSON.stringify(patchRequest.body));
assert.ok(deltaBytes<fullBytes/100);
console.log(`Board autosave: ${fullBytes} -> ${deltaBytes} bytes (${(100*(1-deltaBytes/fullBytes)).toFixed(2)}% less)`);
const reordered={...nextDoc,title:"Сохранённая",items:[nextDoc.items.at(-1),...nextDoc.items.slice(1,-1)]};
// Permanent ink: compact a translated prefix and revised tail losslessly.
const inkPoints=Array.from({length:200},(_,i)=>({x:i/10,y:i%5}));
const inkItem={id:"ink",kind:"pen",x:10,y:20,width:25,height:10,points:inkPoints,createdBy:"owner"};
const inkBase={version:1,items:[inkItem,{id:"other"}]};
const extended={...inkItem,x:9,y:18,width:27,height:12,points:[
  ...inkPoints.slice(0,199).map(p=>({x:Math.round((p.x+1)*100)/100,y:p.y+2})),{x:0,y:0},{x:1,y:1}]};
const inkNext={...inkBase,items:[extended,{id:"other"}]};
const fullInkDelta=api.diffSelfhostDocument(inkBase,inkNext);
const compactInkDelta=api.compactInkPointDelta(inkBase,fullInkDelta,"ink");
assert.equal(compactInkDelta.items.point_edits[0].keep,199);
assert.deepEqual(JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(inkBase,compactInkDelta))),inkNext);
assert.ok(JSON.stringify(compactInkDelta).length<JSON.stringify(fullInkDelta).length/10);
assert.throws(()=>api.applySelfhostDocumentDelta({...inkBase,items:[]},compactInkDelta));
assert.throws(()=>api.applySelfhostDocumentDelta(inkBase,{items:{point_edits:[{...compactInkDelta.items.point_edits[0],count:201}]}}));
assert.deepEqual(api.compactInkPointDelta(inkBase,fullInkDelta,"erase:ink"),fullInkDelta);
const stickerStroke={id:"attached",kind:"marker",points:inkPoints,weight:.1};
const note={id:"note",kind:"sticky",stickerInk:[stickerStroke,{id:"other-stroke",kind:"pen",points:[{x:0,y:0}]}]};
const noteBase={version:1,items:[note]};
const noteNext={version:1,items:[{...note,stickerInk:[{...stickerStroke,points:[...inkPoints,{x:.123456,y:-.987654}]},note.stickerInk[1]]}]};
const noteDelta=api.compactInkPointDelta(noteBase,api.diffSelfhostDocument(noteBase,noteNext),"attached");
assert.equal(noteDelta.items.point_edits[0].stroke_id,"attached");
assert.deepEqual(JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(noteBase,noteDelta))),noteNext);
const remoteDelta=JSON.parse(JSON.stringify(api.diffSelfhostDocument(nextDoc,reordered)));
assert.deepEqual(JSON.parse(JSON.stringify(api.applySelfhostDocumentDelta(nextDoc,remoteDelta))),reordered);
env.remoteNativeEdit(remoteDelta);
assert.deepEqual(JSON.parse(JSON.stringify((await api.selfhostReadDocument(nativeBoard.id,undefined,true)).document)),reordered);
assert.equal(records.at(-1).query,"?ink_point_deltas=true&since_version=2");
env.remoteNativeEdit({set:{subject:"chemistry"}},true);
assert.equal((await api.selfhostReadDocument(nativeBoard.id,undefined,true)).document.subject,"chemistry");
assert.equal(records.at(-2).query,"?ink_point_deltas=true&since_version=3");
assert.equal(records.at(-1).query,"?ink_point_deltas=true");
// The real save queue negotiates support; a legacy server receives only
// the established complete upsert format.
const wireBase={...reordered,subject:"chemistry",items:[...reordered.items,inkItem]};
let wireVersion=(await api.selfhostSaveDocument(nativeBoard.id,4,wireBase,"ink")).version;
const wireNext={...wireBase,items:[...wireBase.items.slice(0,-1),extended]};
wireVersion=(await api.selfhostSaveDocument(nativeBoard.id,wireVersion,wireNext,"ink")).version;
assert.ok(records.at(-1).body.delta.items.upsert);
env.enablePointCapability();
await api.selfhostReadDocument(nativeBoard.id,undefined,false);
const wireFinal={...wireNext,items:[...wireNext.items.slice(0,-1),{...extended,points:[...extended.points,{x:2,y:3}]}]};
wireVersion=(await api.selfhostSaveDocument(nativeBoard.id,wireVersion,wireFinal,"ink")).version;
assert.equal(records.at(-1).body.delta.items.point_edits[0].points.length,1);
assert.deepEqual(JSON.parse(JSON.stringify((await api.selfhostReadDocument(nativeBoard.id,undefined,false)).document)),wireFinal);
assert.equal(await api.selfhostAssetExists(nativeBoard.id,"asset_1"),true);
assert.equal(await api.selfhostAssetExists(nativeBoard.id,"missing"),false);
await api.selfhostUploadAsset(
  nativeBoard.id,"asset_1",new Blob(["asset bytes"],{type:"image/png"})
);
const nativeAsset=await api.selfhostDownloadAsset(nativeBoard.id,"asset_1");
assert.equal(await nativeAsset.text(),"stored asset");
const saved=await api.selfhostSaveDocument("board-1",3,{pilot_schema:1,items:[],ink:[],note:"hello"});
assert.equal(saved.version,4);
for(const badAck of [{version:3},{version:5},{version:4.5},{version:"4"},{}]){
  env.setWriteAck(badAck);
  const writesBefore=records.filter(r=>r.method==="PUT"||r.method==="PATCH").length;
  await assert.rejects(api.selfhostSaveDocument("board-1",3,{items:[],ink:[],note:"uncertain"}),e=>e.status===409);
  assert.equal(records.filter(r=>r.method==="PUT"||r.method==="PATCH").length,writesBefore+1,"Malformed ACK cannot cause an automatic replay");
}
env.setWriteAck(null);
await assert.rejects(api.selfhostSaveDocument("board-1",2,{items:[],ink:[]}),e=>e.status===409);
const expired=JSON.parse(storage.get("lektrus.selfhost.session.v1"));
expired.expires_at=1;
storage.set("lektrus.selfhost.session.v1",JSON.stringify(expired));
assert.equal((await api.selfhostSession()).access_token,"token-refreshed");
assert.equal((await api.selfhostAdminDeleteUser("student-1","student@example.test")).ok,true);
assert.ok(records.some(x=>x.path==="/api/v1/admin/users/student-1"&&x.method==="DELETE"&&x.bearer==="Bearer token-refreshed"&&x.body.email==="student@example.test"));
const testMail=await api.selfhostSendTestMail("recipient@example.test",["password_reset","reply"]);
assert.deepEqual(testMail.results.map(x=>x.status),["sent","failed"]);
assert.ok(records.some(x=>x.path==="/api/v1/admin/feedback-mail/test"&&x.method==="POST"&&x.bearer==="Bearer token-refreshed"));
assert.equal(env.refreshCount(),1);
assert.equal((await api.selfhostStudents())[0].user_id,"student-1");
await api.selfhostSaveStudentProfile("student-1",{note:"Новая заметка"});
assert.equal((await api.selfhostStudentSessions("student-1"))[0].topic,"Алгебра");
await api.selfhostSaveStudentSession({
  id:"session-1",studentId:"student-1",boardId:nativeBoard.id,
  date:"2026-11-14T10:00:00Z",durationMinutes:45,topic:"Алгебра",homework:"№ 5",result:"Готово",
});
await api.selfhostDeleteStudentSession("session-1");
assert.deepEqual(await api.selfhostAssignments(),[]);
await api.selfhostCreateAssignment({
  id:"assignment-1",studentId:"student-1",boardId:nativeBoard.id,
  title:"Задание",description:"Описание",dueAt:null,maxScore:10,
});
await api.selfhostSubmitAssignment("assignment-1","Ответ");
await api.selfhostReviewAssignment("assignment-1",9,"Хорошо");
await api.selfhostDeleteAssignment("assignment-1");
assert.deepEqual(await api.selfhostSchedule(),[]);
await api.selfhostCreateSchedule([{
  id:"schedule-1",studentId:"student-1",boardId:nativeBoard.id,title:"Занятие",
  startsAt:"2026-11-16T10:00:00Z",durationMinutes:60,recurrence:"none",
  recurrenceGroupId:null,note:"",
}]);
await api.selfhostUpdateSchedule("schedule-1",{title:"Новое занятие"});
await api.selfhostMarkScheduleStarted("schedule-1");
await api.selfhostCompleteSchedule("schedule-1");
await api.selfhostDeleteSchedule("schedule-1");
assert.equal(await api.selfhostActiveLesson(nativeBoard.id),null);
assert.equal((await api.selfhostStartLesson(nativeBoard.id,"student-1","Тема")).id,"lesson-1");
assert.equal((await api.selfhostFinishLesson("lesson-1","Итог","ДЗ")).minutes,45);
assert.deepEqual(await api.selfhostBoardComments(nativeBoard.id),[expectedComment]);
assert.deepEqual(await api.selfhostBoardCommentParticipants(nativeBoard.id),[
  {user_id:session.user.id,display_name:"Учитель"},
]);
assert.equal((await api.selfhostCreateBoardComment(nativeBoard.id,"Ответ ученика","comment-root")).parent_id,"comment-root");
assert.equal((await api.selfhostResolveBoardComment("comment-root",true)).resolved,true);
const revisions=[];
const statuses=[];
const liveEvents=[];
const unsubscribe=api.selfhostSubscribeBoard("board-1",
  version=>revisions.push(version),status=>statuses.push(status),
  frame=>{if(frame.type!=="ink_ack")liveEvents.push(frame)},{visible:true});
const commentEvents=[];
const stopComments=api.selfhostSubscribeBoard("board-1",()=>{},()=>{},frame=>commentEvents.push(frame.type));
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(sockets.length,1);
assert.ok(sockets[0].url.startsWith("wss://pilot.lektrus.example/api/v1/boards/board-1/events"));
sockets[0].open();
assert.equal(sockets[0].sent[0].type,"auth");
assert.equal(sockets[0].sent[0].token,"token-refreshed");
assert.equal(sockets[0].sent[0].presence,true);
assert.equal(sockets[0].sent[0].visible,true);
assert.equal(sockets[0].sent[0].compact_ink,true);
sockets[0].emit({type:"ready",version:3});
assert.equal(unsubscribe.canCommitInk(),false,"Legacy server keeps HTTP saves");
assert.equal(unsubscribe.sendCursor("pilot_client",10,20),true);
await new Promise(resolve=>setTimeout(resolve,70));
assert.ok(sockets[0].sent.some(x=>x.type==="cursor"&&x.x===10&&x.y===20));
const stroke={
  type:"live_ink",client_id:"pilot_client",stroke_id:"stroke_1",
  kind:"pen",color:"#275ec7",weight:3,offset:0,
  points:[{x:10,y:20},{x:12,y:22}],finished:true,
};
assert.equal(unsubscribe.sendInk(stroke),true);
assert.deepEqual(sockets[0].sent.find(x=>x.stroke_id==="stroke_1").points,stroke.points,"Old server keeps object-form points");
assert.ok(sockets[0].sent.some(x=>x.type==="live_ink"&&x.finished&&x.stroke_id==="stroke_1"));
sockets[0].emit({type:"ink_ack",client_id:"pilot_client",stroke_id:"stroke_1",offset:0,finished:true});
assert.equal(unsubscribe.sendObjectPreview({
  type:"object_preview",client_id:"pilot_client",object_id:"rect_1",
  gesture_id:"gesture_1",seq:1,object_revision:1,x:240,y:260,
}),true);
await new Promise(resolve=>setTimeout(resolve,70));
assert.ok(sockets[0].sent.some(x=>x.type==="object_preview"&&x.object_id==="rect_1"&&x.x===240));
sockets[0].emit({
  type:"cursor",client_id:"other",user_id:"user_2",name:"Ученик",
  role:"viewer",x:100,y:200,sent_at:Date.now()
});
sockets[0].emit({
  ...stroke,client_id:"other",stroke_id:"remote_1",
  user_id:"user_2",name:"Ученик",role:"editor",sent_at:Date.now()
});
sockets[0].emit({
  type:"object_preview",client_id:"other",user_id:"user_2",name:"Ученик",
  role:"editor",object_id:"rect_1",gesture_id:"gesture_2",
  seq:3,object_revision:1,x:260,y:280,sent_at:Date.now()
});
assert.equal(liveEvents.length,3);
assert.deepEqual(liveEvents.map(x=>x.type),["cursor","live_ink","object_preview"]);
const presenceUser={user_id:"user_2",name:"Ученик",role:"viewer",online_at:"123"};
sockets[0].emit({type:"presence_state",users:[presenceUser]});
sockets[0].emit({type:"presence_diff",joins:[presenceUser],leaves:[]});
sockets[0].emit({
  type:"work_state",user_id:"user_2",name:"Ученик",role:"viewer",
  selected_ids:["item_1"],editing_id:null,sent_at:Date.now(),
});
sockets[0].emit({
  type:"editor_mutation",user_id:"user_2",name:"Ученик",role:"editor",
  id:"client_1:1",item_id:"graph_1",client_id:"client_1",ops:[],sent_at:Date.now(),
});
sockets[0].emit({
  type:"object_transform",user_id:"user_2",name:"Ученик",role:"editor",
  client_id:"client_1",seq:1,finished:false,items:[],sent_at:Date.now(),
});
assert.deepEqual(liveEvents.slice(3).map(x=>x.type),[
  "presence_state","presence_diff","work_state","editor_mutation","object_transform"
]);
assert.equal(unsubscribe.sendEvent({type:"work_state",selected_ids:["item_1"],editing_id:null}),true);
assert.ok(sockets[0].sent.some(x=>x.type==="work_state"&&x.selected_ids[0]==="item_1"));
assert.equal(unsubscribe.sendEvent({type:"x",payload:"a".repeat(120_001)}),false);
assert.equal(unsubscribe.sendEvent({type:"x",payload:"я".repeat(65_000)}),false,"UTF-8 byte limit must reject oversized Unicode before socket send");
// A congested socket must not accumulate old cursor and drag positions.
// Only the latest coalesced state is sent after the buffer drains.
{
 const ws=sockets[0];
 const oldCount=ws.sent.length;
 ws.bufferedAmount=96*1024;
 for(let i=0;i<100;i++){
   unsubscribe.sendCursor("pilot_client",i,i+1);
   unsubscribe.sendObjectPreview({type:"object_preview",client_id:"pilot_client",object_id:"rect_1",gesture_id:"gesture_2",seq:i,object_revision:1,x:i,y:i+1});
 }
 await new Promise(resolve=>setTimeout(resolve,80));
 assert.equal(ws.sent.length,oldCount,"Congested transport must not receive replaceable preview frames");
 ws.bufferedAmount=0;
 await new Promise(resolve=>setTimeout(resolve,160));
 const sent=ws.sent.slice(oldCount);
 assert.deepEqual(sent.filter(x=>x.type==="cursor").map(x=>x.x),[99]);
 assert.deepEqual(sent.filter(x=>x.type==="object_preview").map(x=>x.seq),[99]);
 // During prolonged congestion, even the final hover is disposable.
 ws.bufferedAmount=96*1024;
 unsubscribe.sendCursor("pilot_client",123,124);
 await new Promise(resolve=>setTimeout(resolve,1150));
 ws.bufferedAmount=0;
 await new Promise(resolve=>setTimeout(resolve,150));
 assert.equal(ws.sent.filter(x=>x.type==="cursor"&&x.x===123).length,0,"Expired hover must not appear after transport recovers");
}
sockets[0].emit({type:"document_changed",version:4});
sockets[0].emit({type:"document_changed",version:4});
sockets[0].emit({type:"document_changed",version:2});
assert.deepEqual(revisions,[3,4],"Repeated/old revisions must not re-fetch entire documents");
assert.ok(statuses.includes("online"));
sockets[0].emit({type:"comments_changed"});
assert.equal(commentEvents.at(-1),"comments_changed");
sockets[0].emit({type:"pong",version:5});
assert.deepEqual(revisions,[3,4,5]);
stopComments();
await Promise.resolve();
assert.equal(sockets[0].readyState,1,"Closing a feature must keep the board connection");
unsubscribe();
await Promise.resolve();
assert.equal(sockets[0].readyState,3);
assert.equal(env.listeners.size,0);
const handleDocumentVersions=[];
const documentStatuses=[];
let appliedVersion=3;
const openedBoard=api.selfhostWatchDocument("board-1",()=>appliedVersion,
  doc=>{appliedVersion=doc.version;handleDocumentVersions.push(doc.version)},status=>documentStatuses.push(status));
await new Promise(resolve=>setTimeout(resolve,0));
const boardSocket=sockets.at(-1);
boardSocket.open();
boardSocket.emit({type:"ready",version:3});
const countReads=()=>records.filter(x=>x.path==="/api/v1/boards/board-1/document"&&x.method==="GET").length;
const previousReads=countReads();
env.changeDocument(6,1);
for(const version of [4,5,6])boardSocket.emit({type:"document_changed",version});
const waitFor=async predicate=>{
  for(let attempt=0;attempt<80&&!predicate();attempt++)
    await new Promise(resolve=>setTimeout(resolve,50));
  assert.ok(predicate(),"Timed out waiting for board sync");
};
await waitFor(()=>handleDocumentVersions.length===1);
assert.deepEqual(handleDocumentVersions,[6],"Only the newest saved revision should be applied");
assert.equal(countReads()-previousReads,2,"Coalesced notices should require one request plus one retry");
assert.ok(documentStatuses.includes("reconnecting"));
assert.equal(documentStatuses.at(-1),"online");
env.changeDocument(7);
boardSocket.onclose();
await waitFor(()=>sockets.at(-1)!==boardSocket);
const reconnectedSocket=sockets.at(-1);
reconnectedSocket.open();
reconnectedSocket.emit({type:"ready",version:7,durable_ink_commits:true,ink_commit_chain:true});
await waitFor(()=>handleDocumentVersions.length===2);
assert.deepEqual(handleDocumentVersions,[6,7],"A reconnect should recover a revision missed while offline");
// Opening another board's cache must not invalidate this watcher's
// already accepted receive baseline (a writer ACK can also replace it).
await api.selfhostReadDocument("board-2");
const beforePushReads=countReads();
env.changeDocument(8);
reconnectedSocket.emit({type:"document_changed",version:8,base_version:7,
  delta:{items:{upsert:[{id:"durable-ink",kind:"pen",points:[{x:1,y:2}]}]}},
  updated_at:"2026-11-26T00:00:00Z",updated_by:"peer"});
await waitFor(()=>handleDocumentVersions.length===3);
assert.deepEqual(handleDocumentVersions,[6,7,8]);
assert.equal(countReads(),beforePushReads,"Committed socket delta must not trigger an HTTP read");
const commitChannel=api.selfhostSubscribeBoard("board-1",()=>{},()=>{});
await Promise.resolve();
assert.equal(commitChannel.canCommitInk(),true);
const commitPromise=commitChannel.commitInk({expected_version:8,ink_gesture:"durable-ink",
  delta:{items:{remove:["durable-ink"]}},cursor:{client_id:"pilot_client",x:1,y:2}});
const committedFrame=reconnectedSocket.sent.at(-1);
assert.equal(committedFrame.type,"ink_commit");
assert.equal(committedFrame.cursor.x,1);
reconnectedSocket.emit({type:"ink_commit_ack",request_id:committedFrame.request_id,version:9});
assert.equal((await commitPromise).version,9);
const rejected=commitChannel.commitInk({expected_version:8,ink_gesture:"durable-ink",delta:{items:{remove:["durable-ink"]}}});
reconnectedSocket.emit({type:"ink_commit_ack",request_id:reconnectedSocket.sent.at(-1).request_id,status:409,detail:"version conflict"});
await assert.rejects(rejected,error=>error.status===409);
const rebasedCommit=commitChannel.commitInk({expected_version:8,ink_gesture:"other-stroke",delta:{items:{upsert:[{id:"other-stroke",kind:"pen"}]}}});
reconnectedSocket.emit({type:"ink_commit_ack",request_id:rebasedCommit.requestId,version:11,rebased:true});
await assert.rejects(rebasedCommit,error=>error.status===409&&error.code==="ink_rebased",
  "A committed stale-base write must not become a false local ACK");
const covered=commitChannel.commitInk({expected_version:8,ink_gesture:"erase:covered",delta:{items:{remove:["old"]}}});
reconnectedSocket.emit({type:"ink_commit_ack",request_id:covered.requestId,version:9,rebased:true,covered_roots:["old"]});
await assert.rejects(covered,error=>error.code==="ink_rebased"&&error.committedVersion===9&&error.coveredRoots[0]==="old",
  "A covered erase at expected+1 still requires authoritative reconciliation and protected Undo");
assert.equal(commitChannel.canPipelineInk(),true);
const chainRequest={expected_version:9,ink_gesture:"chain",delta:{items:{upsert:[{id:"chain",kind:"pen",points:[{x:0,y:0}]}]}}};
const firstFrame=commitChannel.commitInk(chainRequest);
const secondFrame=commitChannel.commitInk({...chainRequest,expected_version:10,after_request_id:firstFrame.requestId});
const thirdFrame=commitChannel.commitInk({...chainRequest,expected_version:11,after_request_id:secondFrame.requestId});
assert.ok(firstFrame&&secondFrame&&thirdFrame,"Three permanent frames may be in flight before the first ACK");
assert.equal(commitChannel.commitInk({...chainRequest,expected_version:12,after_request_id:thirdFrame.requestId}),null,"Bound the in-flight window");
assert.equal(commitChannel.commitInk({...chainRequest,expected_version:12,after_request_id:firstFrame.requestId}),null,"Reject an unrelated predecessor");
const chainResults=Promise.allSettled([firstFrame,secondFrame,thirdFrame]);
reconnectedSocket.emit({type:"ink_commit_ack",request_id:firstFrame.requestId,version:10});
reconnectedSocket.emit({type:"ink_commit_ack",request_id:secondFrame.requestId,status:409,detail:"conflict"});
reconnectedSocket.emit({type:"ink_commit_ack",request_id:thirdFrame.requestId,status:409,detail:"failed predecessor"});
assert.deepEqual((await chainResults).map(x=>x.status),["fulfilled","rejected","rejected"]);
commitChannel();
openedBoard();
await Promise.resolve();

// An empty newly-created board can announce revision zero before the first
// durable document exists. If reconciliation has failed at that point and
// the writer itself commits revision one, a successful authoritative version
// poll must clear the stale delivery failure without a foreign edit.
// A real unresolved peer revision and disconnected socket must remain yellow.
{
 const fresh=await loadSelfhost(true);
 await fresh.api.selfhostLogin("teacher@example.test","test-password");
 let known=-1;const signals=[];
 fresh.changeDocument(0);
 fresh.setBoardResponse({board_id:"board-1",version:0,document:null});
 const stop=fresh.api.selfhostWatchDocument("board-1",()=>known,row=>{known=row.version},state=>signals.push(state));
 await Promise.resolve();
 await waitFor(()=>fresh.sockets.length===1);
 const ws=fresh.sockets[0];ws.open();ws.emit({type:"ready",version:0});
 await waitFor(()=>signals.includes("online")&&signals.at(-1)==="reconnecting");
 // Own durable ACK, not an optimistic local edit.
 known=1;fresh.changeDocument(1);fresh.setBoardResponse(null);
 ws.emit({type:"document_changed",version:1});
 await new Promise(resolve=>setTimeout(resolve,5600));
 assert.equal(signals.at(-1),"online","Authoritative watchdog confirms the newly saved document; stale delivery warning must clear");
 fresh.changeDocument(2,20);
 ws.emit({type:"document_changed",version:2});
 await waitFor(()=>signals.at(-1)==="reconnecting");
 await new Promise(resolve=>setTimeout(resolve,5200));
 assert.equal(signals.at(-1),"reconnecting","A newer unresolved revision must not be hidden by a healthy version poll");
 fresh.changeDocument(2);
 await new Promise(resolve=>setTimeout(resolve,8500));
 assert.equal(known,2);
 assert.equal(signals.at(-1),"online","A successfully reconciled peer revision clears warning");
 ws.onclose();
 await waitFor(()=>signals.at(-1)!=="online");
 assert.notEqual(signals.at(-1),"online","Connection loss cannot be disguised by version equality");
 stop();
 await Promise.resolve();
}

// Legacy maintenance users have an observer socket but existing authenticated
// HTTP CAS write authority. The explicit caller-selected route must never send
// an ink_commit before the HTTP request, and the same write gate still applies.
{
 const admin=await loadSelfhost(true);
 await admin.api.selfhostLogin("teacher@example.test","test-password");
 const id="00000000-0000-4000-8000-000000000004";
 const empty={version:1,title:"Maintenance test",items:Array.from({length:64},(_,i)=>({id:"old_"+i,kind:"text",text:"Retained content ".repeat(20),x:i,y:i,width:10,height:10}))};
 await admin.api.selfhostSaveDocument(id,0,empty);
 admin.enablePointCapability();
 await admin.api.selfhostReadDocument(id,undefined,false);
 const socketChannel=admin.api.selfhostSubscribeBoard(id,()=>{},()=>{});
 await Promise.resolve();
 await waitFor(()=>admin.sockets.length===1);
 const ws=admin.sockets[0];
 ws.open();ws.emit({type:"ready",version:1,durable_ink_commits:true,durable_object_commits:true,ink_commit_chain:true,ink_point_deltas:true});
 assert.equal(socketChannel.canCommitInk(),true);
 const stroke={id:"admin_ink",kind:"pen",points:[{x:1,y:2},{x:3,y:4}],x:1,y:2,width:2,height:2};
 const next={...empty,items:[...empty.items,stroke]};
 const gate=()=>true;
 const ack=await admin.api.selfhostSaveDocument(id,1,next,"admin_ink",undefined,undefined,gate,true);
 assert.equal(ack.version,2);
 assert.equal(admin.records.at(-1).method,"PATCH","Explicit maintenance write uses already authorized HTTP CAS");
 assert.equal(admin.records.at(-1).body.expected_version,1);
 assert.equal(ws.sent.filter(v=>v.type==="ink_commit").length,0,"Never send rejected/ambiguous socket commit before HTTP maintenance write");
 const writes=admin.records.filter(v=>v.method==="PATCH"||v.method==="PUT").length;
 await assert.rejects(admin.api.selfhostSaveDocument(id,2,{...next,title:"denied"},undefined,undefined,undefined,()=>false,true));
 assert.equal(admin.records.filter(v=>v.method==="PATCH"||v.method==="PUT").length,writes,"Revoked local write permit prohibits HTTP maintenance write too");
 assert.deepEqual(JSON.parse(JSON.stringify((await admin.api.selfhostReadDocument(id)).document)),next);
 socketChannel();await Promise.resolve();
}

// A successful WebSocket handshake does not guarantee delivery or application.
let recoveredVersion=8,rejectOnce=true,deliveryAttempts=0;
const recoveryCursors=[];
const recovery=api.selfhostWatchDocument("board-1",()=>recoveredVersion,doc=>{
  deliveryAttempts++;
  recoveryCursors.push(doc.ink_cursors?.map(cursor=>cursor.user_id)??[]);
  if(rejectOnce){rejectOnce=false;return false;}
  recoveredVersion=doc.version;
},()=>{});
await new Promise(resolve=>setTimeout(resolve,0));
const recoverySocket=sockets.at(-1);
recoverySocket.open();
recoverySocket.emit({type:"ready",version:8});
env.changeDocument(9);
recoverySocket.emit({type:"document_changed",version:9,base_version:8,
  delta:{items:{upsert:[{id:"pupil-stroke",kind:"pen",points:[{x:2,y:3}]}]}},
  updated_at:"2026-11-26T00:00:00Z",updated_by:"student",
  ink_cursor:{type:"cursor",user_id:"student",client_id:"student_client",x:2,y:3}});
await waitFor(()=>recoveredVersion===9);
assert.ok(deliveryAttempts>=2,"Rejected revision must be read again, not marked delivered");
assert.ok(recoveryCursors[0].includes("student"),"Initial rejected revision carries its committed cursor");
assert.ok(recoveryCursors.at(-1).includes("student"),"Retry preserves the committed cursor until the revision is accepted");
assert.ok(records.some(x=>x.path==="/api/v1/boards/board-1/document"&&x.query==="?ink_point_deltas=true"),
  "Rejected delta must recover through a full document read");
env.changeDocument(10);
for(let i=0;i<160&&recoveredVersion!==10;i++)await new Promise(resolve=>setTimeout(resolve,50));
assert.equal(recoveredVersion,10,"Quiet but online socket must recover a missed student revision");
assert.equal(recoverySocket.readyState,1);
env.changeDocument(11);
const readsBeforeInvalidPatch=records.length;
recoverySocket.emit({type:"document_changed",version:11,base_version:10,
  delta:{items:{order:["missing-object"]}},updated_at:"2026-11-26T00:00:00Z",updated_by:"student"});
await waitFor(()=>recoveredVersion===11);
assert.ok(records.slice(readsBeforeInvalidPatch).some(x=>x.path==="/api/v1/boards/board-1/document"&&x.query==="?ink_point_deltas=true"),
  "An invalid socket delta must recover through a full snapshot, not the rejected chain");
// The HTTP snapshot boundary must reject an unrelated board or malformed revision.
for(const invalid of [
 {board_id:"different-board",version:11,document:{items:[]}},
 {board_id:"board-1",version:-1,document:{items:[]}},
 {board_id:"board-1",version:12,document:[]},
 {board_id:"board-1",version:12,document:null}
]){
 env.setBoardResponse(invalid);
 await assert.rejects(api.selfhostReadDocument("board-1",undefined,false),/Invalid board snapshot/);
}
env.setBoardResponse(null);
// Access can recover while the socket remains open. Permission failure must
// never freeze the revision watcher for the rest of the lesson.
env.setBoardAccess(403);
env.changeDocument(12);
recoverySocket.emit({type:"document_changed",version:12});
await waitFor(()=>records.some(x=>x.path==="/api/v1/boards/board-1/document"&&x.method==="GET"&&x.query.includes("since_version=11")));
await new Promise(resolve=>setTimeout(resolve,100));
assert.equal(recoveredVersion,11,"Denied document has not been applied");
env.setBoardAccess(200);
for(let i=0;i<220&&recoveredVersion!==12;i++)await new Promise(resolve=>setTimeout(resolve,50));
assert.equal(recoveredVersion,12,"Version watchdog recovers without socket reconnect");
assert.equal(recoverySocket.readyState,1);
recovery();
await Promise.resolve();
// A remote ink ACK may arrive when document_changed was lost. Treat it
// as a rate-limited version probe, never as an authoritative revision.
let hintedVersion=12;
const hinted=api.selfhostWatchDocument("board-1",()=>hintedVersion,row=>{hintedVersion=row.version},()=>{});
try{
 await new Promise(resolve=>setTimeout(resolve,0));
 const hintSocket=sockets.at(-1);hintSocket.open();hintSocket.emit({type:"ready",version:12});
 const hint=(version,seq,userId="student")=>hintSocket.emit({type:"ink_motion_ack",client_id:"peer",seq,version,user_id:userId,name:"Peer",role:"editor",sent_at:0});
 env.changeDocument(13);
 const start=records.length;
 // The server excludes the originating socket, not every tab of its account.
 // This event came from another tab with the same signed-in user.
 for(let i=1;i<=200;i++)hint(13,i,api.getCachedSelfhostSession().user.id);
 // The fallback watchdog would eventually catch this, but not within one
 // second. Require the accelerated path rather than just eventual delivery.
 for(let i=0;i<20&&hintedVersion!==13;i++)await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(hintedVersion,13,"Same-account peer ACK must recover before the ordinary watchdog");
 const probes=()=>records.slice(start).filter(x=>x.path==="/api/v1/boards/board-1/document"&&x.query.includes("version_only=true")).length;
 assert.equal(probes(),1,"Same-account peer hints coalesce into one authoritative probe");
 // Drop a second authoritative notice immediately after the first probe:
 // legitimate neighbouring revisions must not inherit the 2s forged-hint
 // cooldown. Simulate a burst while the previous read has just completed.
 env.changeDocument(14);
 for(let i=201;i<=400;i++)hint(14,i);
 for(let i=0;i<16&&hintedVersion!==14;i++)await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(hintedVersion,14,"A second nearby lost revision recovers within 800ms");
 assert.equal(probes(),2,"Nearby hints still coalesce into one bounded probe");
 for(let i=401;i<=600;i++)hint(Number.MAX_SAFE_INTEGER,i);
 await new Promise(resolve=>setTimeout(resolve,150));
 assert.equal(probes(),2,"Distant hints cannot bypass the minimum probe interval");
 env.doc.hidden=true;
 await new Promise(resolve=>setTimeout(resolve,2150));
 assert.equal(probes(),2,"An expedited probe queued while visible must not fire once hidden");
 env.doc.hidden=false;
 for(let i=601;i<=800;i++)hint(Number.MAX_SAFE_INTEGER,i);
 for(let i=0;i<60&&probes()<3;i++)await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(probes(),3,"Unverified future version triggers only one bounded probe");
 await new Promise(resolve=>setTimeout(resolve,150));
 assert.equal(hintedVersion,14,"A peer cannot advance authoritative revision with a forged ACK");
 assert.equal(records.slice(start).filter(x=>x.path==="/api/v1/boards/board-1/document"&&!x.query.includes("version_only=true")).length,2,"False ACK does not start repeated full reads");
}finally{env.doc.hidden=false;hinted();await Promise.resolve();}
env.changeDocument(8);

// Production board adapter receives cumulative pointer windows, not pilot packets.
const adapterInk=[],adapterStatuses=[],adapterCursors=[];
const channel=env.broadcast.connectBoardCursorChannel("board-1",{userId:"me",name:"Me",role:"owner"},cursor=>adapterCursors.push(cursor),true,ink=>adapterInk.push(ink),status=>adapterStatuses.push(status));
await new Promise(resolve=>setTimeout(resolve,0));
const inkSocket=sockets.at(-1);
inkSocket.open();
inkSocket.emit({type:"ready",version:8,compact_ink:true});
const makeInk=(id,points,finished=false)=>({id,kind:"pen",color:"#112233",weight:3,offset:0,points,finished});
const points=Array.from({length:300},(_,i)=>({x:i,y:i}));
for(let i=1;i<=points.length;i++)channel.sendInk(makeInk("stroke_fast",points.slice(0,i)));
channel.sendInk(makeInk("stroke_fast",points,true));
channel.sendInk(makeInk("stroke_next",[{x:400,y:400}],true));
await waitFor(()=>inkSocket.sent.filter(x=>x.type==="live_ink"&&x.finished).length===2);
const packets=inkSocket.sent.filter(x=>x.type==="live_ink");
assert.equal(packets.length,3,"300 cumulative moves must become two chunks plus the next completed stroke");
assert.deepEqual(packets.filter(x=>x.stroke_id==="stroke_fast").flatMap(x=>x.points),points.map(p=>[p.x,p.y]));
const legacyPoints=JSON.stringify(points),compactPoints=JSON.stringify(points.map(p=>[p.x,p.y]));
assert.ok(compactPoints.length<legacyPoints.length*.6);
console.log(`Live ink coordinates: ${legacyPoints.length} -> ${compactPoints.length} bytes`);
assert.deepEqual(packets.map(x=>x.offset),[0,200,0]);
const final=packets.find(x=>x.stroke_id==="stroke_fast"&&x.finished);
inkSocket.emit({type:"ink_ack",client_id:final.client_id,stroke_id:final.stroke_id,offset:final.offset,finished:true});
assert.ok(adapterStatuses.at(-1).includes("сервер 1"));
inkSocket.emit({...final,client_id:"other_tab",user_id:"me",name:"Me",role:"owner",sent_at:Date.now()});
assert.equal(adapterInk.length,1,"A second browser tab must receive the stroke even for the same account");
assert.deepEqual(JSON.parse(JSON.stringify(adapterInk[0].points)),points.slice(200));
const erase={id:"eraser_1",kind:"eraser",color:"#000000",weight:92,offset:0,points:[{x:10,y:10},{x:20,y:20}],finished:false,eraserMode:"stroke"};
channel.sendInk(erase);
for(let i=0;i<100;i++)channel.sendCursor(i,i+1);
await waitFor(()=>inkSocket.sent.some(x=>x.type==="live_erase"&&!x.finished));
await waitFor(()=>inkSocket.sent.some(x=>x.type==="cursor"&&x.x===99&&x.y===100));
const cursorFrames=inkSocket.sent.filter(x=>x.type==="cursor");
assert.equal(cursorFrames.length,1,"Rapid eraser moves use the existing coalesced cursor relay");
inkSocket.emit({...cursorFrames[0],client_id:"other_tab",user_id:"user_2",name:"Student",role:"editor",sent_at:Date.now()});
assert.deepEqual([adapterCursors.at(-1)?.x,adapterCursors.at(-1)?.y],[99,100],"The observer receives the collaborator cursor during erasing");
const erasePreview=inkSocket.sent.find(x=>x.type==="live_erase");
assert.equal(erasePreview.erase_mode,"stroke");
inkSocket.emit({...erasePreview,client_id:"other_tab",user_id:"me",name:"Me",role:"owner"});
assert.equal(adapterInk.at(-1).kind,"eraser");
assert.equal(adapterInk.at(-1).eraserMode,"stroke");
assert.equal(adapterInk.at(-1).finished,false,"The other tab receives the eraser before release");
channel.sendInk({...erase,finished:true,cutIds:["stroke_fast"]});
await waitFor(()=>inkSocket.sent.some(x=>x.type==="live_erase"&&x.finished));
const eraseFinal=inkSocket.sent.find(x=>x.type==="live_erase"&&x.finished);
assert.deepEqual(eraseFinal.cut_ids,["stroke_fast"]);
assert.equal(eraseFinal.erase_mode,"stroke");
inkSocket.emit({...eraseFinal,client_id:"other_tab",user_id:"me",name:"Me",role:"owner"});
assert.deepEqual(JSON.parse(JSON.stringify(adapterInk.at(-1).cutIds)),["stroke_fast"]);
channel.close();
await Promise.resolve();

// With a blocked WebSocket, lightweight revision polling still catches saved work.
const fallbackVersions=[];
let fallbackApplied=8,fallbackHeld=-1,holdFallback=true;
const fallback=api.selfhostWatchDocument("board-1",()=>fallbackApplied,doc=>{
  fallbackVersions.push(doc.version);
  if(holdFallback)fallbackHeld=doc.version;
  else fallbackApplied=doc.version;
},()=>{},()=>fallbackHeld);
await new Promise(resolve=>setTimeout(resolve,0));
env.changeDocument(9);
await waitFor(()=>fallbackVersions.length===1);
assert.deepEqual(fallbackVersions,[9]);
assert.ok(records.some(x=>x.query==="?version_only=true"&&x.method==="GET"));
const countFallbackReads=()=>records.filter(x=>x.path==="/api/v1/boards/board-1/document"&&x.method==="GET"&&x.query!=="?version_only=true").length;
const countProbes=()=>records.filter(x=>x.path==="/api/v1/boards/board-1/document"&&x.method==="GET"&&x.query==="?version_only=true").length;
const heldReads=countFallbackReads(),heldProbes=countProbes();
await waitFor(()=>countProbes()>heldProbes);
await new Promise(resolve=>setTimeout(resolve,150));
assert.equal(countFallbackReads(),heldReads,"Do not re-download a revision already held during a save");
assert.deepEqual(fallbackVersions,[9]);
// A failed deferred apply clears the board's held slot. The next watchdog
// must recover the revision rather than suppress delivery indefinitely.
holdFallback=false;fallbackHeld=-1;
await waitFor(()=>fallbackApplied===9);
assert.deepEqual(fallbackVersions,[9,9]);
assert.ok(countFallbackReads()>heldReads,"Dropped held revision must be fetched again");
fallback();
await Promise.resolve();

await api.selfhostLogout();
assert.equal(api.cachedSelfhostSession(),null);
assert.equal(storage.get("lesson-board.supabase.session.v1"),"production-must-remain");
assert.ok(records.some(x=>x.path==="/api/v1/auth/logout"&&x.bearer==="Bearer token-refreshed"));
// A deliberate exit retains one server-authenticated, one-click last account.
const quick=await loadSelfhost(true);
const quickSession=await quick.api.selfhostLogin("teacher@example.test","test-password");
quick.api.leaveSelfhostAccountRemembered();
assert.equal(quick.api.cachedSelfhostSession(),null,"Exit must end the active session");
assert.equal(quick.api.getRememberedSelfhostAccount().email,"teacher@example.test");
const restarted=quick.forkApi();
assert.equal(restarted.cachedSelfhostSession(),null,"Reload must not silently log in");
assert.equal(restarted.getRememberedSelfhostAccount().name,"Учитель");
const restored=await restarted.resumeRememberedSelfhostAccount();
assert.equal(restored.user.id,quickSession.user.id,"One click restores the prior account");
assert.equal(restarted.getRememberedSelfhostAccount(),null,"Remembered token moves to active session");
restarted.leaveSelfhostAccountRemembered();
await restarted.forgetRememberedSelfhostAccount();
assert.equal(restarted.getRememberedSelfhostAccount(),null,"Forget removes the last account button");
assert.equal(quick.storage.get("lektrus.selfhost.remembered.v1"),undefined);
const temporary=await loadSelfhost(true);
await temporary.api.selfhostLogin("teacher@example.test","test-password");
temporary.api.leaveSelfhostAccountRemembered();
temporary.setRefreshStatus(503);
const savedQuickSession=JSON.parse(temporary.storage.get("lektrus.selfhost.remembered.v1"));
temporary.storage.set("lektrus.selfhost.remembered.v1",JSON.stringify({...savedQuickSession,expires_at:1}));
await assert.rejects(temporary.api.resumeRememberedSelfhostAccount(),e=>e.status===503);
assert.equal(temporary.api.cachedSelfhostSession(),null,"Temporary outage must not cause automatic login");
assert.equal(temporary.api.getRememberedSelfhostAccount().email,"teacher@example.test",
 "Transient update failure must keep the last-account quick-login button");
temporary.setRefreshStatus(200);
assert.equal((await temporary.api.resumeRememberedSelfhostAccount()).user.id,quickSession.user.id);
console.log("Last account quick login, manual forget, reload and transient refresh recovery OK.");

// Independent tabs share storage and only one single-use refresh token.
const multi=await loadSelfhost(true);
await multi.api.selfhostLogin("teacher@example.test","test-password");
const secondTab=multi.forkApi();
const expiredSession=()=>{
 const current=JSON.parse(multi.storage.get("lektrus.selfhost.session.v1"));
 multi.storage.set("lektrus.selfhost.session.v1",JSON.stringify({...current,expires_at:1}));
};
expiredSession();
const both=await Promise.all([multi.api.selfhostSession(),secondTab.selfhostSession()]);
assert.deepEqual(both.map(s=>s.access_token),["token-refreshed","token-refreshed"]);
assert.equal(multi.refreshCount(),1,"Cross-tab rotation must issue only one request");
expiredSession();multi.setRefreshStatus(503);
await assert.rejects(multi.api.selfhostSession(),e=>e.status===503);
assert.equal(multi.api.cachedSelfhostSession().refresh_token,"refresh-refreshed","Do not erase a session during server restart");
multi.setRefreshStatus(200);
assert.equal((await secondTab.selfhostSession()).access_token,"token-refreshed-2");
expiredSession();multi.setRefreshStatus(401);
assert.equal(await multi.api.selfhostSession(),null,"A confirmed rejection still expires the session");
assert.equal(secondTab.cachedSelfhostSession(),null);
const duringUpdate=await loadSelfhost(true);
await duringUpdate.api.selfhostLogin("teacher@example.test","test-password");
const beforeUpdate=JSON.parse(duringUpdate.storage.get("lektrus.selfhost.session.v1"));
duringUpdate.storage.set("lektrus.selfhost.session.v1",JSON.stringify({...beforeUpdate,expires_at:1}));
duringUpdate.setTransientRefresh401();
assert.equal((await duringUpdate.api.selfhostSession()).user.id,beforeUpdate.user.id,
 "A single temporary auth rejection during an update must not sign out the user");
assert.equal(duringUpdate.api.cachedSelfhostSession()?.user.id,beforeUpdate.user.id);
assert.equal(duringUpdate.refreshCount(),2,"Refresh must retry only once after transient 401");
const delayed=await loadSelfhost(true);
await delayed.api.selfhostLogin("teacher@example.test","test-password");
delayed.rejectOldAccess();
const delayedTab=delayed.forkApi();
await Promise.all([delayed.api.selfhostBoards(),delayedTab.selfhostBoards()]);
assert.equal(delayed.refreshCount(),1,"Concurrent 401 responses must use the latest access token");
const legacy=await loadSelfhost(true);
await legacy.api.selfhostLogin("teacher@example.test","test-password");
const legacyA=legacy.forkApi(false),legacyB=legacy.forkApi(false);
const legacySession=JSON.parse(legacy.storage.get("lektrus.selfhost.session.v1"));
legacy.storage.set("lektrus.selfhost.session.v1",JSON.stringify({...legacySession,expires_at:1}));
const legacyBoth=await Promise.all([legacyA.selfhostSession(),legacyB.selfhostSession()]);
assert.deepEqual(legacyBoth.map(s=>s.access_token),["token-refreshed","token-refreshed"]);
assert.equal(legacyA.cachedSelfhostSession().refresh_token,"refresh-refreshed");
console.log("Session restoration: two tabs, single-use rotation, transient restart and confirmed revocation OK.");
console.log("Self-hosted Lektrus API: auth, native documents, private assets, students, assignments, schedule, lessons, discussions, presence and realtime events OK.");

for(const platform of ["web","android","ios"]){
  const health=await loadSelfhost(true,platform);
  assert.equal(await health.api.selfhostServiceHealthy(),true);
  health.setHealth(503,{detail:"Database unavailable"});
  assert.equal(await health.api.selfhostServiceHealthy(),false);
  health.setHealth(200,{ok:true,service:"unrelated"});
  assert.equal(await health.api.selfhostServiceHealthy(),false);
  assert.equal(health.api.cachedSelfhostSession(),null);
  assert.equal(health.refreshCount(),0);
  assert.ok(health.records.every(r=>r.path==="/api/v1/health"&&r.bearer===null));
  if(platform==="android")assert.ok(health.nativeRequests.every(r=>r.connectTimeout===20000&&r.readTimeout===20000),
    "Health probes must tolerate slower VPN connections on native Android");
}
console.log("Public health probe: browser, Android transport and iOS, no auth or session mutation.");

// A background health failure must not remove the native auth view or reload
// its input state on recovery. Full-page browser/connected-workspace recovery
// is still required. Drive the actual hook using isolated events and timers.
const availabilitySource=readFileSync(new URL("../src/useServiceAvailability.ts",import.meta.url),"utf8");
const availabilityCode=ts.transpileModule(availabilitySource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function availabilityFixture(preserveView,initialProbe){
  const win=new EventTarget(),doc=new EventTarget(),nav={onLine:true};
  doc.visibilityState="visible";
  let reason=null,checking=false,reloads=0,reads=0,healthy=false,cleanup;
  win.location={reload(){reloads++}};
  let stateIndex=0;const timers=new Map();let timerId=0;
  const react={useState(initial){const index=stateIndex++;return [initial,value=>{if(index===0)reason=value;else checking=value}]},useRef(current){return {current}},useEffect(effect){cleanup=effect()}};
  const exports={};
  vm.runInNewContext(availabilityCode,{exports,require(name){
    if(name==="react")return react;
    if(name==="@capacitor/core")return {Capacitor:{isNativePlatform:()=>false}};
    if(name==="@capacitor/app")return {App:{}};
    if(name==="./selfhostApi")return {selfhostServiceHealthy:async()=>{reads++;return reads===1&&initialProbe?initialProbe:healthy}};
    throw Error(name);
  },window:win,document:doc,navigator:nav,Date,setTimeout(fn,delay){const id=++timerId;timers.set(id,{fn,delay});return id},clearTimeout(id){timers.delete(id)}});
  const hook=exports.useServiceAvailability(true,preserveView);
  return {hook,cleanup,win,doc,nav,timers,setHealthy(value){healthy=value},state(){return {reason,checking,reloads,reads}},
    tick(delay){const next=[...timers].find(([,timer])=>timer.delay===delay);assert.ok(next,`Missing ${delay}ms retry`);timers.delete(next[0]);next[1].fn()}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
for(const preserve of [true,false]){
  const f=availabilityFixture(preserve);
  await flush();
  assert.deepEqual(f.state(),{reason:null,checking:false,reloads:0,reads:1},"One transient failure must not hide Lektrus");
  f.setHealthy(true);f.tick(1000);await flush();
  assert.deepEqual(f.state(),{reason:null,checking:false,reloads:0,reads:2},"VPN recovery before confirmation must not reload the page");
  assert.equal(f.timers.size,0);
  f.setHealthy(false);f.hook.check();await flush();
  assert.equal(f.state().reason,null,"A successful check resets the failure count");
  f.cleanup();assert.equal(f.timers.size,0);
}
for(const preserve of [true,false]){
  const f=availabilityFixture(preserve);
  await flush();
  assert.equal(f.state().reason,null);
  f.tick(1000);await flush();
  assert.deepEqual(f.state(),{reason:"server", checking:false,reloads:0,reads:2});
  assert.equal(f.timers.size,1,"Unavailable service must retain its automatic retry");
  f.setHealthy(true);f.tick(15000);await flush();
  assert.equal(f.state().reloads,preserve?0:1,"Native auth must recover without destroying input state; full-screen route must restore");
  if(preserve){
    assert.equal(f.state().reason,null);
    f.nav.onLine=false;f.win.dispatchEvent(new Event("offline"));
    assert.equal(f.state().reason,"offline");
    f.nav.onLine=true;f.win.dispatchEvent(new Event("online"));await flush();
    assert.equal(f.state().reason,null);assert.equal(f.state().reloads,0);
  }
  f.cleanup();assert.equal(f.timers.size,0);
}
// Switching Wi-Fi/VPN while a probe is pending must cause a new probe, not
// let the old network's result count as a failure on the new network.
let finishOldProbe;
const switched=availabilityFixture(true,new Promise(resolve=>{finishOldProbe=resolve}));
switched.nav.onLine=false;switched.win.dispatchEvent(new Event("offline"));
assert.equal(switched.state().reason,"offline");
switched.setHealthy(true);switched.nav.onLine=true;switched.win.dispatchEvent(new Event("online"));
assert.equal(switched.state().reads,1,"Do not overlap health probes on network change");
finishOldProbe(false);await flush();
assert.deepEqual(switched.state(),{reason:null,checking:false,reloads:0,reads:2});
switched.cleanup();assert.equal(switched.timers.size,0);
const stale=availabilityFixture(true);await flush();
stale.nav.onLine=false;stale.win.dispatchEvent(new Event("offline"));
stale.setHealthy(true);stale.tick(15000);await flush();
assert.equal(stale.state().reason,null,"A successful real response overrides a stale browser offline flag");
stale.cleanup();assert.equal(stale.timers.size,0);
const hidden=availabilityFixture(true);
hidden.doc.visibilityState="hidden";await flush();
assert.equal(hidden.timers.size,0,"Do not poll hidden views");
hidden.doc.visibilityState="visible";hidden.doc.dispatchEvent(new Event("visibilitychange"));await flush();
assert.equal(hidden.state().reason,"server","Resume pending confirmation when the tab becomes visible");
hidden.cleanup();assert.equal(hidden.timers.size,0);
assert.match(appSource,/serviceAvailability\.reason&&!activeBoard&&!activePilot&&!preserveNativeAuth/);
assert.match(appSource,/useServiceAvailability\(isSelfhostBackendEnabled\(\)&&!LEKTRUS_LOCAL_TEST_MODE&&!activeBoard&&!activePilot&&/);
assert.match(appSource,/connectionIssue=\{preserveNativeAuth&&serviceAvailability\.reason\?/);
assert.match(registrationForm,/auth-connection-notice/);
assert.match(registrationForm,/onClick=\{connectionIssue\.onRetry\}/);
console.log("Native authentication: connection warning, preserved form, automatic recovery without reload; browser outage recovery unchanged.");

{
const streamEnv=await loadSelfhost(true);
const streamApi=streamEnv.api;
await streamApi.selfhostLogin("teacher@example.test","test-password");
const streamBoard=await streamApi.selfhostCreateBoard("Нативная доска");
const streamBase={version:1,title:"Нативная доска",view:{x:0,y:0,zoom:1},items:[]};
let streamVersion=(await streamApi.selfhostSaveDocument(streamBoard.id,0,streamBase)).version;
streamEnv.enablePointCapability();
await streamApi.selfhostReadDocument(streamBoard.id,undefined,false);
const streamChannel=streamApi.selfhostSubscribeBoard(streamBoard.id,()=>{},()=>{});
await new Promise(resolve=>setTimeout(resolve,0));
const streamSocket=streamEnv.sockets.at(-1);
streamSocket.open();streamSocket.emit({type:"ready",version:streamVersion,durable_ink_commits:true,ink_commit_chain:true});
const streamDocument=n=>({...streamBase,items:[{id:"pipeline-pen",kind:"pen",x:0,y:0,width:100,height:10,
  text:"",color:"#008080",weight:2,points:Array.from({length:n},(_,i)=>({x:i,y:i%2}))}]});
const finishStreamJournal=streamApi.selfhostStartBoardJournal(streamBoard.id,"owner");
const streamAcks=[];
const stream=streamApi.selfhostStartInkPipeline(streamBoard.id,streamVersion,streamDocument(1),"pipeline-pen",undefined,v=>streamAcks.push(v));
assert.ok(stream,"Negotiated permanent ink pipeline starts from exact committed base");
assert.ok(stream.offer(streamDocument(2),undefined,v=>streamAcks.push(v)));
assert.ok(stream.offer(streamDocument(3),undefined,v=>streamAcks.push(v)));
assert.equal(stream.offer(streamDocument(4),undefined,v=>streamAcks.push(v)),false);
assert.deepEqual(streamAcks,[],"Geometry does not become acknowledged merely because it was sent");
const sentFrames=streamSocket.sent.filter(frame=>frame.type==="ink_commit");
assert.equal(sentFrames.length,3,"No network round trip is required before sending the next frame");
assert.equal(sentFrames[1].after_request_id,sentFrames[0].request_id);
assert.equal(sentFrames[2].after_request_id,sentFrames[1].request_id);
assert.deepEqual(sentFrames.map(x=>x.expected_version),[streamVersion,streamVersion+1,streamVersion+2]);
streamSocket.emit({type:"ink_commit_ack",request_id:sentFrames[0].request_id,version:streamVersion+1});
await Promise.resolve();await Promise.resolve();
assert.ok(stream.offer(streamDocument(4),undefined,v=>streamAcks.push(v)),"One ACK frees one slot");
assert.equal(stream.offer({...streamDocument(4),title:"unrelated edit"},undefined,()=>{}),false);
const failed=stream.done.then(()=>null,error=>error);
const fourthFrame=streamSocket.sent.at(-1);
streamSocket.emit({type:"ink_commit_ack",request_id:sentFrames[1].request_id,status:409,detail:"peer changed the version"});
streamSocket.emit({type:"ink_commit_ack",request_id:sentFrames[2].request_id,status:409,detail:"predecessor rejected"});
streamSocket.emit({type:"ink_commit_ack",request_id:fourthFrame.request_id,status:409,detail:"predecessor rejected"});
assert.equal((await failed).status,409);
assert.deepEqual(streamAcks,[streamVersion+1],"Only durable acknowledged frames advance the editor merge base");
assert.equal(stream.offer(streamDocument(5),undefined,()=>{}),false,"Never replay an ambiguous or conflicted chain");
const fragment=id=>({...streamDocument(1).items[0],id});
const erasePartial={...streamBase,items:[fragment("left-cut"),fragment("right-cut")]};
const eraseFinal={...streamBase,items:[erasePartial.items[1]]};
const eraseAcks=[];
const eraseStream=streamApi.selfhostStartInkPipeline(streamBoard.id,streamVersion+1,erasePartial,"erase:test",undefined,v=>eraseAcks.push(v));
assert.ok(eraseStream,"Partial eraser fragment replacement can be pipelined");
assert.ok(eraseStream.offer(eraseFinal,undefined,v=>eraseAcks.push(v)));
const eraseFrames=streamSocket.sent.filter(frame=>frame.type==="ink_commit").slice(-2);
assert.deepEqual(eraseFrames[0].delta.items.remove,["pipeline-pen"]);
assert.deepEqual(eraseFrames[1].delta.items.remove,["left-cut"]);
for(const [i,frame] of eraseFrames.entries())
  streamSocket.emit({type:"ink_commit_ack",request_id:frame.request_id,version:streamVersion+2+i});
assert.equal((await eraseStream.done).version,streamVersion+3);
assert.deepEqual(eraseAcks,[streamVersion+2,streamVersion+3]);
const peerDocument=n=>({...streamDocument(n),items:[...eraseFinal.items,...streamDocument(n).items]});
streamSocket.emit({type:"ink_motion",user_id:"peer",name:"Peer",role:"editor",seq:1,
  client_id:"peer-device",gesture:"peer-pen",changes:[]});
const peerStream=streamApi.selfhostStartInkPipeline(streamBoard.id,streamVersion+3,peerDocument(1),"pipeline-pen",undefined,()=>{});
assert.ok(peerStream);
assert.equal(peerStream.offer(peerDocument(2),undefined,()=>{}),false,"Recent peer ink restricts speculative durable writes to one outstanding checkpoint");
const peerRequest=streamSocket.sent.at(-1);
streamSocket.emit({type:"document_changed",version:streamVersion+4,base_version:streamVersion+3,delta:{items:{upsert:[{id:"peer",kind:"pen"}]}},updated_at:"2026-11-30T00:00:00Z",updated_by:"peer"});
assert.equal(peerStream.offer(peerDocument(2),undefined,()=>{}),false,"Do not queue more predicted revisions after a known foreign commit");
const peerFailed=assert.rejects(peerStream.done,error=>error.status===409);
streamSocket.emit({type:"ink_commit_ack",request_id:peerRequest.request_id,status:409,detail:"peer version"});
await peerFailed;
await assert.rejects(streamApi.selfhostSaveDocument(streamBoard.id,streamVersion+3,peerDocument(2),"pipeline-pen"),error=>error.status===409);
const requestsBeforeStaleObject=streamEnv.records.length,socketFramesBeforeStaleObject=streamSocket.sent.length;
await assert.rejects(streamApi.selfhostSaveDocument(streamBoard.id,streamVersion+3,{...peerDocument(2),title:"Ordinary stale edit"}),error=>error.status===409);
assert.equal(streamEnv.records.length,requestsBeforeStaleObject,"Ordinary stale edit must not cause another HTTP CAS");
assert.equal(streamSocket.sent.length,socketFramesBeforeStaleObject,"Ordinary stale edit must not cause another socket CAS");
assert.equal(streamApi.selfhostStartInkPipeline(streamBoard.id,streamVersion+3,peerDocument(2),"pipeline-pen",undefined,()=>{}),null,
  "Known newer peer revision must be rebased before writing");
finishStreamJournal();await streamApi.selfhostExportBoardSync(streamBoard.id);
const ackSamples=streamEnv.records.filter(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").flatMap(r=>r.body.events).filter(r=>r.event==="ink_ack_sample");
assert.equal(ackSamples.reduce((sum,r)=>sum+r.count,0),3,"Only individually acknowledged checkpoints contribute to ACK timing");
assert.ok(ackSamples.every(r=>r.max_ms>=r.elapsed_ms));
streamChannel();await Promise.resolve();
console.log("Durable ink pipeline: three unacknowledged frames when alone, one during peer activity, bounded coalescing, predecessor and conflict recovery passed.");

}


// Legacy wire previews are real edit activity, not just hover. Verify through
// the shared WebSocket reader and permanent-write producer, not a pure predicate.
for(const type of ["live_ink","live_erase"]){
 const env=await loadSelfhost(true),api=env.api,visible=[];
 await api.selfhostLogin("teacher@example.test","test-password");
 const board=await api.selfhostCreateBoard("Нативная доска");
 const base={version:1,title:"Нативная доска",view:{x:0,y:0,zoom:1},items:[]};
 const v=(await api.selfhostSaveDocument(board.id,0,base)).version;
 env.enablePointCapability();await api.selfhostReadDocument(board.id,undefined,false);
 const channel=api.selfhostSubscribeBoard(board.id,()=>{},()=>{},e=>visible.push([e.type,e.user_id]));
 await new Promise(resolve=>setTimeout(resolve,0));
 const ws=env.sockets.at(-1);ws.open();ws.emit({type:"ready",version:v,durable_ink_commits:true,ink_commit_chain:true});
 const doc=n=>({...base,items:[{id:"s",kind:"pen",x:0,y:0,width:40,height:10,color:"#000000",weight:2,points:Array.from({length:n},(_,i)=>({x:i,y:0}))}]});
 const packet={type,stroke_id:"peer-stroke",client_id:"peer-tab",kind:type==="live_ink"?"pen":"eraser",color:"#000000",weight:2,offset:0,points:[[3,4]],finished:false,...(type==="live_erase"?{cut_ids:[],cancelled:false}:{})};
 const own="00000000-0000-4000-8000-000000000001",acks=[];
 const stream=api.selfhostStartInkPipeline(board.id,v,doc(1),"s",undefined,x=>acks.push(x));assert.ok(stream);
 ws.emit({...packet,user_id:own});ws.emit({type:"cursor",client_id:"other",user_id:"peer",x:1,y:1});
 assert.ok(stream.offer(doc(2),undefined,x=>{
   acks.push(x);
   assert.ok(stream.offer(doc(5),undefined,y=>acks.push(y)),"Freshest coalesced geometry must be accepted after draining earlier writes");
 }),"Own echo and peer hover are not concurrent edits");
 ws.emit({...packet,user_id:"peer"});
 assert.ok(visible.some(([kind,actor])=>kind===type&&actor==="peer"),"Foreign wire preview must still be dispatched synchronously");
 assert.equal(stream.offer(doc(3),undefined,()=>{}),false,"Foreign "+type+" should suppress speculative successors while live input continues");
 const commits=()=>ws.sent.filter(f=>f.type==="ink_commit");
 assert.equal(commits().length,2,"A rejected speculative offer must not write");
 ws.emit({type:"ink_commit_ack",request_id:commits()[0].request_id,version:v+1});
 await Promise.resolve();await Promise.resolve();
 assert.equal(stream.offer(doc(4),undefined,()=>{}),false,"Do not queue a successor while one pre-existing write is unacknowledged");
 ws.emit({type:"ink_commit_ack",request_id:commits()[1].request_id,version:v+2});
 await Promise.resolve();await Promise.resolve();
 assert.equal(commits().length,3); const last=commits()[2], change=last.delta.items;
 assert.equal(change.point_edits?.[0]?.points?.at(-1)?.x??change.upsert?.[0]?.points?.at(-1)?.x,4,"Latest unsent point must not be discarded");
 ws.emit({type:"ink_commit_ack",request_id:last.request_id,version:v+3});
 assert.equal((await stream.done).version,v+3);assert.deepEqual(acks,[v+1,v+2,v+3]);
 channel();await Promise.resolve();
}
console.log("Legacy ink and erase contention: visual relay immediate, self/hover unaffected, latest local stroke persisted.");

// Exercise the negotiated idle lease with an advanced wall clock, without a ten-minute real wait.
{
 const idleEnv=await loadSelfhost(true);
 const idleApi=idleEnv.api;
 await idleApi.selfhostLogin("teacher@example.test","test-password");
 const notices=[];
 const originalNow=Date.now;
 let clock=originalNow();
 Date.now=()=>clock;
 let stop;
 try {
   stop=idleApi.selfhostSubscribeBoard("board-1",()=>{},()=>{},frame=>notices.push(frame.type),{visible:true,idle:true});
   await new Promise(resolve=>setTimeout(resolve,0));
   const first=idleEnv.sockets.at(-1);
   first.open();
   assert.equal(first.sent[0].idle_age_ms,0);
   assert.equal(first.sent[0].background_idle,true);
   assert.equal(first.sent[0].background,false);
   first.emit({type:"ready",version:1,idle_lease:true,background_idle:true});
   assert.equal(first.sent.at(-1).type,"activity");
   assert.equal(first.sent.at(-1).background,false);
   clock+=3600000;
   idleApi.selfhostSetBoardBackground("board-1",clock);
   assert.equal(first.sent.at(-1).background,true);
   assert.equal(first.sent.at(-1).idle_age_ms,0);
   clock+=599999;
   idleApi.selfhostSetBoardBackground("board-1",null);
   assert.equal(first.sent.at(-1).background,false);
   assert.equal(idleEnv.sockets.length,1,"Short background return must preserve the socket");
   assert.equal(first.readyState,1);
   idleApi.selfhostSetBoardBackground("board-1",clock);
   clock+=600000;
   first.onclose({code:4410});
   assert.ok(notices.includes("idle_timeout"));
   assert.equal(first.readyState,3);
   await new Promise(resolve=>setTimeout(resolve,350));
   assert.equal(idleEnv.sockets.length,1,"Idle closure must not reconnect in background");
   idleApi.selfhostSetBoardBackground("board-1",null);
   await new Promise(resolve=>setTimeout(resolve,0));
   assert.equal(idleEnv.sockets.length,2,"Foreground return must reconnect without a click");
   const second=idleEnv.sockets.at(-1);
   second.open();
   assert.equal(second.sent[0].idle_age_ms,0);
   assert.equal(second.sent[0].background,false);
   second.emit({type:"ready",version:2,idle_lease:true,background_idle:true});
 } finally {stop?.();Date.now=originalNow;await Promise.resolve();}
 console.log("Background-only lease: unlimited foreground, uninterrupted short return, automatic wake after ten minutes.");
}

// Simulate false offline network state, stale WebSocket auth and the room
// presence handshake without relying on real network or 10-minute timers.
{
 const recovery=await loadSelfhost(true);
 await recovery.api.selfhostLogin("teacher@example.test","test-password");
 recovery.nav.onLine=false;
 const states=[];
 const stop=recovery.api.selfhostSubscribeBoard("board-1",()=>{},status=>states.push(status),()=>{},
   {visible:true,idle:true});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(recovery.sockets.length,1,"False browser offline must not suppress an attempted WS");
 const first=recovery.sockets[0];first.open();
 first.emit({type:"ready",version:1,idle_lease:true});
 assert.notEqual(states.at(-1),"online","Wait for room presence after WS ready");
 first.emit({type:"presence_state",users:[{user_id:"teacher",name:"Teacher",role:"owner"}]});
 assert.equal(states.at(-1),"online");
 first.reject(4401);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(recovery.refreshCount(),1,"Reject a bearer only once");
 assert.equal(recovery.sockets.length,2,"Renewed auth reconnects despite navigator.onLine=false");
 const second=recovery.sockets[1];second.open();
 assert.equal(second.sent[0].token,"token-refreshed");
 second.emit({type:"ready",version:1,idle_lease:true});
 second.emit({type:"presence_state",users:[{user_id:"teacher",name:"Teacher",role:"owner"}]});
 assert.equal(states.at(-1),"online");
 second.reject(1006);
 assert.equal(states.at(-1),"reconnecting");
 await new Promise(resolve=>setTimeout(resolve,350));
 assert.equal(recovery.sockets.length,3,"Automatic retry must survive a false offline flag");
 const third=recovery.sockets[2];third.open();
 third.emit({type:"ready",version:2,idle_lease:true});
 third.emit({type:"presence_state",users:[]});
 assert.equal(states.at(-1),"online","Empty but valid room snapshot is connected");
 stop();await Promise.resolve();
 assert.equal(third.readyState,3);
 console.log("Reconnect regression: false offline, bearer refresh, room readiness and retry passed.");
}

// A live-authorization timeout closes 1013. A sent checkpoint may have
// committed before that close; later speculative frames must be reconciled,
// never reported as saved or resent as an old write on another transport.
{
 const recovery=await loadSelfhost(true);
 await recovery.api.selfhostLogin("teacher@example.test","test-password");
 const versions=[];
 const states=[];
 const channel=recovery.api.selfhostSubscribeBoard("board-1",version=>versions.push(version),status=>states.push(status));
 try{
   await new Promise(resolve=>setTimeout(resolve,0));
   const ws=recovery.sockets[0];ws.open();
   ws.emit({type:"ready",version:7,durable_ink_commits:true,ink_commit_chain:true});
   const request={expected_version:7,ink_gesture:"stroke",delta:{items:{upsert:[{id:"stroke",kind:"pen",points:[{x:1,y:2}]}]}}};
   const first=channel.commitInk(request);
   const second=channel.commitInk({...request,expected_version:8,after_request_id:first.requestId});
   assert.ok(first&&second);
   const failed=Promise.allSettled([first,second]);
   ws.reject(1013);
   assert.equal(states.at(-1),"reconnecting");
   for(const result of await failed){
     assert.equal(result.status,"rejected");
     assert.equal(result.reason.status,409,"Recover uncertain write via version reconciliation");
   }
   assert.equal(channel.commitInk(request),null);
   await new Promise(resolve=>setTimeout(resolve,350));
   const next=recovery.sockets[1];assert.ok(next,"Expect bounded reconnect");
   next.open();
   assert.equal(recovery.refreshCount(),0,"A temporary DB delay must not rotate credentials");
   assert.equal(next.sent[0].token,"token-first");
   next.emit({type:"ready",version:8,durable_ink_commits:true,ink_commit_chain:true});
   assert.equal(states.at(-1),"online");
   assert.deepEqual(versions,[7,8],"Notice the durable first checkpoint after a lost ACK");
   assert.ok(!next.sent.some(frame=>frame.type==="ink_commit"),"Never replay an old checkpoint after reconnect");
   assert.ok(!recovery.records.some(frame=>["PUT","PATCH"].includes(frame.method)),"Never silently retry over HTTP");
 } finally {channel();await Promise.resolve();}
}

// A late pong must not tear down a socket that is still delivering revisions.
{
 const timers=new Map();let seq=0;
 const hooks={
   setTimeout(fn,delay,...args){
     if(delay===8000){const id={fake:++seq};timers.set(id,{fn:()=>fn(...args),delay});return id;}
     return setTimeout(fn,delay,...args);
   },
   clearTimeout(id){if(timers.has(id))timers.delete(id);else clearTimeout(id);},
   setInterval(fn,delay){const id={fake:++seq};timers.set(id,{fn,delay,interval:true});return id;},
   clearInterval(id){timers.delete(id);}
 };
 const heartbeat=await loadSelfhost(true,"web",hooks);
 await heartbeat.api.selfhostLogin("teacher@example.test","test-password");
 const board="heartbeat-board";
 const end=heartbeat.api.selfhostStartBoardJournal(board,"owner");
 const states=[];
 const channel=heartbeat.api.selfhostSubscribeBoard(board,()=>{},s=>states.push(s));
 try{
   await new Promise(resolve=>setTimeout(resolve,0));
   const ws=heartbeat.sockets[0];ws.open();
   ws.emit({type:"ready",version:1,socket_diagnostics:true});
   const fire=delay=>{
     const entry=[...timers].find(([,v])=>v.delay===delay);assert.ok(entry);
     if(!entry[1].interval)timers.delete(entry[0]);entry[1].fn();
   };
   fire(20000);
   ws.emit({type:"document_changed",version:2});
   fire(8000);
   assert.equal(ws.readyState,1,"Incoming revision proves socket liveness despite delayed pong");
   assert.equal(states.at(-1),"online");
   fire(20000);fire(8000);
   assert.equal(ws.readyState,3,"A silent socket still reconnects");
   assert.equal(states.at(-1),"reconnecting");
   end();await heartbeat.api.selfhostExportBoardSync(board);
   const rows=heartbeat.records.filter(r=>r.method==="POST"&&r.path.endsWith("/sync-journal")).flatMap(r=>r.body.events);
   assert.deepEqual(rows.filter(r=>r.event==="socket_diagnostic").map(r=>r.socket_reason),["pong_delayed","heartbeat_timeout"]);
 }finally{channel();end();await Promise.resolve();}
}

// Scheduled renewal must preserve pending permanent writes, with a hard
// bound before expiry; use controlled timers rather than a 14-minute sleep.
{
 const timers=new Map();let seq=0;
 const hooks={
   setTimeout(fn,delay,...args){
     if(delay>=830000&&delay<=840000||delay===250){const id={fake:++seq};timers.set(id,{fn:()=>fn(...args),delay});return id;}
     return setTimeout(fn,delay,...args);
   },
   clearTimeout(id){if(timers.has(id))timers.delete(id);else clearTimeout(id);}
 };
 const renewal=await loadSelfhost(true,"web",hooks);
 const originalNow=Date.now;
 let channel;
 try{
   const session=await renewal.api.selfhostLogin("teacher@example.test","test-password");
   channel=renewal.api.selfhostSubscribeBoard("renewal-board",()=>{},()=>{});
   await new Promise(resolve=>setTimeout(resolve,0));
   const ws=renewal.sockets[0];ws.open();
   ws.emit({type:"ready",version:1,durable_ink_commits:true,ink_commit_chain:true});
   const pending=channel.commitInk({expected_version:1,ink_gesture:"a",delta:{items:{upsert:[{id:"a",kind:"pen"}]}}});
   assert.ok(pending);
   Date.now=()=>session.expires_at*1000-59000;
   const fire=delay=>{
     const entry=[...timers].find(([,v])=>delay(v.delay));assert.ok(entry);
     timers.delete(entry[0]);entry[1].fn();
   };
   fire(delay=>delay>=830000);
   assert.equal(ws.readyState,1,"Do not disconnect during an in-flight save");
   assert.equal(renewal.refreshCount(),0);
   assert.equal(channel.canCommitInk(),false,"Renewal must drain instead of accepting more writes");
   assert.equal((await renewal.api.selfhostSession()).access_token,session.access_token,"HTTP reads cannot revoke an in-flight write");
   assert.equal(renewal.refreshCount(),0);
   ws.emit({type:"ink_commit_ack",request_id:pending.requestId,version:2});
   assert.equal((await pending).version,2);
   fire(delay=>delay===250);
   await new Promise(resolve=>setTimeout(resolve,0));
   assert.equal(renewal.refreshCount(),1);
   assert.equal(renewal.sockets.length,2);
   assert.equal(ws.readyState,3);
 }finally{channel?.();Date.now=originalNow;await Promise.resolve();}
}
{
 const clock={at:1000,serverMs:20000,uncertainty:50};
 assert.equal(api.selfhostEstimateDelivery(clock,1200,20100),100);
 assert.equal(api.selfhostEstimateDelivery(clock,1200,20230),0);
 assert.equal(api.selfhostEstimateDelivery(clock,1200,20300),null);
 assert.equal(api.selfhostEstimateDelivery(clock,62000,20100),null);
}

/** A student's ordinary object creation must not reserialize a teacher's
 * legacy default fields, and moving an object must preserve unknown metadata. */
{
 const raw={version:1,title:"Lesson",items:[{id:"teacher",kind:"shape",x:1,y:2,unknown:"keep"}]};
 const canonical={version:1,title:"Lesson",subject:"",items:[{id:"teacher",kind:"shape",x:1,y:2,shapeType:"rounded"}]};
 const next={...canonical,subject:"unrelated subject",items:[{...canonical.items[0],x:5},{id:"pupil",kind:"sticky",createdBy:"student"}]};
 const projected=api.projectStudentDocument(raw,canonical,next);
 assert.deepEqual(JSON.parse(JSON.stringify(projected.items)),[{id:"teacher",kind:"shape",x:5,y:2,unknown:"keep"},{id:"pupil",kind:"sticky",createdBy:"student"}]);
 assert.equal(projected.subject,undefined);
 const delta=api.diffSelfhostDocument(raw,projected);
 assert.equal(delta.items.upsert.length,2);
 const addedOnly=api.projectStudentDocument(raw,canonical,{...canonical,items:[canonical.items[0],next.items[1]]});
 assert.deepEqual(JSON.parse(JSON.stringify(api.diffSelfhostDocument(raw,addedOnly).items.upsert)),[next.items[1]]);
}

{
 const boardModelSource=readFileSync(new URL("../src/boardModel.ts",import.meta.url),"utf8");
 const block=boardModelSource.slice(boardModelSource.indexOf("const persistedGraphKeys"),boardModelSource.indexOf("function persistedGraphData"));
 assert.match(block,/"subjectBoardStandalone"/,"Standalone subject object must survive parsing and remote reload");
}

// UTC traces are opt-in, correlate sender and receiver, and never contain geometry.
{
 const env=await loadSelfhost(true);
 const api=env.api;
 await api.selfhostLogin("teacher@example.test","test-password");
 const board="trace-board";
 const finish=api.selfhostStartBoardJournal(board,"owner");
 const channel=api.selfhostSubscribeBoard(board,()=>{},()=>{},()=>{});
 await new Promise(resolve=>setTimeout(resolve,0));
 const ws=env.sockets[0];ws.open();ws.emit({type:"ready",version:1,sync_trace:true});
 const ping=ws.sent.at(-1);assert.equal(ping.type,"ping");
 ws.emit({type:"pong",version:1,server_time_ms:Date.now()});
 assert.ok(channel.sendEvent({type:"object_transform",client_id:"client",seq:1,finished:false,items:[{id:"private-geometry",x:42}]}));
 const frame=ws.sent.at(-1);
 assert.ok(frame.sync_trace.trace_id);
 assert.equal(frame.sync_trace.sender_clock,"server");
 for(let seq=2;seq<=100;seq++)assert.ok(channel.sendEvent({type:"object_transform",client_id:"client",seq,finished:false,items:[{id:"private-geometry",x:42}]}));
 assert.ok(ws.sent.filter(r=>r.type==="object_transform"&&r.sync_trace).length<=2,"Busy pointer packets remain deliverable but tracing is bounded");
 api.selfhostJournalRevisionReceived(board,{version:2,updated_by:"00000000-0000-4000-8000-000000000001",updated_at:new Date().toISOString()});
 api.selfhostJournalRevisionApplied(board,{version:2,updated_by:"00000000-0000-4000-8000-000000000001"});
 ws.emit({...frame,sync_trace:{...frame.sync_trace,unexpected_payload:"never-copy-private-metadata"},user_id:"00000000-0000-4000-8000-000000000001",name:"Peer",role:"editor",server_received_at_ms:Date.now(),server_relay_at_ms:Date.now()});
 finish();await api.selfhostExportBoardSync(board);
 const batches=env.records.filter(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").flatMap(r=>r.body.events).filter(r=>r.event==="action_trace_batch");
 const traces=batches.flatMap(r=>r.traces);
 assert.ok(traces.some(r=>r.phase==="sent"&&r.trace_id===frame.sync_trace.trace_id));
 assert.ok(traces.some(r=>r.phase==="received"&&r.trace_id===frame.sync_trace.trace_id));
 assert.ok(traces.some(r=>r.kind==="document_revision"&&r.phase==="received"&&r.version===2));
 assert.ok(traces.some(r=>r.kind==="document_revision"&&r.phase==="applied"&&r.version===2));
 assert.ok(!JSON.stringify(traces).includes("private-geometry"));
 assert.ok(!JSON.stringify(traces).includes("never-copy-private-metadata"),"Trace serialization must select fields, not copy unknown network data");
 channel();await Promise.resolve();
}


// Preserve an existing empty ink array on ordinary student checkpoints.
{
 const before={version:1,title:"Legacy",ink:[],items:[]};
 const baseline={version:1,title:"Legacy",items:[]};
 const next={...baseline,items:[{id:"new-ink",kind:"pen",createdBy:"student"}]};
 const projected=api.projectStudentDocument(before,baseline,next);
 const rawItem={id:"peer",kind:"pen",unknownStoredField:"retain"};
 const canonicalItem={id:"peer",kind:"pen"};
 const projectedShared=api.projectStudentDocument({...before,items:[rawItem]},{...baseline,items:[canonicalItem]},{...next,items:[canonicalItem,...next.items]});
 assert.equal(projectedShared.items[0],rawItem,"Unchanged peer items retain exact stored data and identity");
 assert.deepEqual(JSON.parse(JSON.stringify(projected.ink)),[]);
 assert.ok(!api.diffSelfhostDocument(before,projected).remove);
}


// Failed diagnostics never refresh credentials; logout discards the buffered
// batch, and reopening the same board starts a separate diagnostic session.
{
 const env=await loadSelfhost(true);
 const api=env.api,board="journal-isolation";
 await api.selfhostLogin("teacher@example.test","test-password");
 env.setJournalStatus(401);
 const finish=api.selfhostStartBoardJournal(board,"owner");
 api.selfhostLogBoardSync(board,{event:"save_error",status:409});
 finish();
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(env.refreshCount(),0,"Journal rejection must not rotate credentials");
 assert.equal(env.records.filter(r=>r.method==="POST"&&r.path.endsWith("/sync-journal")).length,1);
 api.clearSelfhostSession();
 await api.selfhostLogin("teacher@example.test","test-password");
 env.setJournalStatus(200);
 const newFinish=api.selfhostStartBoardJournal(board,"owner");
 newFinish();
 await api.selfhostExportBoardSync(board);
 const batches=env.records.filter(r=>r.method==="POST"&&r.path.endsWith("/sync-journal"));
 assert.equal(batches.length,2);
 assert.deepEqual(batches[1].body.events.map(r=>r.event),["session_start","session_end"],"Old account/session queue cannot leak into a new login");
}

// Busy diagnostics promote the existing timer; preserve important failure records.
{
 const timers=new Map();
 const env=await loadSelfhost(true,"web",{setTimeout(fn,delay){const id=setTimeout(()=>{timers.delete(id);fn()},delay);timers.set(id,delay);return id;},clearTimeout(id){timers.delete(id);clearTimeout(id)}});
 const api=env.api,board="journal-pressure";
 await api.selfhostLogin("teacher@example.test","test-password");
 api.selfhostStartBoardJournal(board,"owner");
 assert.ok([...timers.values()].includes(15000),"Sparse journal uses normal interval");
 api.selfhostLogBoardSync(board,{event:"save_error",status:409,version:12});
 for(let i=0;i<520;i++)api.selfhostLogBoardSync(board,{event:"live_dispatch_sample",live_type:"ink_motion",count:1,max_ms:1});
 assert.ok([...timers.values()].includes(5500),"Busy journal advances the existing timer");
 api.selfhostJournalRevisionWaitStarted(board,13,"save_in_flight");
 for(let i=0;i<20;i++)api.selfhostJournalRevisionWaitSettled(board,13+i,13+i,100,"save_in_flight");
 api.selfhostJournalRevisionWaitSettled(board,40,40,700,"save_in_flight");
 await api.selfhostExportBoardSync(board);
 const rows=env.records.filter(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").flatMap(r=>r.body.events);
 assert.ok(rows.some(r=>r.event==="session_start"));
 assert.ok(rows.some(r=>r.event==="save_error"&&r.status===409),"Routine samples cannot evict a recent failure");
 assert.ok(rows.every(r=>r.dropped_count>0),"Evicted records are still counted");
 api.clearSelfhostSession();
}

// Repeated short waits are summarized; an anomalous wait retains its exact duration.
{
 const env=await loadSelfhost(true);
 const api=env.api,board="journal-wait-timing";
 await api.selfhostLogin("teacher@example.test","test-password");
 const finish=api.selfhostStartBoardJournal(board,"owner");
 for(let i=0;i<20;i++){
   api.selfhostJournalRevisionWaitStarted(board,100+i,"save_in_flight");
   api.selfhostJournalRevisionWaitSettled(board,100+i,100+i,100+i,"save_in_flight");
 }
 api.selfhostJournalRevisionWaitStarted(board,120,"save_in_flight");
 api.selfhostJournalRevisionWaitSettled(board,120,120,700,"save_in_flight");
 finish();await api.selfhostExportBoardSync(board);
 const rows=env.records.filter(r=>r.path.endsWith("/sync-journal")&&r.method==="POST").flatMap(r=>r.body.events);
 assert.equal(rows.filter(r=>r.event==="revision_waiting").length,1);
 assert.equal(rows.filter(r=>r.event==="revision_settled").length,1);
 assert.equal(rows.find(r=>r.event==="revision_settled").elapsed_ms,700);
 const sample=rows.find(r=>r.event==="revision_wait_sample");
 assert.equal(sample.count,21);
 assert.equal(sample.expected_version,100);
 assert.equal(sample.version,120);
 assert.equal(sample.max_ms,700);
}

// A room which briefly announces ready then closes must not reset its
// backoff. Duplicate activity/online/focus events cannot interrupt a
// scheduled reconnect or an in-progress handshake.
{
 const timers=new Map();let seq=0;
 const hooks={
   setTimeout(fn,delay,...args){
     if(delay>=240&&delay<=8000){const id={fake:++seq};timers.set(id,{fn:()=>fn(...args),delay});return id;}
     return setTimeout(fn,delay,...args);
   },
   clearTimeout(id){if(timers.has(id))timers.delete(id);else clearTimeout(id);}
 };
 const env=await loadSelfhost(true,"web",hooks);
 await env.api.selfhostLogin("teacher@example.test","test-password");
 const board="storm-board";
 const states=[];
 const stop=env.api.selfhostSubscribeBoard(board,()=>{},s=>states.push(s),()=>{}, {visible:true,idle:true});
 const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
 try{
   await settle();
   for(let round=0;round<4;round++){
     const ws=env.sockets.at(-1);ws.open();
     ws.emit({type:"ready",version:round+1,idle_lease:true});
     ws.emit({type:"presence_state",users:[]});
     assert.equal(states.at(-1),"online");
     ws.reject(round===1?4410:1006);
     assert.equal(states.at(-1),"reconnecting");
     const base=300*2**round;
     const retry=[...timers].find(([,v])=>v.delay>=Math.round(base*.8)&&v.delay<=base);
     assert.ok(retry,"Rapid closure must increase retry delay: "+round);
     const count=env.sockets.length;
     for(let i=0;i<30;i++){
       stop.noteActivity();
       env.listeners.get("online")?.();
       env.listeners.get("focus")?.();
       env.listeners.get("pageshow")?.();
     }
     await settle();
     assert.equal(env.sockets.length,count,"Activity and focus cannot bypass backoff");
     assert.ok(timers.has(retry[0]));
     timers.delete(retry[0]);retry[1].fn();await settle();
     assert.equal(env.sockets.length,count+1);
     for(let i=0;i<10;i++)env.listeners.get("online")?.();
     await settle();
     assert.equal(env.sockets.length,count+1,"Duplicate online events cannot replace an authenticating socket");
   }
   const closed=env.sockets.at(-1);
   closed.open();closed.emit({type:"ready",version:5,idle_lease:true});
   closed.emit({type:"presence_state",users:[]});
   env.nav.onLine=false;env.listeners.get("offline")?.();
   closed.reject(1006);await settle();
   const offlineRetry=[...timers].find(([,v])=>v.delay>=3800&&v.delay<=4800);
   assert.ok(offlineRetry,"Expected the fifth consecutive reconnect backoff");
   const before=env.sockets.length;
   env.nav.onLine=true;env.listeners.get("online")?.();
   for(let i=0;i<30;i++)env.listeners.get("online")?.();
   await settle();
   assert.equal(env.sockets.length,before+1,"Confirmed network restoration releases one scheduled retry");
   assert.ok(!timers.has(offlineRetry[0]),"Old scheduled reconnect cancelled");
   // OS may announce online just before the origin becomes reachable.
   env.sockets.at(-1).reject(1006);await settle();
   const quickRetry=[...timers].find(([,v])=>v.delay>=480&&v.delay<=600);
   assert.ok(quickRetry,"Exactly one short retry after real network restoration");
   for(let i=0;i<30;i++)env.listeners.get("online")?.();
   await settle();assert.ok(timers.has(quickRetry[0]));
   timers.delete(quickRetry[0]);quickRetry[1].fn();await settle();
   assert.equal(env.sockets.length,before+2);
   env.sockets.at(-1).reject(1006);await settle();
   assert.ok([...timers.values()].some(v=>v.delay>=6400&&v.delay<=8000),"Persistent outage must return to bounded backoff");
 }finally{stop();await Promise.resolve();}
 console.log("Reconnect storm regression: bounded jitter, rapid ready/close, premature idle close and duplicate lifecycle events passed.");
}


// A rejected socket is between transports while its bearer refresh waits.
// Lifecycle bursts must not create another stale socket or cancel that
// handshake. Releasing the last listener must invalidate a late refresh.
{
 const env=await loadSelfhost(true);
 await env.api.selfhostLogin("teacher@example.test","test-password");
 const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
 const states=[];
 const stop=env.api.selfhostSubscribeBoard("refresh-race",()=>{},s=>states.push(s),()=>{}, {visible:true,idle:true});
 let release;
 try{
  await settle();
  const first=env.sockets[0];
  first.open();first.emit({type:"ready",version:1,idle_lease:true});
  first.emit({type:"presence_state",users:[]});
  release=env.holdRefresh();
  first.reject(4401);await settle();
  assert.equal(env.refreshCount(),1);
  for(let i=0;i<100;i++){
   env.listeners.get("online")?.();
   env.listeners.get("offline")?.();
   env.listeners.get("focus")?.();
   env.listeners.get("pageshow")?.();
  }
  await settle();
  assert.equal(env.sockets.length,1,"Forced auth refresh must block lifecycle reconnects");
  release();release=undefined;await settle();
  assert.equal(env.sockets.length,2);
  const second=env.sockets[1];second.open();
  assert.equal(second.sent[0].token,"token-refreshed");
  second.emit({type:"ready",version:2,idle_lease:true});
  second.emit({type:"presence_state",users:[]});
  assert.equal(states.at(-1),"online");
  release=env.holdRefresh();
  second.reject(4401);await settle();
  assert.equal(env.refreshCount(),2);
  stop();await settle();
  assert.equal(env.listeners.size,0);
  release();release=undefined;await settle();
  assert.equal(env.sockets.length,2,"Unmount must suppress a late auth refresh reconnect");
  assert.ok(env.sockets.every(ws=>ws.readyState===3));
 }finally{release?.();stop();await settle();}
 console.log("Forced-auth reconnect: 400 lifecycle hints, single refresh, correct bearer and no late socket after unmount.");
}


// HTTP fallback must opt into the same server-side proof as websocket ink.
// A remapped successful ACK is not a local full-document acknowledgement.
{
 const source=readFileSync(new URL("../src/selfhostApi.ts",import.meta.url),"utf8");
 assert.match(source,/path\+\(inkGesture\?"&disjoint_ink_rebase=true&covered_erase_ack=true":""\)/);
 assert.match(source,/if\(result\?\.rebased===true&&inkGesture&&Number\.isSafeInteger\(result\.version\)&&result\.version>expectedVersion\)/);
 assert.match(source,/throw new SelfhostHttpError\(409,[^\n]*"ink_rebased",result\.version,readCoveredRoots\(result\.covered_roots\)\)/);
}


{
 const env=await loadSelfhost(true);
 await env.api.selfhostLogin("teacher@example.test","test-password");
 const id="00000000-0000-4000-8000-000000000004";
 const initial={version:1,title:"Concurrent HTTP",view:{x:0,y:0,zoom:1},items:[]};
 await env.api.selfhostSaveDocument(id,0,initial);
 env.enablePointCapability();
 await env.api.selfhostReadDocument(id,undefined,false);
 env.enableHttpRebase();
 const peer={id:"peer",kind:"pen",text:"",x:0,y:0,width:1,height:1,points:[{x:0,y:0}]};
 const own={...peer,id:"own",x:10};
 env.remoteNativeEdit({items:{upsert:[peer]}});
 await assert.rejects(env.api.selfhostSaveDocument(id,1,{...initial,items:[own]},"own"),
   error=>error.code==="ink_rebased"&&error.committedVersion===3);
 const request=env.records.findLast(r=>r.path.endsWith("/document")&&r.method==="PATCH");
 assert.ok(request.query.includes("disjoint_ink_rebase=true"));
 const recovered=await env.api.selfhostReadDocument(id);
 assert.deepEqual([...recovered.document.items].map(i=>i.id).sort(),["own","peer"]);
 console.log("HTTP fallback: remapped durable ACK and authoritative reconciliation verified.");
}


// HTTP may confirm a covered erase at expected+1 without a new revision.
{
 const env=await loadSelfhost(true);
 await env.api.selfhostLogin("teacher@example.test","test-password");
 const id="00000000-0000-4000-8000-000000000004";
 const old={id:"old",kind:"pen",text:"",x:0,y:0,width:1,height:1,points:[{x:0,y:0}]};
 const initial={version:1,title:"Concurrent covered",view:{x:0,y:0,zoom:1},items:[old]};
 await env.api.selfhostSaveDocument(id,0,initial);
 env.enablePointCapability();
 await env.api.selfhostReadDocument(id,undefined,false);
 env.enableHttpCovered();
 env.remoteNativeEdit({items:{remove:["old"]}});
 await assert.rejects(env.api.selfhostSaveDocument(id,1,{...initial,items:[]},"erase:covered"),
  e=>e.code==="ink_rebased"&&e.committedVersion===2&&e.coveredRoots[0]==="old");
 assert.equal((await env.api.selfhostReadDocument(id)).version,2);
 console.log("HTTP fallback: covered erase at expected+1 reconciles without writing a revision or restoring peer ink");
}


/* Membership write fence: already-transmitted commits still deliver their
 * ACKs; pending preparation, authentication or fallback may not transmit
 * under an expired membership generation (even after edit access returns).
 */
{
  const fresh=async()=>{
    const env=await loadSelfhost(true),api=env.api;
    await api.selfhostLogin("teacher@example.test","test-password");
    const board=await api.selfhostCreateBoard("Нативная доска");
    const base={version:1,title:"Нативная доска",view:{x:0,y:0,zoom:1},items:[]};
    return {env,api,id:board.id,base};
  };
  const writes=env=>env.records.filter(r=>r.path.endsWith("/document")&&["PUT","PATCH"].includes(r.method));
  const until=async(predicate,label)=>{
    const deadline=Date.now()+5000;
    while(!predicate()){
      assert.ok(Date.now()<deadline,"Timed out: "+label);
      await new Promise(resolve=>setTimeout(resolve,1));
    }
  };
  const fenced=error=>error.message==="membership_write_fenced";
  function generation(){
    let current=0,open=true;
    const captured=current;
    return {canSend:()=>open&&current===captured,
      downgrade:()=>{open=false;current++},
      regrant:()=>{open=true;current++}};
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation();
    fence.downgrade();
    await assert.rejects(api.selfhostSaveDocument(id,0,base,undefined,undefined,undefined,fence.canSend),fenced);
    assert.equal(writes(env).length,0,"Closed fence cannot send first PUT");
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation();
    const saved=JSON.parse(env.storage.get("lektrus.selfhost.session.v1"));
    env.storage.set("lektrus.selfhost.session.v1",JSON.stringify({...saved,expires_at:1}));
    const release=env.holdRefresh();
    const attempt=api.selfhostSaveDocument(id,0,base,undefined,undefined,undefined,fence.canSend);
    const rejected=assert.rejects(attempt,fenced);
    await until(()=>env.refreshCount()===1,"initial auth refresh before write");
    fence.downgrade();fence.regrant();release();await rejected;
    assert.equal(writes(env).length,0,"Expired generation cannot send first HTTP request after auth");
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation();
    env.rejectNextNativeWrite(401);
    const release=env.holdRefresh();
    const attempt=api.selfhostSaveDocument(id,0,base,undefined,undefined,undefined,fence.canSend);
    const rejected=assert.rejects(attempt,fenced);
    await until(()=>env.refreshCount()===1,"transport 401-triggered auth refresh");
    assert.equal(writes(env).length,1);
    fence.downgrade();fence.regrant();release();await rejected;
    assert.equal(writes(env).length,1,"Do not replay rejected old write after refresh and regrant");
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation();
    await api.selfhostSaveDocument(id,0,base);
    const release=env.holdNativeRead();
    const independent=env.forkApi();
    const attempt=independent.selfhostSaveDocument(id,1,{...base,title:"Held draft"},undefined,undefined,base,fence.canSend);
    const rejected=assert.rejects(attempt,fenced);
    await until(()=>env.records.some(r=>r.path.endsWith("/document")&&r.method==="GET"),"student projection base read");
    fence.downgrade();release();await rejected;
    assert.equal(writes(env).length,1,"No write after a fenced student-base read");
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation();
    await api.selfhostSaveDocument(id,0,base);
    env.rejectNextNativeWrite(405);
    const release=env.holdNativeWriteReply();
    const attempt=api.selfhostSaveDocument(id,1,{...base,title:"Held delta"},undefined,undefined,undefined,fence.canSend);
    const rejected=assert.rejects(attempt,fenced);
    await until(()=>writes(env).length===2,"PATCH awaiting compatibility response");
    assert.equal(writes(env).at(-1).method,"PATCH");
    fence.downgrade();fence.regrant();release();await rejected;
    assert.equal(writes(env).length,2,"A fenced PATCH must not fall through to full PUT");
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation(),release=env.holdNativeWriteReply();
    const attempt=api.selfhostSaveDocument(id,0,base,undefined,undefined,undefined,fence.canSend);
    await until(()=>writes(env).length===1,"accepted HTTP write ACK still outstanding");
    fence.downgrade();release();
    assert.equal((await attempt).version,1,"An accepted ACK is not discarded by the fence");
    assert.equal((await api.selfhostReadDocument(id,undefined,false)).version,1);
  }
  {
    const {env,api,id,base}=await fresh(),fence=generation();
    const v=(await api.selfhostSaveDocument(id,0,base)).version;
    env.enablePointCapability();await api.selfhostReadDocument(id,undefined,false);
    const channel=api.selfhostSubscribeBoard(id,()=>{},()=>{});
    await new Promise(resolve=>setTimeout(resolve,0));
    const ws=env.sockets.at(-1);ws.open();ws.emit({type:"ready",version:v,durable_ink_commits:true,ink_commit_chain:true});
    const doc=n=>({...base,items:[{id:"fenced-stroke",kind:"pen",x:0,y:0,width:40,height:10,color:"#000000",weight:2,points:Array.from({length:n},(_,i)=>({x:i,y:0}))}]});
    const acks=[];
    const stream=api.selfhostStartInkPipeline(id,v,doc(1),"fenced-stroke",undefined,x=>acks.push(x),undefined,undefined,fence.canSend);
    assert.ok(stream);assert.ok(stream.offer(doc(2),undefined,x=>acks.push(x)));
    const commits=()=>ws.sent.filter(f=>f.type==="ink_commit");
    const sent=commits();
    assert.equal(sent.length,2);
    fence.downgrade();fence.regrant();
    assert.equal(stream.offer(doc(3),undefined,()=>{}),false,"Old pipeline cannot offer after access returns");
    assert.equal(commits().length,2);
    for(const [i,frame] of sent.entries())ws.emit({type:"ink_commit_ack",request_id:frame.request_id,version:v+1+i});
    assert.equal((await stream.done).version,v+2);
    assert.deepEqual(acks,[v+1,v+2],"Both already submitted checkpoints retain their ACKs");
    assert.equal(api.selfhostStartInkPipeline(id,v+2,doc(3),"fenced-stroke",undefined,()=>{},undefined,undefined,fence.canSend),null);
    assert.equal(commits().length,2);
    channel();await Promise.resolve();
  }
  console.log("Membership write fence: pre-auth, auth retry, held read, 405 fallback blocked; transmitted HTTP and WebSocket ACKs retained.");
}


// A fresh membership read must not share an outstanding ordinary conflict
// read, even at the same document version. Late old reads cannot regress the
// client's wire base after role recovery has observed an accepted write.
{
  const env=await loadSelfhost(true),api=env.api;
  await api.selfhostLogin("teacher@example.test","test-password");
  const id=(await api.selfhostCreateBoard("Нативная доска")).id;
  const base={version:1,title:"Нативная доска",view:{x:0,y:0,zoom:1},items:[]};
  await api.selfhostSaveDocument(id,0,base);
  const reads=()=>env.records.filter(r=>r.path.endsWith("/document")&&r.method==="GET");
  const until=async(predicate,label)=>{const end=Date.now()+5000;while(!predicate()){assert.ok(Date.now()<end,label);await new Promise(r=>setTimeout(r,1));}};
  const release=env.holdCapturedNativeRead();
  const stale=api.selfhostReadReconcileDocument(id,1);
  await until(()=>reads().length===1,"wait for stale ordinary read");
  env.setNativeEntryRole("viewer");
  const same=await api.selfhostReadDocument(id,undefined,false,true);
  assert.equal(same.version,1);assert.equal(same.board.role,"viewer");assert.equal(reads().length,2);
  assert.ok(reads().at(-1).query.includes("include_board=true"));
  assert.ok(!reads().at(-1).query.includes("since_version"));
  env.setNativeEntryRole("editor");
  let open=true;const permit=()=>open;
  const updated={...base,items:[{id:"accepted-prefix",kind:"pen",points:[{x:1,y:2}],x:0,y:0,width:20,height:10,color:"#000",weight:2}]};
  const releaseWrite=env.holdNativeWriteReply();
  const accepted=api.selfhostSaveDocument(id,1,updated,undefined,undefined,undefined,permit);
  await until(()=>env.records.filter(r=>r.path.endsWith("/document")&&["PUT","PATCH"].includes(r.method)).length===2,"write reached server");
  open=false;env.setNativeEntryRole("viewer");releaseWrite();assert.equal((await accepted).version,2);
  const fresh=await api.selfhostReadDocument(id,undefined,false,true);
  assert.equal(fresh.version,2);assert.equal(fresh.board.role,"viewer");assert.equal(fresh.document.items[0].id,"accepted-prefix");
  release();assert.equal((await stale).version,1);
  const next=await api.selfhostReadDocument(id);
  assert.equal(next.version,2);assert.equal(next.document.items[0].id,"accepted-prefix");
  assert.ok(reads().at(-1).query.includes("since_version=2"),"Late read cannot regress durable writer baseline");
  console.log("Membership independent fresh reads: equal version sees new role; held pre-fence read cannot replace later accepted base.");
}

// Preserve ACKs from accepted checkpoints even if a successor was rejected
// after access changed. Ordinary offline still retries under its unchanged
// generation; no quarantining purely because the transport went offline.
{
 const env=await loadSelfhost(true),api=env.api;
 await api.selfhostLogin("teacher@example.test","test-password");
 const id=(await api.selfhostCreateBoard("Нативная доска")).id;
 const base={version:1,title:"Нативная доска",view:{x:0,y:0,zoom:1},items:[]};
 const v=(await api.selfhostSaveDocument(id,0,base)).version;
 env.enablePointCapability();await api.selfhostReadDocument(id,undefined,false);
 const channel=api.selfhostSubscribeBoard(id,()=>{},()=>{});
 await new Promise(resolve=>setTimeout(resolve,0));
 const ws=env.sockets.at(-1);ws.open();ws.emit({type:"ready",version:v,durable_ink_commits:true,ink_commit_chain:true});
 let epoch=0;const sameEpoch=()=>epoch===0;
 const doc=n=>({...base,items:[{id:"stroke",kind:"pen",x:0,y:0,width:40,height:10,color:"#000000",weight:2,points:Array.from({length:n},(_,i)=>({x:i,y:0}))}]});
 const acks=[];const stream=api.selfhostStartInkPipeline(id,v,doc(1),"stroke",undefined,n=>acks.push(n),undefined,undefined,sameEpoch);
 assert.ok(stream);assert.ok(stream.offer(doc(2),undefined,n=>acks.push(n)));
 const rejected=assert.rejects(stream.done,e=>e.status===403);
 const sent=ws.sent.filter(f=>f.type==="ink_commit");assert.equal(sent.length,2);
 epoch++;ws.emit({type:"ink_commit_ack",request_id:sent[0].request_id,version:v+1});
 ws.emit({type:"ink_commit_ack",request_id:sent[1].request_id,status:403,detail:"read_only"});
 await rejected;assert.deepEqual(acks,[v+1]);assert.equal(stream.offer(doc(3),undefined,()=>{}),false);
 channel();await Promise.resolve();

 const offline=await loadSelfhost(true),offlineApi=offline.api;await offlineApi.selfhostLogin("teacher@example.test","test-password");
 const offlineId=(await offlineApi.selfhostCreateBoard("Нативная доска")).id;
 const permit=()=>true;
 offline.nav.onLine=false;offline.rejectNextNativeWrite(503);
 await assert.rejects(offlineApi.selfhostSaveDocument(offlineId,0,doc(1),undefined,undefined,undefined,permit),e=>e.status===503);
 offline.nav.onLine=true;
 assert.equal((await offlineApi.selfhostSaveDocument(offlineId,0,doc(2),undefined,undefined,undefined,permit)).version,1);
 assert.equal((await offlineApi.selfhostReadDocument(offlineId,undefined,false)).document.items[0].points.length,2);
 console.log("Membership late partial ACK and ordinary network recovery: accepted prefix ACK retained, denied suffix not resent, same-generation offline retry remains normal.");
}

// A real parser normalization can add six optional default fields to EVERY
// untouched sticky after the first foreign revision. Owner ink checkpoints
// must preserve the authoritative wire representation, without discarding real
// style changes, geometry/ink, board metadata or malformed values.
{
 const env=await loadSelfhost(true),api=env.api;
 await api.selfhostLogin("teacher@example.test","test-password");
 const id=(await api.selfhostCreateBoard("Нативная доска")).id;
 const source=readFileSync(new URL("../src/boardModel.ts",import.meta.url),"utf8");
 const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const model={};new Function("exports",compiled)(model);
 const mark=(id,n=1)=>({id,kind:"pen",color:"#002244",weight:.01,points:Array.from({length:n},(_,i)=>({x:.1+i*.01,y:.2}))});
 const cards=Array.from({length:12},(_,i)=>({id:`c${i}`,kind:"sticky",text:"",color:"#fff3a6",x:i*250,y:0,width:220,height:170,
  stickerInk:Array.from({length:8},(_,j)=>mark(`p${i}-${j}`,13))}));
 // The first card has one already persisted explicit default; the other
 // eleven old cards omit all six. This must not rewrite either representation.
 cards[0].fontWeight="normal";
 const initial={version:1,title:"Нативная доска",subject:"",view:{x:0,y:0,zoom:1},background:{mode:"dots",color:"#f7f7f8",opacity:100},backgroundShared:true,items:cards};
 let version=(await api.selfhostSaveDocument(id,0,initial)).version;
 env.enablePointCapability();await api.selfhostReadDocument(id,undefined,false);
 const actualModel=model.parseDocument(JSON.stringify(initial));
 const defaults={textAlign:"left",fontWeight:"normal",fontStyle:"normal",textDecoration:"none",textList:"none",lineHeight:1.45};
 for(const c of actualModel.items)for(const [field,value] of Object.entries(defaults))assert.equal(c[field],value);
 const parsed=model.parseDocument(JSON.stringify(initial));
 // Exact production parser, not a manually constructed surrogate.
 const growing={...parsed.items[7],stickerInk:[...parsed.items[7].stickerInk,mark("new-mark")]};
 const first={...parsed,view:{x:3,y:9,zoom:1.2},preview:"fresh-preview",items:parsed.items.map(c=>c.id===growing.id?growing:c)};
 delete first.items[0].fontWeight; // Explicit-default -> omitted also equivalent.
 const frozen=JSON.stringify(first);
 assert.equal(api.diffSelfhostDocument(initial,first).items.upsert.length,12,"Reproduced production false upserts before wire preservation");
 version=(await api.selfhostSaveDocument(id,version,first,"new-mark")).version;
 assert.equal(JSON.stringify(first),frozen,"Projection cannot mutate local snapshot");
 const req=env.records.findLast(r=>r.path.endsWith("/document")&&r.method==="PATCH");
 assert.deepEqual(req.body.delta.items.upsert.map(c=>c.id),[growing.id]);
 assert.deepEqual(req.body.delta.set.view,first.view);assert.equal(req.body.delta.set.preview,"fresh-preview");
 const expected={...cards[7],stickerInk:growing.stickerInk};assert.deepEqual(req.body.delta.items.upsert[0],expected);
 const saved=(await api.selfhostReadDocument(id,undefined,false)).document;
 assert.deepEqual([...saved.items].map(c=>JSON.parse(JSON.stringify(c))),cards.map((c,i)=>i===7?expected:c));
 // Real styles, explicit null, arbitrary values and unrelated fields remain
 // changes: only exact known defaults are projected away. A new sticky is
 // never normalized against a different identity. HTTP 405 fallback must use
 // the same wire-preserved document and keep legitimate metadata.
 const changed={...model.parseDocument(JSON.stringify(saved)),title:"New title",subject:"Real subject",preview:"second-preview",view:{x:4,y:11,zoom:1.3}};
 changed.items[0]={...changed.items[0],textAlign:"center"};
 changed.items[1]={...changed.items[1],fontStyle:null};
 changed.items[2]={...changed.items[2],lineHeight:1.75};
 changed.items[3]={...changed.items[3],textList:"disc",x:112};
 changed.items[4]={...changed.items[4],opacity:1,locked:true};
 changed.items[5]={...changed.items[5],fontWeight:0};
 changed.items.push({...changed.items[6],id:"new-card"});
 env.rejectNextNativeWrite(405);
 version=(await api.selfhostSaveDocument(id,version,changed,"new-mark")).version;
 const full=env.records.findLast(r=>r.path.endsWith("/document")&&r.method==="PUT").body.document;
 assert.equal(full.title,"New title");assert.equal(full.subject,"Real subject");assert.equal(full.preview,"second-preview");assert.deepEqual(full.view,changed.view);
 assert.equal(full.items[0].textAlign,"center");assert.equal(full.items[1].fontStyle,null);assert.equal(full.items[2].lineHeight,1.75);
 assert.equal(full.items[3].x,112);assert.equal(full.items[3].textList,"disc");assert.equal(full.items[4].opacity,1);assert.equal(full.items[4].locked,true);assert.equal(full.items[5].fontWeight,0);
 assert.deepEqual(full.items[6],cards[6]);assert.deepEqual(full.items.at(-1),changed.items.at(-1));
 // Independent socket pipeline: first and successor preserve wire defaults,
 // use compact suffix, and ACK cache remains the preserved authoritative base.
 const piped=await loadSelfhost(true),papi=piped.api;
 await papi.selfhostLogin("teacher@example.test","test-password");
 const pid=(await papi.selfhostCreateBoard("Нативная доска")).id;
 const pv=(await papi.selfhostSaveDocument(pid,0,initial)).version;
 piped.enablePointCapability();await papi.selfhostReadDocument(pid,undefined,false);
 const channel=papi.selfhostSubscribeBoard(pid,()=>{},()=>{});await new Promise(r=>setTimeout(r,0));
 const ws=piped.sockets.at(-1);ws.open();ws.emit({type:"ready",version:pv,durable_ink_commits:true,ink_commit_chain:true});
 const doc=n=>({...model.parseDocument(JSON.stringify(initial)),items:actualModel.items.map((c,i)=>i===7?{...c,stickerInk:[...c.stickerInk,mark("ink",n)]}:c)});
 const acks=[];const stream=papi.selfhostStartInkPipeline(pid,pv,doc(1),"ink",undefined,n=>acks.push(n));assert.ok(stream);
 assert.ok(stream.offer(doc(2),undefined,n=>acks.push(n)));
 const writes=ws.sent.filter(f=>f.type==="ink_commit");assert.equal(writes.length,2);
 assert.deepEqual(writes[0].delta.items.upsert.map(c=>c.id),["c7"]);
 assert.ok(writes[1].delta.items.point_edits?.length===1);
 for(let i=0;i<2;i++)ws.emit({type:"ink_commit_ack",request_id:writes[i].request_id,version:pv+i+1});
 assert.equal((await stream.done).version,pv+2);assert.deepEqual(acks,[pv+1,pv+2]);
 const third=papi.selfhostStartInkPipeline(pid,pv+2,doc(3),"ink",undefined,n=>acks.push(n));assert.ok(third);
 const thirdWrite=ws.sent.filter(f=>f.type==="ink_commit").at(-1);
 assert.ok(thirdWrite.delta.items.point_edits?.length===1,"Remapped canonical defaults cannot poison ACK cache");
 ws.emit({type:"ink_commit_ack",request_id:thirdWrite.request_id,version:pv+3});assert.equal((await third.done).version,pv+3);
 channel();await Promise.resolve();
 console.log("Owner sticky wire defaults: exact 12-card parser reproduction reduced to one actual upsert; HTTP/full fallback and chained socket ACK preserve all real edits and authoritative style presence.");
}
