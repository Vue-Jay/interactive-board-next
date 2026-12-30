import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {createRequire} from "node:module";
import {performance} from "node:perf_hooks";
import ts from "typescript";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
const require=createRequire(import.meta.url),modules={};
function load(filename){
  const key="./"+filename.replace(/\.(tsx|ts)$/,""),exports={};
  runInNewContext(ts.transpileModule(readFileSync(new URL("../src/"+filename,import.meta.url),"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  }).outputText,{exports,require:name=>modules[name]??require(name),crypto:{randomUUID}},{filename});
  modules[key]=exports;return exports;
}
const {isInkItem}=load("boardModel.ts");
const {BoardMinimapMarkers:Marker,collectMinimapObjects}=load("BoardMinimapMarkers.tsx");
const item=(id,kind,index,patch={})=>({id,kind,x:index%20*137,y:Math.floor(index/20)*95,width:132,height:90,text:"",...patch});
const selected=new Set(["m2","m25","m511"]);
let reads=0;
const data=Array.from({length:1000},(_,i)=>new Proxy(item("m"+i,i%3===0?"pen":i%3===1?"image":"sticky",i,{rotation:i%7?undefined:37}),{
  get(t,k,r){if(k==="kind")reads++;return Reflect.get(t,k,r);}
}));
const buildOld=items=>items.filter(i=>!isInkItem(i)).slice(0,400);
const oldMarkup=(items,selected)=>React.createElement(React.Fragment,null,...buildOld(items).map(i=>React.createElement("rect",{
  key:i.id,className:"minimap-item "+(selected.has(i.id)?"selected":""),x:i.x,y:i.y,width:Math.max(0,i.width),height:Math.max(0,i.height),
  transform:i.rotation?`rotate(${i.rotation} ${i.x+i.width/2} ${i.y+i.height/2})`:undefined,vectorEffect:"non-scaling-stroke"
})));
const boardMarkup=(items,selectedIds)=>renderToStaticMarkup(React.createElement("svg",null,React.createElement(Marker,{objects:collectMinimapObjects(items),selectedIds})));
const originalMarkup=renderToStaticMarkup(React.createElement("svg",null,oldMarkup(data,selected)));
assert.equal(boardMarkup(data,selected),originalMarkup);
reads=0;const sameObjects=collectMinimapObjects(data),cappedReads=reads;
assert.equal(sameObjects.length,400);
assert.equal(cappedReads,1000,"collection stops at cap instead of scanning whole document");
const previous={objects:sameObjects,selectedIds:selected};
assert.ok(Marker.compare(previous,{objects:collectMinimapObjects([...data,item("fresh-ink","pen",1500)]),selectedIds:new Set(selected)}));
assert.ok(Marker.compare(previous,{objects:collectMinimapObjects(data.map(i=>i.kind==="sticky"?{...i,text:"New",stickerInk:[{id:"mark",points:[{x:0,y:0}]}]}:i)),selectedIds:selected}));
assert.ok(Marker.compare(previous,{objects:collectMinimapObjects(data.map(i=>i.kind==="image"?{...i,assetId:"replacement",imageCrop:{x:.1,y:.1,width:.8,height:.8}}:i)),selectedIds:selected}));
assert.ok(Marker.compare(previous,{objects:sameObjects,selectedIds:new Set([...selected,"not-in-minimap"])}));
for(const [label,changed,selection] of [
  ["move",data.map(i=>i.id==="m2"?{...i,x:i.x+12}:i),selected],
  ["rotate",data.map(i=>i.id==="m2"?{...i,rotation:90}:i),selected],
  ["resize",data.map(i=>i.id==="m2"?{...i,width:258}:i),selected],
  ["different kind",data.map(i=>i.id==="m2"?{...i,kind:"pen"}:i),selected],
  ["reorder",[...data.slice(3),...data.slice(0,3)],selected],
  ["hide",data.filter(i=>i.id!=="m2"),selected],
  ["selected",data,new Set(["m4"])]
]){
  assert.ok(!Marker.compare(previous,{objects:collectMinimapObjects(changed),selectedIds:selection}),label+" must update");
  assert.equal(boardMarkup(changed,selection),renderToStaticMarkup(React.createElement("svg",null,oldMarkup(changed,selection))),label+" markup equivalent");
}
// Deterministic work counters: unchanged object geometry on 30 consecutive
// ink frames. Memo comparator must avoid all 400 marker body executions.
// Timings here are explicit JS comparator/render-body measurements, not FPS.
const oldStart=performance.now();reads=0;
let oldCreated=0;
for(let frame=0;frame<30;frame++){
 const layer=oldMarkup([...data,item("active","pen",frame)],selected);
 oldCreated+=layer.props.children.length;
}
const oldMs=performance.now()-oldStart,oldReads=reads;
const newStart=performance.now();reads=0;
let current=previous,newCreated=0;
for(let frame=0;frame<30;frame++){
 const next={objects:collectMinimapObjects([...data,item("active","pen",frame)]),selectedIds:new Set(selected)};
 if(!Marker.compare(current,next)){newCreated+=Marker.type(next).props.children.length;}
 current=next;
}
const newMs=performance.now()-newStart,newReads=reads;
assert.equal(oldCreated,12000);assert.equal(newCreated,0);
assert.ok(newReads<oldReads);
console.log(JSON.stringify({verified:true,boardItems:data.length,markerCap:400,frames:30,cappedReads,oldReads,newReads,oldCreated,newCreated,
  oldMs:Math.round(oldMs*10)/10,newMs:Math.round(newMs*10)/10,timings:"explicit CPU fixture, not React frame time or browser FPS",selectionMoveRotateResizeHideReorder:true}));
