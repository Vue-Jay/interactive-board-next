import {readFile,mkdir,copyFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const source=resolve(process.argv[2]||'.'),publicDir=resolve(process.argv[3]||'public');
const root=resolve(publicDir,'ocr/tesseract-6.0.1');
const lock=JSON.parse(await readFile(resolve(source,'package-lock.json'),'utf8'));
const packages={
 'tesseract.js':['6.0.1','/sPvMvrCtgxnNRCjbTYbr7BRu0yfWDsMZQ2a/T5aN/L1t8wUQN6tTWv6p6FwzpoEBA0jrN2UD2SX4QQFRdoDbA=='],
 'tesseract.js-core':['6.0.0','1Qncm/9oKM7xgrQXZXNB+NRh19qiXGhxlrR8EwFbK5SaUbPZnS5OMtP/ghtqfd23hsr1ZvZbZjeuAGcMxd/ooA=='],
 '@tesseract.js-data/rus':['1.0.0','GVOaLultru90gsuVGjXyPCKsg4SMeExnqSnzb8Gb+9zZ0F4wbA6bgWu/metQlcmU7OwTnYVd4UdSH9D4yBMZEA=='],
 '@tesseract.js-data/eng':['1.0.0','mbTumm6KQPUHyzTPQaF3ObXYnx0SqqfV2nabqFVQBwD6Kl7PhGSLSzOlfFTWy0P3BjghaSKA2W9GB19Jk+ZcTg==']
};
for(const [name,[version,integrity]] of Object.entries(packages)){
 const p=lock.packages?.['node_modules/'+name];
 if(p?.version!==version||p?.integrity!=='sha512-'+integrity)throw Error('wrong dependency lock: '+name);
}
const files=[
 ['tesseract.js/dist/worker.min.js','worker.min.js','38645599043239c0eb6db08a6504a92dcdc292200535f3e9339cd77c4443b842'],
 ['tesseract.js-core/tesseract-core-lstm.wasm.js','core/tesseract-core-lstm.wasm.js','775a35df6f2ae100e02609443e6bd5cafcd07983dd6175454ca4a432a7730687'],
 ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js','core/tesseract-core-simd-lstm.wasm.js','9d7c43fb206dc9f48475228b46bf35f888fa9e6259da2e67d5a75c77049f2dc7'],
 ['tesseract.js-core/tesseract-core-lstm.wasm','core/tesseract-core-lstm.wasm','220e2e87551edccb85519796a170469f8ab2a8055216789e3b8b1ada18b7bc2b'],
 ['tesseract.js-core/tesseract-core-simd-lstm.wasm','core/tesseract-core-simd-lstm.wasm','187d76742dfc0d8929f0b49a619f145bb6370730776c7bd0d3e20c6b2098808d'],
 ['@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz','lang/rus.traineddata.gz','f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a'],
 ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','lang/eng.traineddata.gz','45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91']
];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const staged=[];
for(const [input,out,hash] of files){
 const bytes=await readFile(resolve(source,'node_modules',input));
 if(sha(bytes)!==hash)throw Error('OCR asset integrity mismatch: '+input);
 staged.push([out,bytes]);
}
for(const [input,out] of [
 ['tesseract.js/LICENSE.md','licenses/tesseract.js.txt'],
 ['tesseract.js/dist/worker.min.js.LICENSE.txt','licenses/worker.txt'],
 ['tesseract.js-core/LICENSE','licenses/tesseract.js-core.txt'],
 ['@tesseract.js-data/rus/package.json','licenses/rus-package.json'],
 ['@tesseract.js-data/eng/package.json','licenses/eng-package.json']
])staged.push([out,await readFile(resolve(source,'node_modules',input))]);
staged.push(['guarded-worker.js',await readFile(new URL('./guarded-worker.js',import.meta.url))]);
for(const [name,bytes] of staged){
 const dest=resolve(root,name);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,bytes);
}
const manifest=Object.fromEntries(staged.map(([name,bytes])=>[name,{size:bytes.length,sha256:sha(bytes)}]));
await writeFile(resolve(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({root,files:staged.length,bytes:staged.reduce((sum,[,x])=>sum+x.length,0)}));
