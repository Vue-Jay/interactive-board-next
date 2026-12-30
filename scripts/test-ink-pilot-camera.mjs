import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const exports={};
new Function("exports",ts.transpileModule(readArchivedInkSource("inkPilotCamera"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports);
const {checkedPilotView,zoomPilotView,panPilotView,touchPilotView,HOME_VIEW,readInkPilotControls,DEFAULT_PILOT_CONTROLS,wheelPilotView}=exports;
const view=checkedPilotView({x:30,y:-15,zoom:2}),anchor={x:170,y:100};
const point=v=>[(anchor.x-v.x)/v.zoom,(anchor.y-v.y)/v.zoom];
assert.deepEqual(point(view),point(zoomPilotView(view,anchor,2)));
assert.deepEqual(zoomPilotView(view,anchor,2),{x:-110,y:-130,zoom:4});
assert.equal(zoomPilotView(view,anchor,1e9).zoom,8);
assert.equal(zoomPilotView(view,anchor,1e-9).zoom,.1);
assert.deepEqual(panPilotView(view,-40,60),{x:-10,y:45,zoom:2});
assert.deepEqual(HOME_VIEW,{x:0,y:0,zoom:1});
assert.ok(Object.isFrozen(view));
for(const invalid of [{x:NaN,y:0,zoom:1},{x:0,y:Infinity,zoom:1},{x:0,y:0,zoom:0},{x:0,y:0,zoom:9}]){
  assert.throws(()=>checkedPilotView(invalid),/invalid_pilot_camera/);
}
assert.throws(()=>zoomPilotView(view,anchor,0),/invalid_pilot_zoom/);
assert.throws(()=>zoomPilotView(view,{x:Infinity,y:0},2),/invalid_pilot_zoom/);
assert.throws(()=>panPilotView(view,NaN,0),/invalid_pilot_camera/);
console.log("Pilot camera: saved view, anchor-preserving zoom, bounds and independent pan PASS");

const p=(x,y)=>({x,y});
assert.deepEqual(touchPilotView(HOME_VIEW,[p(10,20)],[p(40,70)]),{x:30,y:50,zoom:1});
assert.deepEqual(touchPilotView(HOME_VIEW,[p(100,100),p(200,100)],[p(70,120),p(270,120)]),
  {x:-130,y:-80,zoom:2});
assert.deepEqual(touchPilotView({x:-130,y:-80,zoom:2},[p(270,120)],[p(280,130)]),
  {x:-120,y:-70,zoom:2});
assert.equal(touchPilotView({x:0,y:0,zoom:8},[p(0,0),p(20,0)],[p(0,0),p(40,0)]).zoom,8);
assert.deepEqual(touchPilotView(HOME_VIEW,[p(0,0),p(0,0)],[p(10,20),p(10,20)]),{x:10,y:20,zoom:1});
assert.throws(()=>touchPilotView(HOME_VIEW,[p(0,0)],[p(0,0),p(1,1)]),/invalid_pilot_touch/);
console.log("Pilot touch camera: centroid, scale limit, remaining contact rebase PASS");

let reads=[];
const custom=readInkPilotControls("account-a",key=>{reads.push(key);return JSON.stringify({
  wheel:"scroll",zoomSpeed:2,panSpeed:2,invertZoom:true,horizontalShift:true
})});
assert.deepEqual(reads,["lektrus.controls.v1.account-a"]);
assert.deepEqual(custom,{wheel:"scroll",zoomSpeed:2,panSpeed:2,invertZoom:true,horizontalShift:true});
assert.ok(Object.isFrozen(custom));
assert.deepEqual(readInkPilotControls("account-b",()=>null),DEFAULT_PILOT_CONTROLS);
assert.deepEqual(readInkPilotControls("account-b",()=>"{"),DEFAULT_PILOT_CONTROLS);
assert.equal(readInkPilotControls("account-b",()=>{throw Error("storage");}),DEFAULT_PILOT_CONTROLS);
assert.deepEqual(readInkPilotControls("account-b",()=>JSON.stringify({wheel:"bad",zoomSpeed:9,panSpeed:-1,horizontalShift:false})),
  {wheel:"zoom",zoomSpeed:3,panSpeed:.4,invertZoom:false,horizontalShift:false});
const wheel={deltaX:0,deltaY:60,deltaMode:0,ctrlKey:false,metaKey:false,shiftKey:false,height:500};
assert.deepEqual(wheelPilotView(HOME_VIEW,p(200,150),custom,wheel),{x:0,y:-120,zoom:1});
assert.deepEqual(wheelPilotView(HOME_VIEW,p(200,150),custom,{...wheel,shiftKey:true}),{x:-120,y:0,zoom:1});
assert.deepEqual(wheelPilotView(HOME_VIEW,p(200,150),{...custom,horizontalShift:false},{...wheel,shiftKey:true}),{x:0,y:-120,zoom:1});
assert.deepEqual(wheelPilotView(HOME_VIEW,p(200,150),custom,{...wheel,deltaY:2,deltaMode:1}),{x:0,y:-64,zoom:1});
assert.deepEqual(wheelPilotView(HOME_VIEW,p(200,150),custom,{...wheel,deltaY:1,deltaMode:2}),{x:0,y:-1000,zoom:1});
assert.deepEqual(wheelPilotView(HOME_VIEW,p(200,150),DEFAULT_PILOT_CONTROLS,{...wheel,metaKey:true}),{x:0,y:-60,zoom:1});
const inverted=wheelPilotView(HOME_VIEW,p(200,150),custom,{...wheel,deltaY:100,ctrlKey:true});
assert.ok(Math.abs(inverted.zoom-Math.exp(.4))<1e-12);
assert.ok(Math.abs((200-inverted.x)/inverted.zoom-200)<1e-9);
assert.ok(Math.abs((150-inverted.y)/inverted.zoom-150)<1e-9);
console.log("Pilot controls: account scope, fallback, scroll/zoom toggle, invert, Shift and delta units PASS");
