/* Exact local asset allowlist for pinned Tesseract.js 6.0.1. No CDN fallback,
   no image URLs or arbitrary URLs/options forwarded to worker. */
'use strict';
const base=new URL('./',self.location.href);
const allowed=new Set([
  'worker.min.js','core/tesseract-core-lstm.wasm.js','core/tesseract-core-simd-lstm.wasm.js',
  'core/tesseract-core-lstm.wasm','core/tesseract-core-simd-lstm.wasm',
  'lang/rus.traineddata.gz','lang/eng.traineddata.gz'
].map(p=>new URL(p,base).href));
const checked=(input,allowData=false)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,base);
  if(allowData&&url.protocol==='data:'&&url.href.startsWith('data:application/octet-stream;base64,'))return url.href;
  if(url.origin!==base.origin||!allowed.has(url.href))throw Error('OCR_EXTERNAL_RESOURCE_BLOCKED');
  return url.href;
};
const importLocal=self.importScripts.bind(self);
self.importScripts=(...urls)=>importLocal(...urls.map(url=>checked(url)));
const fetchLocal=self.fetch.bind(self);
self.fetch=(input,init)=>fetchLocal(checked(input,true),{...init,redirect:'error',credentials:'omit'});
if(typeof self.XMLHttpRequest!=='undefined'){
  const open=self.XMLHttpRequest.prototype.open;
  self.XMLHttpRequest.prototype.open=function(method,url,...rest){return open.call(this,method,checked(url),...rest)};
}
self.importScripts(new URL('worker.min.js',base).href);
