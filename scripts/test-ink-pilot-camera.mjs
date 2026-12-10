import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const exports={};
new Function("exports",ts.transpileModule(readFileSync(new URL("../src/inkPilotCamera.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports);
const {checkedPilotView,zoomPilotView,panPilotView,touchPilotView,HOME_VIEW}=exports;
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
