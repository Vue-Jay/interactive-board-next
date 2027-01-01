import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Worker as NodeWorker} from 'node:worker_threads';
import {resolve} from 'node:path';
import vm from 'node:vm';
import {createLocalOcr,checkOcrRaster,acceptReviewedOcr} from '../src/aiBoardOcr.ts';
const input=readFileSync('scripts/fixtures/ocr/clear.png'),blank=readFileSync('scripts/fixtures/ocr/blank.png');
let passed=0;
function ok(){passed++}
class Adapter {
 constructor(){
  this.w=new NodeWorker(resolve('node_modules/tesseract.js/src/worker-script/node/index.js'));
  this.handlers=new Map();this.terminated=false;
 }
 addEventListener(type,cb){const fn=type==='message'?data=>cb({data}):error=>cb(error);this.handlers.set(cb,fn);this.w.on(type,fn)}
 removeEventListener(type,cb){const fn=this.handlers.get(cb);if(fn)this.w.off(type,fn)}
 terminate(){this.terminated=true;void this.w.terminate()}
 postMessage(packet){if(packet.action==='loadLanguage')packet.payload.options.langPath=resolve('public/ocr/tesseract-6.0.1/lang');this.w.postMessage(packet)}
}
let current=true;let options={signal:new AbortController().signal,isCurrent:()=>current};
let workers=[];
const ocr=createLocalOcr('https://lectrus.invalid',url=>{assert.equal(url.href,'https://lectrus.invalid/ocr/tesseract-6.0.1/guarded-worker.js');const w=new Adapter();workers.push(w);return w});
assert.deepEqual(checkOcrRaster(input),{width:1100,height:250});ok();
const forged=Buffer.from(input);forged.writeUInt32BE(100000,16);assert.throws(()=>checkOcrRaster(forged));ok();
assert.throws(()=>checkOcrRaster(new Uint8Array(33)));ok();
assert.throws(()=>createLocalOcr('https://lectrus.invalid/path'));ok();
const job=ocr.recognize(input,options);await assert.rejects(ocr.recognize(input,options),/уже/);ok();
const out=await job;assert(out.text.includes('Масса груза 2 кг'));assert(out.text.includes('Mass 2 kg'));assert.equal(out.requiresReview,true);ok();
assert(workers.at(-1).terminated);ok();
assert.throws(()=>acceptReviewedOcr({...out},'fake',options));ok();
assert.throws(()=>acceptReviewedOcr(out,'fake',{...options,isCurrent:()=>true}));ok();
current=false;assert.throws(()=>acceptReviewedOcr(out,'real',options));ok();
current=true;assert.throws(()=>acceptReviewedOcr(out,'stale review',options));ok();
const fresh=await ocr.recognize(input,options);assert.equal(acceptReviewedOcr(fresh,'manual review',options),'manual review');ok();
assert.throws(()=>acceptReviewedOcr(fresh,'second attempt',options));ok();
await assert.rejects(ocr.recognize(blank,options),/не удалось распознать/);ok();
let killed=0;
const never=createLocalOcr('https://lectrus.invalid',()=>({postMessage(){},terminate(){killed++},addEventListener(){},removeEventListener(){}}));
const ctrl=new AbortController();const stopped=never.recognize(input,{signal:ctrl.signal,isCurrent:()=>true});ctrl.abort();await assert.rejects(stopped,/отменено/);assert(killed>=1);ok();
const stalled=never.recognize(input,options);current=false;await assert.rejects(stalled,/отменено/);current=true;ok();
let seen=[];
const fakeSelf={location:{href:'https://lectrus.invalid/ocr/tesseract-6.0.1/guarded-worker.js'},importScripts(...urls){seen.push(...urls)},fetch(url,opts){seen.push(url,opts)}};
vm.runInNewContext(readFileSync('scripts/guarded-worker.js','utf8'),{self:fakeSelf,URL});
assert(seen[0].endsWith('/worker.min.js'));ok();
assert.throws(()=>fakeSelf.importScripts('https://external.invalid/f.js'),/BLOCKED/);ok();
assert.throws(()=>fakeSelf.fetch('https://lectrus.invalid/private'),/BLOCKED/);ok();
fakeSelf.fetch('lang/rus.traineddata.gz');assert.deepEqual(seen.at(-1).redirect,'error');ok();
console.log('PASS',passed);
