import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import ts from 'typescript';
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve();await new Promise(r=>setImmediate(r));};
const compiled=n=>ts.transpileModule(n,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const tail=source=>source.slice(source.indexOf('const pendingDisplayPreviews ='));
const read=n=>readFileSync(new URL('../src/'+n,import.meta.url),'utf8');
const afterSource=read('assetStore.ts');
const make=(source=afterSource,{slow=[],size=123,raw=null}={})=>{
 const calls=[],decodes=[],network=new Map(),decodeGates=[];let active=0,peak=0,closed=0,peakLoads=0,activeLoads=0;
 const getAsset=async id=>{calls.push(id);activeLoads++;peakLoads=Math.max(peakLoads,activeLoads);try{
  if(slow.includes(id))await new Promise(resolve=>network.set(id,resolve));
  return raw??{id,type:'image/jpeg',size:1000};
 }finally{activeLoads--;}};
 const createImageBitmap=blob=>{decodes.push(blob.id??'original');active++;peak=Math.max(peak,active);return new Promise(resolve=>decodeGates.push(()=>resolve({width:2000,height:1000,close(){active--;closed++;}})));};
 class Canvas{getContext(){return {drawImage(){}}}async convertToBlob(){return {type:'image/webp',size};}}
 const exports={};vm.runInNewContext(compiled(tail(source)),{exports,getAsset,createImageBitmap,OffscreenCanvas:Canvas,isDemoBoard:()=>false,assetPath:(board,id)=>board+"/"+id,usesSelfhostAssets:()=>false});
 return {get:exports.getDisplayAsset,calls,decodes,network,decodeGates,stats:()=>({peak,closed,peakLoads}),releaseAll:async()=>{let idle=0;while(idle<3){const pending=decodeGates.splice(0);if(!pending.length)idle++;else idle=0;for(const release of pending)release();await tick();}}};
};
// Cold network I/O must not monopolize decode slots.
{
 const h=make(afterSource,{slow:['cold1','cold2']});const a=h.get('cold1','b'),b=h.get('cold2','b'),c=h.get('ready','b');await tick();
 assert.ok(h.decodes.includes('ready'),'Ready preview starved by two held network jobs');
 h.decodeGates.splice(0).forEach(f=>f());await tick();assert.equal((await c).size,123);
 h.network.get('cold1')();h.network.get('cold2')();await tick();await h.releaseAll();await Promise.all([a,b,c]);assert.ok(h.stats().peak<=2);
}

{
 const h=make(afterSource,{slow:['a','b','c','d']});const active=['a','b','c','d'].map(id=>h.get(id,'b'));await tick();
 const controllers=Array.from({length:12},()=>new AbortController());const stale=controllers.map((c,i)=>h.get('stale'+i,'b',c.signal));const v=h.get('visible','b');controllers.forEach(c=>c.abort());assert.deepEqual(await Promise.all(stale),Array(12).fill(null));await tick();assert.equal(h.calls.length,4);
 h.network.get('a')();await tick();await h.releaseAll();await tick();assert.ok(h.calls.includes('visible'));assert.ok(h.calls.every(id=>!id.startsWith('stale')));['b','c','d'].forEach(id=>h.network.get(id)());await tick();await h.releaseAll();await Promise.all([...active,v]);assert.equal(h.stats().peakLoads,4);assert.equal(h.stats().peak,2);console.log('cancelled 12 queued stale jobs without fetch/decode; bounded work 4 and decode 2');
}
{
 const h=make(afterSource,{slow:['shared','abandoned']});const a=new AbortController(),b=new AbortController(),z=new AbortController();const sa=h.get('shared','b',a.signal),sb=h.get('shared','b',b.signal),abandoned=h.get('abandoned','b',z.signal);await tick();a.abort();z.abort();assert.equal(await sa,null);assert.equal(await abandoned,null);h.network.get('shared')();h.network.get('abandoned')();await tick();await h.releaseAll();assert.equal((await sb).size,123);assert.deepEqual(h.calls,['shared','abandoned']);assert.deepEqual(h.decodes,['shared']);
 const n=h.get('new','b'),again=h.get('new','b');assert.equal(n,again);await tick();await h.releaseAll();await n;assert.equal(h.get('new','b'),n);console.log('shared subscriber survives one abort; abandoned active load finishes but does not decode; exact no-signal promise identity');
}
{
 const h=make(afterSource,{slow:['1','2','3','4']});const saved=h.get('cached','b');await tick();await h.releaseAll();await saved;const cold=['1','2','3','4'].map(id=>h.get(id,'b'));await tick();assert.equal(h.get('cached','b'),saved);assert.equal((await h.get('cached','b')).size,123);['1','2','3','4'].forEach(id=>h.network.get(id)());await tick();await h.releaseAll();await Promise.all(cold);console.log('completed preview cache bypasses four cold jobs');
}
{
 const h=make();const items=Array.from({length:20},(_,i)=>'tiny'+i);const original=items.map(id=>h.get(id,'b'));await tick();await h.releaseAll();await Promise.all(original);for(let i=0;i<items.length;i++)assert.equal(h.get(items[i],'b'),original[i]);assert.equal(h.calls.length,20);
 for(let i=20;i<70;i++){const p=h.get('tiny'+i,'b');await tick();await h.releaseAll();await p;}
 const evicted=h.get('tiny0','b');assert.notEqual(evicted,original[0]);await tick();await h.releaseAll();await evicted;assert.equal(h.calls.filter(id=>id==='tiny0').length,2);assert.equal(h.stats().peak,2);
 const big=make(afterSource,{size:2*1024*1024});const first=big.get('big0','b');await tick();await big.releaseAll();await first;for(let i=1;i<=12;i++){const p=big.get('big'+i,'b');await tick();await big.releaseAll();await p;}const p=big.get('big0','b');assert.notEqual(p,first);await tick();await big.releaseAll();await p;assert.equal(big.calls.filter(id=>id==='big0').length,2);console.log('20 small previews retained; hard64 and byte24MiB caps both evict independently');
}
{
 const original=new Blob([new Uint8Array([0x89,0x50,0x4e,0x47,0,1,2])],{type:'image/png'});const hash=async b=>createHash('sha256').update(new Uint8Array(await b.arrayBuffer())).digest('hex');const expected=await hash(original);const h=make(afterSource,{raw:original});const p=h.get('original','b');await tick();await h.releaseAll();assert.notEqual(await p,original);assert.equal(await hash(original),expected);const pdf=new Blob(['%PDF-1.4 document'],{type:'application/pdf'}),pH=make(afterSource,{raw:pdf});assert.equal(await pH.get('pdf','b'),pdf);assert.equal(pH.decodes.length,0);console.log('display-only derivative does not mutate original SHA-256; PDF returns same blob without decoder');
}
// Exercise actual full assetStore orchestration (not only the display-tail
// test adapter): a display derivative must not replace the stored original.
{
 const local=new Map(),networkCalls=[];const backend={isRemoteBackendEnabled:()=>false,remoteAssetRequest:()=>{networkCalls.push('remote');throw Error('unexpected network')},remoteAssetExists:()=>{throw Error('unexpected remote HEAD')}};
 const source=afterSource.replace(/const DB_NAME[\s\S]*?const synchronized/,`const getLocalAsset=async id=>local.get(id)??null;const putLocalAsset=async(id,blob)=>{local.set(id,blob)};const synchronized`);
 const original=new Blob([new Uint8Array([0x89,0x50,0x4e,0x47,0,1,2])],{type:'image/png'}),derivative=new Blob(['display preview'],{type:'image/webp'});let closed=0;
 class Canvas{getContext(){return{drawImage(){}}}async convertToBlob(){return derivative}}
 const exports={};vm.runInNewContext(compiled(source),{exports,require:()=>backend,Blob,local,OffscreenCanvas:Canvas,createImageBitmap:async()=>({width:2000,height:1000,close(){closed++}})});
 const hash=async b=>createHash('sha256').update(new Uint8Array(await b.arrayBuffer())).digest('hex'),expected=await hash(original);
 await exports.putAsset('img',original,'board',false,true);assert.equal(await exports.getDisplayAsset('img','board'),derivative);const saved=await exports.getAsset('img','board');assert.equal(await hash(saved),expected);assert.equal(saved,original);assert.equal(closed,1);assert.deepEqual(networkCalls,[]);console.log('actual putAsset/getAsset: stored image SHA unchanged by preview, no original replacement');
}
// Exercise actual Media effect: an unmounted source must never retain a URL.
{
 const src=read('BoardApp.tsx');const start=src.indexOf('  useEffect(() => {\n    let lease:ReturnType<typeof retainAssetObjectUrl>');const end=src.indexOf('\n  // Existing boards',start);assert.ok(start>=0&&end>start);
 const h=make(afterSource,{slow:['shared']});const leases=[];function mount(){let cleanup,states=[];const useEffect=fn=>{cleanup=fn();};const retainAssetObjectUrl=blob=>{const x={blob,url:'blob:'+leases.length,releaseCount:0,release(){this.releaseCount++;}};leases.push(x);return x;};
 new Function('useEffect','setLoadedSource','nearViewport','item','boardId','sourceKey','rollbackAsset','getDisplayAsset','getAsset','retainAssetObjectUrl',compiled(src.slice(start,end)))(useEffect,s=>states.push(s),true,{assetId:'shared',kind:'image'},'b','key',undefined,h.get,()=>{throw Error('wrong asset path')},retainAssetObjectUrl);return {cleanup,states};}
 const a=mount(),b=mount();await tick();a.cleanup();h.network.get('shared')();await tick();await h.releaseAll();assert.equal(leases.length,1);assert.deepEqual(a.states,[null]);assert.equal(b.states.at(-1).url,'blob:0');b.cleanup();assert.equal(leases[0].releaseCount,1);assert.equal(h.calls.length,1);console.log('actual Media effect: stale consumer never obtains object URL, mounted peer gets/release exactly one lease');
}
// Verify the actual board preview's timeout path subscribes with a signal,
// resolves at 450ms and cancels outstanding thumbnail work without a stale decode.
{
 const src=read('boardPreview.ts'),begin=src.indexOf('  for(const item of images){'),end=src.indexOf('\n  ctx.restore();',begin);assert.ok(begin>=0&&end>begin);const h=make(afterSource,{slow:['slow-preview']});const timers=new Map();let next=0;const setTimeout=(fn,ms)=>{assert.equal(ms,450);timers.set(++next,fn);return next;};const clearTimeout=id=>timers.delete(id);
 const run=new Function('images','getDisplayAsset','setTimeout','clearTimeout','createImageBitmap','ctx','boardId','scale', 'return (async()=>{'+compiled(src.slice(begin,end))+'})()');const p=run([{assetId:'slow-preview'}],h.get,setTimeout,clearTimeout,()=>{throw Error('stale decode')},{},'b',1);await tick();assert.equal(timers.size,1);[...timers.values()][0]();await p;assert.equal(timers.size,0);h.network.get('slow-preview')();await tick();assert.equal(h.decodes.length,0);console.log('actual boardPreview timeout cancels 450ms subscriber; late load does not enter decoder');
}
// A small image already goes to <img> unchanged. Prove bounded header
// recognition avoids the extra bitmap decode without changing original bytes.
{
 const concat=(...a)=>Uint8Array.from(a.flatMap(x=>[...x]));const be16=n=>[n>>8&255,n&255],be32=n=>[n>>>24,n>>>16&255,n>>>8&255,n&255],le32=n=>[n&255,n>>>8&255,n>>>16&255,n>>>24];
 const ascii=s=>[...s].map(c=>c.charCodeAt(0));
 const jpeg=(w,h,marker=0xc0,extra=[])=>concat([0xff,0xd8],extra,[0xff,marker,0,17,8],be16(h),be16(w),[3,1,0x22,0,2,0x11,1,3,0x11,1],[0xff,0xda,0,12,3,1,0,2,0x11,3,0x11,0,63,0],[0x00,0xff,0xd9]);
 const png=(w,h,corrupt=false)=>{const head=concat(ascii('IHDR'),be32(w),be32(h),[8,2,0,0,0]);let crc=0xffffffff;for(const b of head){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return concat([0x89,0x50,0x4e,0x47,13,10,26,10],be32(13),head,be32((crc^0xffffffff^(corrupt?1:0))>>>0));};
 const webp=(kind,body)=>concat(ascii('RIFF'),le32(4+8+body.length+body.length%2),ascii('WEBP'),ascii(kind),le32(body.length),body,body.length%2?[0]:[]);
 const vp8=(w,h)=>webp('VP8 ',[0,0,0,0x9d,1,0x2a,w&255,w>>8,h&255,h>>8]);const vp8l=(w,h)=>webp('VP8L',[0x2f,...le32((w-1)|((h-1)<<14))]);
 async function draw(raw,fast){const h=make(afterSource,{raw});const p=h.get('format','b');let done=false;p.then(()=>done=true,()=>done=true);for(let i=0;i<100&&!done;i++){await tick();h.decodeGates.splice(0).forEach(f=>f());}assert.ok(done,'format promise stalled');const actual=await p;if(fast){assert.equal(actual,raw);assert.equal(h.decodes.length,0);}else{assert.equal(h.decodes.length,1);assert.equal(h.stats().closed,1);assert.notEqual(actual,raw);}return h;}
 const smallCases=[['image/jpeg',jpeg(640,480)],['image/jpeg',jpeg(1280,720,0xc2)],['image/jpeg',jpeg(1400,300,0xc1)],['image/jpeg',jpeg(300,1400)],['image/png',png(1400,1000)],['image/webp',vp8(1024,768)],['image/webp',vp8l(1400,900)]];
 for(const [type,bytes] of smallCases){const raw=new Blob([bytes],{type}),before=createHash('sha256').update(bytes).digest('hex');await draw(raw,true);assert.equal(createHash('sha256').update(new Uint8Array(await raw.arrayBuffer())).digest('hex'),before);}
 // Actual encoded 32×24 synthetic RGB fixtures (baseline/progressive JPEG,
 // PNG, lossy/lossless WebP), not downloaded photos or parser-only headers.
 const encoded=[["image/jpeg","/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAYACADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmqKKK+sPkgooooAKKKKACiiigD//Z"],["image/jpeg","/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAAYACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAAABf/aAAwDAQACEAMQAAABmCtIAAA//8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQABBQJP/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAwEBPwEf/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAgEBPwEf/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQAGPwJP/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQABPyFP/9oADAMBAAIAAwAAABD3333/xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAw/9oACAEBAAE/EE//2Q=="],["image/png","iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGMUydvCQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYA5AEBZgz/c/AAAAAASUVORK5CYII="],["image/webp","UklGRkYAAABXRUJQVlA4IDoAAABQAwCdASogABgAPm00lkekIyIhKAgAgA2JZQB2APwAAJPWEAD+7nZ///lnz+Gzqc//+bArmufc0AAA"],["image/webp","UklGRh4AAABXRUJQVlA4TBEAAAAvH8AFAAdQt1KUtv+BiOh/AAA="]];
 for(const [type,base64] of encoded)await draw(new Blob([Buffer.from(base64,'base64')],{type}),true);
 const longApp=concat([0xff,0xe1,0xff,0xff],new Uint8Array(65533));
 const fallbackCases=[['image/jpeg',jpeg(1401,300)],['image/jpeg',jpeg(0,480)],['image/jpeg',jpeg(640,480,0xc3)],['image/jpeg',jpeg(640,480).slice(0,19)],['image/jpeg',jpeg(640,480,0xc0,longApp)],['image/png',png(1401,1)],['image/png',png(640,480,true)],['image/png',png(640,480).slice(0,20)],['image/webp',vp8(1500,100)],['image/webp',vp8l(100,1401)],['image/webp',webp('VP8X',[2,0,0,0,1,0,0,1,0,0])],['image/webp',vp8(640,480).slice(0,29)],['image/jpeg',png(640,480)]];
 for(const [type,bytes] of fallbackCases){const raw=new Blob([bytes],{type}),slice=raw.slice.bind(raw);let max=0;raw.slice=(a,b)=>{max=Math.max(max,b-a);return slice(a,b);};await draw(raw,false);assert.equal(max,type==='image/jpeg'?64*1024:type==='image/png'?33:30,'Header read was not bounded');}
 for(const type of ['image/gif','image/svg+xml','application/pdf','application/octet-stream']){const raw=new Blob([jpeg(640,480)],{type});raw.slice=()=>{throw Error('Excluded MIME was inspected')};const h=await draw(raw,true);assert.equal(h.decodes.length,0);}
 const legacy=new Blob([jpeg(640,480)],{type:'image/jpeg'});legacy.slice=()=>({});await draw(legacy,false);
 // Leaving the viewport during the asynchronous header read must not
 // dispatch a stale decode. A shared consumer still receives the same Blob.
 const small=new Blob([jpeg(640,480)],{type:'image/jpeg'}),pendingBytes=await small.arrayBuffer();let releaseHeader;small.slice=()=>({arrayBuffer:()=>new Promise(resolve=>releaseHeader=resolve)});const h=make(afterSource,{raw:small}),a=new AbortController(),b=new AbortController();const pa=h.get('header-shared','b',a.signal),pb=h.get('header-shared','b',b.signal);await tick();a.abort();assert.equal(await pa,null);releaseHeader(pendingBytes);assert.equal(await pb,small);assert.equal(h.decodes.length,0);assert.equal(h.calls.length,1);
 const abandoned=new Blob([jpeg(1401,480)],{type:'image/jpeg'}),abandonedBytes=await abandoned.arrayBuffer();let releaseAbandoned;abandoned.slice=()=>({arrayBuffer:()=>new Promise(resolve=>releaseAbandoned=resolve)});const k=make(afterSource,{raw:abandoned}),q=new AbortController(),pq=k.get('header-cancelled','b',q.signal);await tick();q.abort();assert.equal(await pq,null);releaseAbandoned(abandonedBytes);await tick();assert.equal(k.decodes.length,0);
 console.log('small JPEG/PNG/simple WebP use original with zero bitmap decodes; large/malformed/extended/old WebView retain decoder; excluded MIME untouched; header bound 64 KiB');
}
console.log('PASS deterministic preview queue regression suite');
