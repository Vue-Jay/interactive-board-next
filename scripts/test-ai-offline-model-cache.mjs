import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const file = "src/aiSubjectIntentClassifier.ts";
const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
  .replace('import { AI_SUBJECT_MODEL_VERSION } from "./aiSubjectIntentModelVersion";', 'const AI_SUBJECT_MODEL_VERSION = "test-model";')
  .replace("${import.meta.env.BASE_URL}", "/")
  .replace(/^export\s+/gm, "");
const output = ts.transpileModule(source, {
  fileName: file,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const createLoader = () => new Function(`${output}\nreturn { loadCurriculumSubjectModel, matchCanonicalCurriculumTopic, classifyCurriculumSubject };`)();
const values = new Map();
globalThis.localStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key),
};

const knownModel = {
  subjects: ["Математика", "Физика"], priors: { "Математика": 0, "Физика": -5 },
  features: ["w:треугольник", "b:состав_числа"],
  featureWeights: { "Математика": [-1, 1], "Физика": [-10, -10] },
  topicIndex: { "теорема пифагора": "Математика" }, confidenceThreshold: 0,
};
let networkRequests = 0;
globalThis.fetch = async url => {
  networkRequests += 1;
  assert.equal(url, "/models/aiSubjectIntentModel.json?v=test-model");
  return { ok: true, json: async () => knownModel };
};

const firstLaunch = createLoader();
assert.equal(networkRequests, 0, "Importing the classifier must not fetch the model eagerly");
await firstLaunch.loadCurriculumSubjectModel();
assert.equal(networkRequests, 1, "Opening the assistant downloads its model once");
assert.ok(values.has("lectrus.ai.subject-model.test-model"), "The downloaded model must persist locally");

globalThis.fetch = async () => {
  networkRequests += 1;
  throw new Error("network is disabled for the restarted app");
};
const restartedApp = createLoader();
await restartedApp.loadCurriculumSubjectModel();
assert.equal(networkRequests, 1, "A fresh app instance must load the cached model without network access");
assert.equal(restartedApp.matchCanonicalCurriculumTopic("Теорема Пифагора"), "Математика");
assert.equal(restartedApp.classifyCurriculumSubject("треугольник"), "Математика", "The cached compact model must classify with its shared feature index");
assert.equal(restartedApp.classifyCurriculumSubject("состав числа"), "Математика", "The classifier must match neighboring-word features after an offline restart");

console.log("AI offline cache: lazy first download and fresh offline restart from local model cache OK");

// A normal board receives its own script before optional curriculum caching.
// On the worker the same digest URLs can be warmed without evaluating them.
{
 const {runInNewContext}=await import("node:vm");
 const src=readFileSync(new URL("../public/sw.js",import.meta.url),"utf8");
 const origin="https://board.invalid",board="/assets/BoardApp-localBuild1.js";
 const generator="/assets/aiCurriculumGenerator-localBuild1.js";
 const schoolView="/assets/LektrusSchoolDiagramView-localBuild1.js", schoolStyle="/assets/LektrusSchoolDiagramView-localBuild1.css";
 const listeners={},objects=new Map(),requests=[];
 let unlockManifest;
 let manifest=new Promise(resolve=>{unlockManifest=resolve});
 const response=body=>({ok:true,type:"basic",text:async()=>body,clone(){return response(body)}});
 const pathname=req=>typeof req==="string"?req:new URL(req.url).pathname;
 const cache={match:async req=>objects.get(pathname(req)),put:async(req,res)=>objects.set(pathname(req),res)};
 runInNewContext(src,{URL,Response,caches:{open:async()=>cache},fetch:async (req,options)=>{
  const path=pathname(req);requests.push(path);
  if(path==="/ai-offline-assets.json"||path===generator||path===schoolView||path===schoolStyle)
   assert.equal(options?.priority,"low","Optional warm should yield to foreground board requests");
  if(path==="/ai-offline-assets.json")return response(await manifest);
  assert.ok(path.startsWith("/assets/"),path);
  return response("test asset");
 },self:{location:{origin},addEventListener:(type,fn)=>{listeners[type]=fn;}}});
 function request(path){
  let immediate,background;
  listeners.fetch({request:{method:"GET",url:origin+path,mode:"same-origin",cache:"default"},
   respondWith:value=>{immediate=value},waitUntil:value=>{background=value}});
  return {immediate,background};
 }
 const loading=request(board);
 assert.ok((await loading.immediate).ok,"Board entry must not wait for the manifest");
 assert.equal(objects.has(generator),false);
 unlockManifest(JSON.stringify({board:board.slice(1),assets:[generator.slice(1),schoolView.slice(1),schoolStyle.slice(1)]}));
 await loading.background;
 assert.ok(objects.has(generator));assert.ok((await request(generator).immediate).ok);
 assert.ok(objects.has(schoolView));assert.ok((await request(schoolView).immediate).ok);
 assert.ok(objects.has(schoolStyle));assert.ok((await request(schoolStyle).immediate).ok);
 assert.deepEqual(requests,[board,"/ai-offline-assets.json",generator,schoolView,schoolStyle]);
 await request(board).background;
 assert.equal(requests.length,5,"Already warmed release must not refetch the manifest");
 const other="/assets/BoardApp-other.js";
 manifest=Promise.resolve(JSON.stringify({board:other.slice(1),assets:["https://external.invalid/x.js"]}));
 const unsafe=request(other);await unsafe.immediate;await unsafe.background;
 assert.equal(objects.has("https://external.invalid/x.js"),false);
 assert.deepEqual(requests.slice(5),[other,"/ai-offline-assets.json"]);
 const future="/assets/BoardApp-unlistedBuild.js";
 manifest=Promise.resolve(JSON.stringify({board:other.slice(1),assets:["assets/signed-by-different-build.js"]}));
 const mismatch=request(future);await mismatch.immediate;await mismatch.background;
 assert.equal(objects.has("/assets/signed-by-different-build.js"),false);
 assert.equal(request("/api/v1/boards/secret").immediate,undefined);
 console.log("AI offline assets: nonblocking worker warm, hashed same-origin assets, no mismatched release/private caching PASS");
}
