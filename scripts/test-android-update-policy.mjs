import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {androidUpdateKind,compareAndroidVersions,parseAndroidUpdate,resolveAndroidUpdate,shouldOfferAndroidUpdate} from "../src/androidUpdatePolicy.ts";
const update={version:"1.0.4670",minimum_version:"1.0.4668",download_url:"https://github.com/Vue-Jay/interactive-board-next/releases/download/android-v1.0.4670/Lektrus-Android.apk",size_bytes:14685710};
assert.deepEqual(parseAndroidUpdate(update),update);
assert.deepEqual(parseAndroidUpdate({...update,catalog_stale:true}),{...update,catalog_stale:true});
assert.equal(compareAndroidVersions("1.0.99","1.0.100"),-1);
assert.equal(compareAndroidVersions("1.0.4669","1.0.4669"),0);
assert.equal(androidUpdateKind("1.0.4667",update),"required");
assert.equal(androidUpdateKind("1.0.4668",update),"optional");
assert.equal(androidUpdateKind("1.0.4670",update),"none");
assert.equal(androidUpdateKind("1.0.4671",update),"none");
assert.equal(androidUpdateKind("1.0",update),"none");
assert.equal(shouldOfferAndroidUpdate("1.0.4669",update,"1.0.4670",1000,999),false);
assert.equal(shouldOfferAndroidUpdate("1.0.4669",update,"1.0.4670",1000,1000),true);
assert.equal(shouldOfferAndroidUpdate("1.0.4669",update,"1.0.4670",1000,999,true),true);
assert.equal(shouldOfferAndroidUpdate("1.0.4667",update,"1.0.4670",1000,999),true);
assert.equal(parseAndroidUpdate({...update,minimum_version:"1.0.4671"}),null);
assert.equal(parseAndroidUpdate({...update,download_url:"https://example.org/unsafe.apk"}),null);
assert.equal(parseAndroidUpdate({...update,size_bytes:0}),null);
// Every update contains the complete app; never advance by one version at a time.
assert.equal(androidUpdateKind("1.0.100",update),"required");
assert.equal(shouldOfferAndroidUpdate("1.0.100",update,"1.0.4669",Date.now()+86400000,Date.now()),true);
assert.equal(shouldOfferAndroidUpdate("1.0.4668",update,"1.0.4669",Date.now()+86400000,Date.now()),true);
const newest={...update,version:"1.0.4710",download_url:update.download_url.replace("1.0.4670","1.0.4710")};
const oldFallback={...update,catalog_stale:true};
assert.deepEqual(resolveAndroidUpdate("1.0.4669",oldFallback,newest),{...newest,catalog_stale:true});
assert.equal(resolveAndroidUpdate("1.0.4660",{...oldFallback,minimum_version:"1.0.4669"},newest).minimum_version,"1.0.4669");
assert.deepEqual(resolveAndroidUpdate("1.0.4669",update,newest),update); // successful live refresh can revoke a release
const requiredKnown={...newest,minimum_version:"1.0.4700"};
const newerStale={...newest,version:"1.0.4712",download_url:newest.download_url.replace("1.0.4710","1.0.4712"),catalog_stale:true};
assert.equal(resolveAndroidUpdate("1.0.4691",newerStale,requiredKnown).minimum_version,"1.0.4700");
assert.equal(androidUpdateKind("1.0.4691",resolveAndroidUpdate("1.0.4691",newerStale,requiredKnown)),"required");
assert.equal(androidUpdateKind("1.0.4710",resolveAndroidUpdate("1.0.4710",oldFallback,newest)),"none");
const gate=readFileSync(new URL("../src/AndroidUpdateGate.tsx",import.meta.url),"utf8");
assert.match(gate,/!required&&<button[^>]*className="lektrus-update-later"/);
assert.match(gate,/!blocking\|\|!visible\?children:null/);
assert.match(gate,/safeScreen\(\)\|\|initial&&kind==="required"/);
assert.match(gate,/openAndroidReleasePage/);
assert.match(gate,/Промежуточные версии устанавливать не нужно/);
const profile=readFileSync(new URL("../src/ProfileScreen.tsx",import.meta.url),"utf8");
assert.doesNotMatch(profile,/<span>01<\/span>/);
console.log("Android update policy: optional, mandatory, postponed, newer installed, malformed metadata, trusted download, profile heading OK.");

assert.match(gate,/sizeBytes:offer.size_bytes/);
assert.match(gate,/androidUpdateProgress/);
assert.match(gate,/Скачать и установить/);
assert.doesNotMatch(gate,/загрузках браузера/);
const plugin=readFileSync(new URL("../android/app/src/main/java/ru/lektrus/board/LektrusSystemUiPlugin.java",import.meta.url),"utf8");
for(const keyword of ["https://lektrus.ru/api/v1/mobile/android-apk/","setInstanceFollowRedirects(false)","canRequestPackageInstalls()","ACTION_MANAGE_UNKNOWN_APP_SOURCES","FileProvider.getUriForFile","application/vnd.android.package-archive","FLAG_GRANT_READ_URI_PERMISSION","GET_SIGNATURES","getLongVersionCode","SHA-256"])assert.ok(plugin.includes(keyword),keyword);
assert.doesNotMatch(plugin,/github\.com/);
assert.match(readFileSync(new URL("../android/app/src/main/AndroidManifest.xml",import.meta.url),"utf8"),/android.permission.REQUEST_INSTALL_PACKAGES/);

assert.match(plugin,/call\.getInt\("sizeBytes"\)/,"APK size is a JSON integer, not a Java Long");

// FileProvider must only expose the private APK staging directory, not the
// complete cache or external storage. Export is independently user-selected.
const providerPaths=readFileSync(new URL("../android/app/src/main/res/xml/file_paths.xml",import.meta.url),"utf8").replace(/<!--[\s\S]*?-->/g,"");
assert.deepEqual([...providerPaths.matchAll(/<(?:root-path|files-path|cache-path|external-path|external-files-path|external-cache-path|external-media-path)\b[^>]*\/>/g)].map(m=>m[0]),['<cache-path name="my_cache_images" path="android-updates/" />']);
const manifest=readFileSync(new URL("../android/app/src/main/AndroidManifest.xml",import.meta.url),"utf8");
assert.match(manifest,/<provider\b[^>]*android:name="androidx\.core\.content\.FileProvider"[^>]*android:exported="false"[^>]*android:grantUriPermissions="true"/);
assert.match(manifest,/android:allowBackup="false"/);
assert.match(manifest,/android:usesCleartextTraffic="false"/);
assert.deepEqual([...manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"/g)].map(m=>m[1]).sort(),["android.permission.INTERNET","android.permission.REQUEST_INSTALL_PACKAGES"]);
const fileExport=readFileSync(new URL("../android/app/src/main/java/ru/lektrus/board/LektrusFilesPlugin.java",import.meta.url),"utf8");
assert.ok(fileExport.indexOf('!"content".equals(destination.getScheme())')<fileExport.indexOf('openOutputStream(destination, "w")'));
assert.ok(fileExport.indexOf('staged == null || !staged.isFile() || staged.length() != size')<fileExport.indexOf('openOutputStream(destination, "w")'));
console.log("Android least-privilege provider, SAF destination checks and permission inventory OK.");
