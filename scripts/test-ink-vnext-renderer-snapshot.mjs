import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const modules=new Map();
function load(name){
  if(modules.has(name))return modules.get(name);
  const output={};modules.set(name,output);
  vm.runInNewContext(ts.transpileModule(readArchivedInkSource(name),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports:output, require:path=>load(path.slice(2)),TextEncoder});
  return output;
}
const exports=load("inkVNextRenderer");
// Minimal DOM/clock contract, deterministic frames. The existing Chromium
// suite separately exercises the same renderer against actual SVG elements.
class Node{
  constructor(doc){this.ownerDocument=doc;this.childNodes=[];this.parent=null;this.attributes=new Map()}
  setAttribute(key,value){this.attributes.set(key,value)}
  appendChild(node){node.remove();node.parent=this;this.childNodes.push(node);return node}
  remove(){if(this.parent){const children=this.parent.childNodes;children.splice(children.indexOf(this),1);this.parent=null}}
  replaceChildren(){for(const child of [...this.childNodes])child.remove()}
}
const doc={createElementNS:()=>new Node(doc)};
const world=new Node(doc),frames=new Map();let serial=0,reads=0,enumerations=0,listener;
const clock={request:cb=>{frames.set(++serial,cb);return serial},cancel:id=>frames.delete(id)};
const paint=()=>{assert.equal(frames.size,1);const [id,cb]=frames.entries().next().value;frames.delete(id);cb()};
const stroke=(id,x=0)=>({id,kind:"pen",color:"#123456",weight:3,translation:[0,0],rotation:0,count:1,tail:{previous:null,points:[[x,0]]}});
let view=new Map(["source","other"].map(id=>[id,stroke(id)]));
const store={get:id=>{reads++;return view.get(id)},getIds:()=>{enumerations++;return [...view.keys()]},
  subscribeChanges:fn=>{listener=fn;return()=>{listener=undefined}}};
const renderer=exports.mountInkRenderer(world,store,clock);
const ids=()=>world.childNodes.map(n=>n.attributes.get("data-ink-id"));
paint();assert.deepEqual(ids(),["source","other"]);const survivor=world.childNodes[1];
// Ordinary updates remain strictly keyed, including an optimistic cut.
const enumBefore=enumerations;reads=0;
view.delete("source");view.set("predicted-left",stroke("predicted-left"));view.set("predicted-right",stroke("predicted-right"));
listener(new Set(["source","predicted-left","predicted-right"]),false);paint();
assert.deepEqual(ids(),["other","predicted-left","predicted-right"]);assert.equal(reads,3);assert.equal(enumerations,enumBefore);
// Blocking can invalidate optimistic geometry before the snapshot hint is
// constructed. The hint then contains source IDs, not the displayed fragments.
view=new Map();listener(new Set(["source","other"]),true);paint();
assert.deepEqual(ids(),[],"a blocked projection must remove EVERY owned fragment");assert.equal(renderer.metrics().strokes,0);
// Even an empty hint must reconcile a replacement containing new IDs, and
// preserve/reorder surviving nodes in the authoritative order.
view=new Map([["a",stroke("a")],["b",stroke("b")]]);listener(new Set(),true);paint();
const b=world.childNodes[1];view=new Map([["b",stroke("b",3)],["c",stroke("c")]]);
listener(new Set(),true);paint();assert.deepEqual(ids(),["b","c"]);assert.equal(world.childNodes[0],b);
assert.equal(b.childNodes[0].attributes.get("d"),"M3 0 L3 0");assert.equal(survivor.parent,null);
// A snapshot coalesced with later incremental changes reads the latest view.
view=new Map([["c",view.get("c")]]);listener(new Set(),true);view.set("d",stroke("d"));listener(new Set(["d"]),false);paint();
assert.deepEqual(ids(),["c","d"]);
const before=renderer.metrics();const scans=enumerations;reads=0;
view.set("d",stroke("d",5));listener(new Set(["d"]),false);paint();
assert.equal(enumerations,scans);assert.equal(reads,1);assert.equal(renderer.metrics().updates,before.updates+1);
renderer.dispose();assert.deepEqual(ids(),[]);assert.equal(listener,undefined);
console.log("Ink vNext renderer snapshot: optimistic fragments removed, exact replacement/order, stable nodes, keyed fast path passed");
