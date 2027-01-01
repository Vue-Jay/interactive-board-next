import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {readFileSync} from 'node:fs';import {createServer} from 'vite';
import ts from 'typescript';
import {suggestRGB} from '../src/aiBoardIlluminationPixels.mjs';
const sha=a=>createHash('sha256').update(a).digest('hex');let n=0;
// Exact output hashes from frozen Python/OpenCV 4.10.0 implementation, not JS generated expectations.
for(const [w,h,kind,expected] of [[320,200,'shadow','24606b77fb9dfe9f9c9ccd7a88cc032776a263b1472d605162ddaaa534f42158'],[321,201,'color','a53362986d55ae7912bb84d917a4806022034011656dada020346471f08fd583'],[640,320,'normal',null],[160,160,'dark',null],[159,180,'small',null]]){
 const rgb=new Uint8Array(w*h*3);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=['shadow','color','small'].includes(kind)?80+Math.floor(100*x/w):kind==='normal'?230:25;v=Math.max(0,v-(y%30<3&&x%20<12?30:0));const p=(y*w+x)*3;rgb[p]=v+(kind==='color'?3:0);rgb[p+1]=v;rgb[p+2]=v-(kind==='color'?4:0);}const before=sha(rgb),out=suggestRGB(rgb,w,h);assert.equal(out?sha(out):null,expected,kind);assert.equal(sha(rgb),before,'pixels must not mutate');n++;
}
assert.equal(suggestRGB(new Uint8Array(1),200,200),null);n++;
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {proposeIllumination}=await server.ssrLoadModule('/src/aiBoardIllumination.ts');
 const png=(w=320,h=200)=>{const a=new Uint8Array(33);a.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);const v=new DataView(a.buffer);v.setUint32(16,w);v.setUint32(20,h);return a;};
 class Mock extends EventTarget{terminated=false;posted=null;postMessage(a){this.posted=a;}terminate(){this.terminated=true;}reply(data){this.dispatchEvent(new MessageEvent('message',{data}));}}
 let worker=new Mock(),controller=new AbortController(),valid=true,source=png(),before=sha(source),opts={signal:controller.signal,isCurrent:()=>valid};
 let job=proposeIllumination(source,opts,()=>worker);worker.reply({kind:'proposal',bytes:png().buffer});assert.equal((await job).length,33);assert.equal(sha(source),before);assert.ok(worker.terminated);n++;
 worker=new Mock();job=proposeIllumination(source,opts,()=>worker);worker.reply({kind:'none'});assert.equal(await job,null);assert.ok(worker.terminated);n++;
 worker=new Mock();job=proposeIllumination(source,opts,()=>worker);worker.reply({kind:'proposal',bytes:png(321,200).buffer});await assert.rejects(job);assert.ok(worker.terminated);n++;
 worker=new Mock();job=proposeIllumination(source,opts,()=>worker);valid=false;worker.reply({kind:'proposal',bytes:png().buffer});await assert.rejects(job);assert.ok(worker.terminated);valid=true;n++;
 worker=new Mock();job=proposeIllumination(source,opts,()=>worker);controller.abort();await assert.rejects(job);assert.ok(worker.terminated);n++;
 await assert.rejects(proposeIllumination(source,opts,()=>{assert.fail('stale worker spawned')}));n++;
 controller=new AbortController();assert.equal(await proposeIllumination(png(159,200),{signal:controller.signal,isCurrent:()=>true},()=>{assert.fail('small worker spawned')}),null);n++;
 const app=readFileSync('src/BoardApp.tsx','utf8');const compare=app.slice(app.indexOf('const startOcrIlluminationCompare='),app.indexOf('const chooseOcrCandidate='));assert.match(compare,/proposeIllumination\(source.png/);assert.doesNotMatch(compare,/ocrReview\.current\s*=|candidate:\s*"enhanced"|applyReviewedOcr\(/);assert.match(compare,/source\.options\.isCurrent\(\)/);n++;
 const choose=app.slice(app.indexOf('const chooseOcrCandidate='),app.indexOf('const applyReviewedOcr='));assert.match(choose,/source\.drafts\[ocrView\.candidate\]=ocrView\.text/);assert.match(choose,/checked:false/);assert.match(choose,/ocrReview.current=\{result,options:source.options\}/);assert.match(app,/ocrReview.current=null;ocrSourceRaster.current=null; \/\/ claim/);n++;
 // Execute the actual candidate switch and compare callbacks with private synthetic receipts.
 const original={text:'original',confidence:80},enhanced={text:'enhanced',confidence:90};const opts2={signal:new AbortController().signal,isCurrent:()=>true};
 const source2={png:png(),options:opts2,cropUrl:'blob:original',original,drafts:{original:'original'}};const ctx={ocrSourceRaster:{current:source2},ocrComparisonJob:{current:null},ocrCompare:null,boardAssistantBusy:false,ocrView:{status:'review',candidate:'original',text:'edited original',checked:true},ocrReview:{current:{result:original,options:opts2}},ocrEnhancedUrl:{current:null},setOcrCompare:v=>ctx.ocrCompare=v,setOcrView:v=>ctx.ocrView=typeof v==='function'?v(ctx.ocrView):v,proposeIllumination:async()=>png(),createLocalOcr:()=>({recognize:async()=>enhanced}),window:{location:{origin:'https://synthetic.invalid'}},URL:{createObjectURL:()=> 'blob:enhanced'}};
 const live=compare.replace('const [{proposeIllumination},{createLocalOcr}]=await Promise.all([import("./aiBoardIllumination"),import("./aiBoardOcr")]);','')+choose;
 // Bind mutable rendered values through a synthetic scope, exactly as React rerender updates captures.
 const compile=()=>new Function('ctx',`with(ctx){${ts.transpileModule(live,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText}return {startOcrIlluminationCompare,chooseOcrCandidate};}`)(ctx);
 await compile().startOcrIlluminationCompare();assert.equal(ctx.ocrCompare.status,'ready');assert.equal(ctx.ocrView.text,'edited original');assert.equal(ctx.ocrView.checked,false);assert.equal(ctx.ocrReview.current.result,original);n++;
 compile().chooseOcrCandidate('enhanced');assert.equal(ctx.ocrView.text,'enhanced');assert.equal(ctx.ocrReview.current.result,enhanced);assert.equal(ctx.ocrView.checked,false);ctx.ocrView.text='edited enhanced';ctx.ocrView.checked=true;compile().chooseOcrCandidate('original');assert.equal(ctx.ocrView.text,'edited original');assert.equal(ctx.ocrReview.current.result,original);assert.equal(ctx.ocrView.checked,false);compile().chooseOcrCandidate('enhanced');assert.equal(ctx.ocrView.text,'edited enhanced');assert.equal(ctx.ocrView.checked,false);n++;
 ctx.ocrSourceRaster.current=null;compile().chooseOcrCandidate('original');assert.equal(ctx.ocrReview.current.result,enhanced);n++;
 console.log('Optional illumination parity and worker/review gates:',n);
}finally{await server.close()}
