import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import vm from "node:vm";
import {execFileSync} from "node:child_process";
const read=(path)=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
function run(beget,trialOrigin,hostname){
  const origin="https://"+hostname;
  const modules=new Map(),context=vm.createContext({__LEKTRUS_BEGET_APK__:beget,__LEKTRUS_KEEP_TRIAL_ORIGIN__:trialOrigin,URL,window:{location:{origin,hostname,protocol:"https:"}}});
  function load(name){if(modules.has(name))return modules.get(name).exports;
    const mod={exports:{}};modules.set(name,mod);
    const src=read("src/"+name+".ts"),js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    vm.runInContext("(function(require,module,exports) {"+js+"\n})",context)(id=>{
      if(id==="./backend"||id==="./selfhostApi")return {};
      assert.ok(id.startsWith("./"),id);return load(id.slice(2));
    },mod,mod.exports);return mod.exports;}
  return {routes:load("routes"),policy:load("androidUpdatePolicy"),shares:load("shareLinks"),channel:load("nativeChannel")};
}
const token="a".repeat(64),path="/join/"+token,version="1.0.9876",meta={version,minimum_version:version,size_bytes:25};
const stable="https://github.com/Vue-Jay/interactive-board-next/releases/download/android-v"+version+"/Lektrus-Android.apk";
const test="https://github.com/Vue-Jay/interactive-board-next/releases/download/android-beget-v"+version+"/Lektrus-Android-Beget.apk";
const prod=run(false,false,"localhost"),qa=run(true,false,"localhost"),trialWeb=run(false,true,"lectrus.ru"),trialOldWeb=run(false,false,"lectrus.ru"),trialWww=run(false,false,"www.lectrus.ru");
assert.equal(prod.routes.nativeBoardUrl(path),"ru.lektrus.board://join/"+token);
assert.equal(qa.routes.nativeBoardUrl(path),"ru.lektrus.board.beget://join/"+token);
for(const web of [trialWeb,trialOldWeb,trialWww]){
  assert.equal(web.routes.nativeBoardUrl(path),qa.routes.nativeBoardUrl(path));
  assert.equal(web.shares.boardShareUrl(token),"https://lectrus.ru"+path);
  assert.equal(web.routes.nativeBoardPath("https://lektrus.ru"+path),null);
  assert.equal(web.channel.NATIVE_PUBLIC_ORIGIN,"https://lectrus.ru");
}
assert.equal(prod.routes.nativeBoardPath("https://lectrus.ru"+path),null);
assert.equal(prod.routes.nativeBoardPath("https://www.lectrus.ru"+path),null);
assert.equal(qa.routes.nativeBoardPath(qa.routes.nativeBoardUrl(path)),path);
assert.equal(qa.routes.nativeBoardPath(prod.routes.nativeBoardUrl(path)),null);
assert.equal(prod.routes.nativeBoardPath(qa.routes.nativeBoardUrl(path)),null);
assert.equal(qa.routes.nativeBoardPath("https://lektrus.ru"+path),null);
assert.equal(qa.routes.nativeBoardPath("https://lectrus.ru"+path),path);
assert.equal(qa.routes.nativeBoardPath("https://lectrus.ru.evil.test"+path),null);
assert.equal(qa.shares.boardShareUrl(token),"https://lectrus.ru"+path);
assert.equal(prod.shares.boardShareUrl(token),"https://lektrus.ru"+path);
assert.ok(prod.policy.parseAndroidUpdate({...meta,download_url:stable}));assert.equal(prod.policy.parseAndroidUpdate({...meta,download_url:test}),null);
assert.ok(qa.policy.parseAndroidUpdate({...meta,download_url:test}));assert.equal(qa.policy.parseAndroidUpdate({...meta,download_url:stable}),null);
assert.equal(qa.policy.parseAndroidUpdate({...meta,download_url:test.replace('Beget.apk','APK.apk')}),null);
const cfg=read("capacitor.config.ts"),gradle=read("android/app/build.gradle"),manifest=read("android/app/src/main/AndroidManifest.xml");
assert.match(cfg,/appId: begetAndroid \? "ru\.lektrus\.board\.beget" : "ru\.lektrus\.board"/);
assert.match(gradle,/applicationId \(begetAndroid \? "ru\.lektrus\.board\.beget" : "ru\.lektrus\.board"\)/);
assert.match(manifest,/android:scheme="\$\{lektrusDeepLinkScheme\}"/);
const testTrust=read("android/app/src/beget/res/xml/network_security_config.xml"),prodTrust=read("android/app/src/main/res/xml/network_security_config.xml");
assert.match(testTrust,/<domain includeSubdomains="false">lectrus\.ru<\/domain>/);assert.equal(testTrust.replace(">lectrus.ru<",">lektrus.ru<"),prodTrust);
assert.doesNotMatch(testTrust,/cleartextTrafficPermitted="true"|src="user"|debug-overrides|overridePins/);
assert.throws(()=>execFileSync(process.execPath,["scripts/build-native.mjs"],{env:{...process.env,LEKTRUS_ANDROID_BEGET:"true",VITE_LEKTRUS_API_ORIGIN:"https://lektrus.ru"},stdio:"pipe"}),/Beget APK requires exact test origin/);
console.log("PASS Beget channel identity, deep links, HTTPS trust, isolated shares/metadata, production defaults, wrong-origin build fail closed");
