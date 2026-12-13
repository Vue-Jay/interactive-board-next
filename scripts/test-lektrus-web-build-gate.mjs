import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import ts from "typescript";
const source=readFileSync("src/webBuildGate.ts","utf8");
const loaded="11111111-1111-4111-8111-111111111111";
const next="22222222-2222-4222-8222-222222222222";
const oldUrl="https://lektrus.test/join/"+"a".repeat(64)+"?source=invite#return";
let url=oldUrl, native=false, offline=false, manifest=loaded, status=200, reads=0, replaced=[], reloads=0, fail=false;
const fakeWindow={location:{get href(){return url},replace(value){replaced.push(value)},reload(){reloads++}},history:{state:{keep:1},replaceState(state,_title,value){assert.deepEqual(state,{keep:1});url=value}}};
const fakeFetch=async(path,options)=>{reads++;assert.equal(path,"/web-build.json");assert.equal(options.cache,"no-store");assert.equal(options.redirect,"error");assert.ok(options.signal);if(fail)throw Error("offline");return {ok:status===200,json:async()=>({build:manifest})}};
function create(production=true){
  const compiled=ts.transpileModule(source.replace('import {Capacitor} from "@capacitor/core";','').replaceAll("import.meta.env.PROD",String(production)).replaceAll("import.meta.env.VITE_LEKTRUS_WEB_BUILD",JSON.stringify(loaded)),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  new Function("exports","Capacitor","window","navigator","fetch",compiled)(exports,{isNativePlatform:()=>native},fakeWindow,{get onLine(){return !offline}},fakeFetch);
  return exports;
}
let api=create();
assert.equal(await api.ensureCurrentWebBuild(),"current");
manifest=next;
assert.equal(await api.ensureCurrentWebBuild(()=>false),"cancelled");
assert.equal(replaced.length,0);
assert.equal(await api.ensureCurrentWebBuild(),"reloading");
assert.equal(await api.ensureCurrentWebBuild(),"reloading");
assert.equal(replaced.length,1);
const target=new URL(replaced[0]);
assert.equal(target.pathname,new URL(oldUrl).pathname);
assert.equal(target.searchParams.get("source"),"invite");
assert.equal(target.searchParams.get("__lektrus_build"),next);
assert.equal(target.hash,"#return");
url=target.href;api=create();
assert.equal(await api.ensureCurrentWebBuild(),"blocked");
assert.equal(replaced.length,1);
api.retryWebBuild();assert.equal(reloads,1);assert.equal(url,oldUrl);
url=target.href;manifest=loaded;
assert.equal(await api.ensureCurrentWebBuild(),"current");assert.equal(url,oldUrl);
status=503;assert.equal(await api.ensureCurrentWebBuild(),"unavailable");
status=200;manifest="bad";assert.equal(await api.ensureCurrentWebBuild(),"unavailable");
fail=true;offline=true;
assert.equal(await api.ensureCurrentWebBuild(),"unavailable");
assert.equal(await api.ensureCurrentWebBuild(()=>true,true),"current");
offline=false;
assert.equal(await api.ensureCurrentWebBuild(()=>true,true),"unavailable");
const count=reads;native=true;assert.equal(await api.ensureCurrentWebBuild(),"current");native=false;
assert.equal(await create(false).ensureCurrentWebBuild(),"current");assert.equal(reads,count);
if(process.argv.includes("--built")){
  // A successful dev PDF render is insufficient if the packaged assets
  // are absent. Compare the emitted standard-font bytes and licenses with
  // the exact dependency installed by npm ci.
  const fontRoot="node_modules/pdfjs-dist/standard_fonts/";
  const fonts=readdirSync(fontRoot).filter(name=>/^[A-Za-z0-9_-]+\.(?:pfb|ttf)$/.test(name)||/^LICENSE(?:[_.-][A-Za-z0-9_.-]+)?$/.test(name));
  assert.ok(fonts.includes("LiberationSans-Regular.ttf")&&fonts.includes("FoxitFixed.pfb"));
  assert.ok(fonts.some(name=>name.startsWith("LICENSE")),"PDF font license missing");
  assert.deepEqual(readdirSync("dist/pdf-standard-fonts").sort(),fonts.sort());
  for(const name of fonts)assert.deepEqual(readFileSync("dist/pdf-standard-fonts/"+name),readFileSync(fontRoot+name),name);
  const build=JSON.parse(readFileSync("dist/web-build.json","utf8")).build;
  assert.match(build,/^[a-f0-9-]{36}$/);
  const html=readFileSync("dist/index.html","utf8");
  const entry=html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
  assert.ok(entry,"Missing generated module entry");
  assert.ok(readdirSync("dist/assets").filter(name=>name.endsWith(".js")).some(name=>readFileSync("dist/assets/"+name,"utf8").includes(build)),"Manifest ID missing from bundle");
}
console.log("Web build gate: exact manifest identity, forced navigation, preserved invite/hash, no reload loop, failure blocked, offline public tools/native/dev allowed.");
