/** A returned device is no longer present on this shared tabletop. A late
 * position, power or parameter change must not implicitly place it again. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
const cache=new Map();
function load(file){
 const resolved=path.resolve(file);
 if(cache.has(resolved))return cache.get(resolved).exports;
 const mod={exports:{}};cache.set(resolved,mod);
 const js=ts.transpileModule(fs.readFileSync(resolved,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2023}}).outputText;
 new Function("require","module","exports",js)(name=>{
  if(!name.startsWith("."))throw Error("Unexpected "+name);
  return load(path.resolve(path.dirname(resolved),name+".ts"));
 },mod,mod.exports);
 return mod.exports;
}
const lab=load("src/lektrusChemistryBenchModel.ts");
const boardMerge=load("src/lektrusBoardThreeWayMerge.ts");
const board=load("src/boardModel.ts");
const live=load("src/lektrusLabLiveSync.ts");
const wrap=bench=>({id:"qa-lab",kind:"graph",graphFigureId:"chem-experiment-free",graphPurpose:"geometry",x:20,y:30,width:650,height:420,text:"",scienceLabBench:bench});
const doc=bench=>({version:1,title:"School lab",view:{x:0,y:0,zoom:1},items:[wrap(bench)]});
const parse=bench=>board.parseDocument(JSON.stringify(doc(bench))).items[0].scienceLabBench;
const ids=bench=>lab.placedLabDevices(bench).map(d=>d.id);
const original=lab.addPlacedLabDevice(lab.defaultLabBench(),"hotplate",{x:30,y:70});
const id=ids(original)[0];
const moved=lab.movePlacedLabDevice(original,id,55,80);
const removed=lab.returnPlacedLabDevice(original,id);
assert.ok(!ids(removed).includes(id));assert.equal(lab.placedLabDevices(moved)[0].x,55);
const cases=[
 {name:"held device move vs peer return",before:original,mine:moved,peer:removed,id},
 {name:"late device settings vs peer return",before:original,mine:lab.setLabHotplateTemperature(original,id,180),peer:removed,id},
];
for(const {name,before,mine,peer,id} of cases){
 const merged=lab.mergeLabBench(before,mine,peer);
 console.log(JSON.stringify({name,merged:ids(merged),expected:ids(peer)}));
 assert.ok(!ids(merged).includes(id),name+": stale edit must not recreate returned device");
 assert.deepEqual(ids(lab.mergeLabBench(before,peer,mine)),ids(peer),name+": same result with participant order reversed");
 const save=boardMerge.mergeBoardDocumentEdits(doc(before),doc(mine),doc(peer));
 assert.deepEqual(ids(save.items[0].scienceLabBench),ids(peer),name+": durable revision rebase cannot revive device");
 assert.deepEqual(ids(parse(merged)),ids(peer),name+": persisted result remains readable");
 const packet=JSON.parse(JSON.stringify(live.labLiveEditorDiff(wrap(before),wrap(mine))));
 const preview=live.applyLabLivePreview(wrap(peer),undefined,packet);
 // The existing ID-op receiver already refuses to revive an absent ID.
 // Leave that shared receiver unchanged; only the durable domain needed fixing.
 assert.ok(!preview||!ids(preview.scienceLabBench).includes(id),name+": old preview cannot revive ID");
}
// Do not lose independent equipment, vessel edits or legacy migrated IDs.
const withOther=lab.addPlacedLabDevice(original,"stirrer",{x:70,y:76});
const other=ids(withOther).find(x=>x!==id);
const localBoth=lab.positionLabVessel(lab.movePlacedLabDevice(withOther,id,55,80),"v1",60,66);
const peerAdded=lab.addPlacedLabDevice(lab.returnPlacedLabDevice(withOther,id),"cooler",{x:48,y:74});
const newId=ids(peerAdded).find(x=>x!==other);
const combined=lab.mergeLabBench(withOther,localBoth,peerAdded);
assert.deepEqual(new Set(ids(combined)),new Set([other,newId]));
assert.equal(combined.vessels[0].x,60);assert.equal(combined.vessels[0].y,66);
assert.equal(lab.placedLabDevices(parse(combined)).length,2);
const legacy={...lab.defaultLabBench(),devices:["hotplate"]};
const legacyId=ids(legacy)[0];
assert.deepEqual(ids(lab.mergeLabBench(legacy,lab.movePlacedLabDevice(legacy,legacyId,60,78),lab.returnPlacedLabDevice(legacy,legacyId))),[]);
// An active stirrer can set a coupled display reference while a peer returns
// that very apparatus. No stale pointer to nonexistent equipment may make
// the durable board fail its own parser after the identity decision.
let active=lab.putLabReagent(lab.defaultLabBench(),"v1","H2O",{value:25,unit:"ml"});
active=lab.addPlacedLabDevice(active,"stirrer",{x:48,y:74});
const stirrer=ids(active)[0];
active=lab.applyPlacedLabDevice(active,stirrer,"v1");
const switched=lab.setPlacedDevicePower(active,stirrer,true);
assert.equal(switched.stirringVesselId,"v1");
const returned=lab.returnPlacedLabDevice(active,stirrer);
assert.equal(returned.stirringVesselId,undefined);
const mergedStirrer=lab.mergeLabBench(active,switched,returned);
assert.deepEqual(ids(mergedStirrer),[]);
assert.equal(mergedStirrer.stirringVesselId,undefined);
assert.deepEqual(ids(parse(mergedStirrer)),[]);
assert.deepEqual(mergedStirrer.vessels[0].doses,returned.vessels[0].doses,"virtual water inventory unchanged");
// Preserve actual solid and liquid in a real virtual filtering operation.
// A peer acting on the earlier empty cartridge must not silently discard
// the solid when its source vessel has already become empty.
let sandWater=lab.putLabReagent(lab.defaultLabBench(),"v1","H2O",{unit:"ml",value:20});
sandWater=lab.putLabReagent(sandWater,"v1","SiO2",{unit:"g",value:2});
sandWater=lab.addLabVessel(sandWater,"beaker",{x:70,y:70});
sandWater=lab.addPlacedLabDevice(sandWater,"filter",{x:30,y:70});
const filterId=ids(sandWater)[0];
const separated=lab.pourLabIntoFilter(sandWater,"v1",filterId);
assert.notEqual(separated,sandWater);
const residue=lab.placedLabDevices(separated)[0].collectedResidue;
assert.equal(residue.formula,"SiO2");assert.equal(residue.massG,2);
assert.strictEqual(lab.returnPlacedLabDevice(separated,filterId),separated);
const staleReturn=lab.returnPlacedLabDevice(sandWater,filterId);
assert.deepEqual(ids(staleReturn),[]);
for(const [first,second] of [[separated,staleReturn],[staleReturn,separated]]){
 const conserved=lab.mergeLabBench(sandWater,first,second);
 assert.deepEqual(ids(conserved),[filterId],"actual retained solid prevents returning the cartridge from an obsolete empty snapshot");
 assert.deepEqual(lab.placedLabDevices(conserved)[0].collectedResidue,residue);
 assert.deepEqual(JSON.parse(JSON.stringify(conserved.vessels)),JSON.parse(JSON.stringify(separated.vessels)),"one exact physical inventory: no donor restoration or missing filtrate");
 assert.deepEqual(lab.placedLabDevices(parse(conserved))[0].collectedResidue,residue);
}
console.log("Lab device peer removal: both merge orders, durable rebase, existing live gate, independent edits, legacy IDs, coupled reference and retained filter material OK.");
