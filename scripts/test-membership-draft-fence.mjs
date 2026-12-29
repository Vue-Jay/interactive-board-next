import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const read=name=>readFileSync(new URL("../src/"+name,import.meta.url),"utf8");
const compile=name=>ts.transpileModule(read(name),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const board="00000000-0000-4000-8000-000000000001",actor="00000000-0000-4000-8000-000000000002",other="00000000-0000-4000-8000-000000000003";
const key="doc.board."+board+".account."+actor,otherKey=key.replace(actor,other);
const base={version:1,title:"Урок",view:{x:0,y:0,zoom:1},items:[]};
const doc=id=>({...base,items:[{id,kind:"pen",points:[{x:1,y:2}]}]});
const clean=JSON.stringify(doc("confirmed-prefix"));
const dirtyA=JSON.stringify({...doc("held-suffix-A"),__lektrusDraft:{base,version:4}});
const dirtyB=JSON.stringify({...doc("held-suffix-B"),__lektrusDraft:{base,version:4}});
const locals=new Map(),storageControl={fail:null};
const localStorage={getItem:k=>locals.get(k)??null,setItem:(k,v)=>{if(storageControl.fail?.(k,v))throw Error("quota");locals.set(k,String(v));},removeItem:k=>locals.delete(k)};
function storageAPI(indexedDB=undefined){
 const exports={};
 vm.runInNewContext(compile("boardDraftStorage.ts"),{exports,require:()=>({parseDocument:JSON.parse}),localStorage,indexedDB,
 setTimeout,clearTimeout,Date,JSON});
 return exports;
}
const entries=raw=>JSON.parse(raw).entries.map(x=>x.raw);
// Deterministic localStorage fallback: quota/overlap cannot discard the
// unconfirmed copy, confirmed clean snapshot never becomes a forbidden draft.
{
 const s=storageAPI(),hold=s.permissionHoldKey(key),archive=s.permissionArchiveKey(key);
 assert.equal(await s.readPermissionDraftHold(key),null);
 assert.equal(await s.writeScopedBoardCache(key,dirtyA),true);
 assert.equal(await s.writeScopedBoardCache(otherKey,"FOREIGN"),true);
 assert.equal(await s.markPermissionDraftHold(key,"epoch-1"),true);
 assert.equal(await s.readPermissionDraftHold(key),"epoch-1");
 assert.equal(s.savePermissionDraftImmediately(key,dirtyB),true);
 assert.equal(await s.archivePermissionDraft(key,"epoch-1",dirtyB),true);
 assert.deepEqual(entries(locals.get(archive)),[dirtyB,dirtyA]);
 // No silent loss if archive quota or clean replacement fails.
 storageControl.fail=k=>k===archive;
 assert.equal(await s.sealPermissionDraft(key,"epoch-1","{broken",clean),false);
 assert.equal(locals.get(key),dirtyA);assert.equal(locals.get(hold),"epoch-1");
 storageControl.fail=null;
 assert.equal(await s.markPermissionDraftHold(key,"epoch-2"),true);
 assert.equal(await s.sealPermissionDraft(key,"epoch-1",dirtyA,clean),false);
 assert.equal(await s.sealPermissionDraft(key,"epoch-2",dirtyA,clean),true);
 assert.equal(await s.readPermissionDraftHold(key),null);
 assert.equal(locals.get(key),clean);assert.deepEqual(entries(locals.get(archive)),[dirtyB,dirtyA]);
 assert.equal(locals.get(otherKey),"FOREIGN");
 // Same-revision regrant does not archive a clean prefix or auto-replay.
 assert.equal(await s.markPermissionDraftHold(key,"epoch-3"),true);
 assert.equal(await s.archivePermissionDraft(key,"epoch-3",null),true);
 assert.equal(await s.sealPermissionDraft(key,"epoch-3",null,clean),true);
 assert.deepEqual(entries(locals.get(archive)),[dirtyB,dirtyA]);
 assert.equal(s.readBoardDraft(locals.get(key)),null);
 assert.equal(await s.readPermissionDraftHold(key),null);
 // Normal offline, no observed role change: the ordinary dirty envelope is
 // not caught by permission recovery, and can still be reconciled as before.
 assert.equal(await s.writeScopedBoardCache(key,dirtyB),true);
 assert.equal(await s.readPermissionDraftHold(key),null);
 assert.equal(s.readBoardDraft(await s.readScopedBoardCache(key)).document.items[0].id,"held-suffix-B");
 assert.deepEqual(entries(s.appendPermissionArchive("{damaged",[dirtyA,dirtyA],"2026-01-01")) ,["{damaged",dirtyA]);
 console.log("Permission recovery local fallback: marker, quota, rapid replacement, clean/regrant, ordinary offline and dedup PASS");
}

// Lightweight transaction harness, not a browser or PostgreSQL. Deliver the
// store requests in order, and expose puts only after oncomplete, rolling back
// on abort. This verifies actual production IDB transaction code's settlement.
function fakeIDB(){
 const data=new Map(),control={fail:null,beforeRequest:null};
 let tail=Promise.resolve();
 const db={objectStoreNames:{contains:()=>true},createObjectStore(){},close(){}};
 db.transaction=(_name,mode)=>{
   const requests=[];let active=true,started=false,aborted=false,working;
   let release;const done=new Promise(r=>release=r),gate=tail;tail=done;
   const tx={error:null,objectStore(){return {
     get(k){const r={};requests.push({type:"get",k,r});return r},
     put(v,k){const r={};requests.push({type:"put",k,v,r});return r}
   }},abort(){aborted=true}};
   gate.then(()=>{
      started=true;working=new Map(data);
      function tick(){
        if(aborted){active=false;tx.error=Error("aborted");tx.onabort?.();release();return;}
        const req=requests.shift();
        if(!req){active=false;if(mode==="readwrite"){data.clear();for(const [k,v] of working)data.set(k,v)}tx.oncomplete?.();release();return;}
        control.beforeRequest?.(req);
        if(req.type==="get"){req.r.result=working.get(req.k);req.r.onsuccess?.();}
        else if(control.fail?.(req.k,req.v)){aborted=true;}
        else{working.set(req.k,req.v);req.r.result=req.k;req.r.onsuccess?.();}
        queueMicrotask(tick);
      }
      queueMicrotask(tick);
   });
   return tx;
 };
 return {data,control,api:{open(){const req={result:db};queueMicrotask(()=>req.onsuccess?.());return req}}};
}
{
 locals.clear();const fake=fakeIDB(),s=storageAPI(fake.api),hold=s.permissionHoldKey(key),archive=s.permissionArchiveKey(key);
 assert.equal(await s.writeScopedBoardCache(key,dirtyA),true);
 assert.equal(await s.markPermissionDraftHold(key,"idb-1"),true);
 assert.equal(await s.archivePermissionDraft(key,"idb-1",dirtyB),true);
 assert.deepEqual(entries(fake.data.get(archive)),[dirtyB,dirtyA]);
 fake.control.fail=k=>k===key;
 assert.equal(await s.sealPermissionDraft(key,"idb-1",dirtyB,clean),false);
 assert.equal(fake.data.get(key),dirtyA);assert.equal(fake.data.get(hold),"idb-1");
 assert.deepEqual(entries(fake.data.get(archive)),[dirtyB,dirtyA]);
 // Stale epoch changes while a full server read's seal awaits IndexedDB.
 fake.control.fail=null;let valid=true;
 fake.control.beforeRequest=req=>{if(req.type==="get"&&req.k===archive)valid=false};
 assert.equal(await s.sealPermissionDraft(key,"idb-1",dirtyB,clean,()=>valid),false);
 assert.equal(fake.data.get(key),dirtyA);assert.equal(fake.data.get(hold),"idb-1");
 fake.control.beforeRequest=null;
 assert.equal(await s.markPermissionDraftHold(key,"idb-2"),true);
 assert.equal(await s.sealPermissionDraft(key,"idb-1",dirtyB,clean),false);
 assert.equal(await s.sealPermissionDraft(key,"idb-2",dirtyB,clean),true);
 assert.equal(await s.readPermissionDraftHold(key),null);assert.equal(fake.data.get(key),clean);
 assert.deepEqual(entries(fake.data.get(archive)),[dirtyB,dirtyA]);
 // Account scoped export is exact; it cannot enumerate or replay.
 const recovery={};
 vm.runInNewContext(compile("legacyRetainedRecovery.ts"),{exports:recovery,require:n=>n==="./boardStore"?{boardStorageKey:id=>"doc.board."+id}:s,localStorage});
 fake.data.set(s.permissionArchiveKey(otherKey),"FOREIGN-A");
 locals.set(s.permissionArchiveKey(otherKey),"FOREIGN-B");
 const report=await recovery.inspectPermissionRetainedRecovery(board,actor,"VOLATILE");
 assert.equal(report.records.indexedPermissionArchive.raw,fake.data.get(archive));
 assert.equal(report.records.volatilePermissionDraft.raw,"VOLATILE");
 assert.ok(!JSON.stringify(report).includes("FOREIGN"));
 await assert.rejects(recovery.inspectPermissionRetainedRecovery(board,actor+".other"),/invalid_scope/);
 console.log("Permission IDB transaction harness: atomic archive/clean/hold, abort, stale epoch, exact account export PASS");
}

// Wiring of real mounted editor and fresh authoritative fetch (not merely
// presence-based permission change or an incremental ordinary reconnect).
const editor=read("BoardApp.tsx"),app=read("App.tsx");
assert.match(editor,/rows=>\{membershipTransition\.current\(rows\);setPresenceUsers\(rows\);\}/);
const transition=editor.slice(editor.indexOf("membershipTransition.current=rows=>"),editor.indexOf("// Switching tools invalidates"));
assert.ok(transition.indexOf("fence.epoch++;fence.blocked=true")<transition.indexOf("end(true)"));
assert.match(transition,/if\(!self\)return/);assert.match(transition,/if\(!alreadyRecovering\)/);
assert.match(editor,/while\(remoteSaveInFlight\.current&&current\(\)\)/);
assert.match(editor,/selfhostReadDocument\(boardSummary.id,controller.signal,false,true\)/);
assert.match(editor,/sealPermissionDraft\(storageKey,token,fence.raw,clean,current\)/);
assert.match(editor,/setCommittedProjection\(null\);\s*applyServerDocument\([^]*?true\)/);
assert.match(editor,/if\(!membershipCanSend\(\)\)\{queuedRemoteSnapshot.current=null;return;\}/);
assert.match(app,/if\(permissionHold\)\{/);
assert.ok(app.indexOf("readPermissionDraftHold(key)")<app.indexOf("pending=readBoardDraft(savedRaw"));
console.log("Editor wiring: synchronous own-role fence, ordinary absence, drain + fresh full read, force apply, guarded app replay PASS");
