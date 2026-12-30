import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const transpile=path=>ts.transpileModule(read(path),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
}).outputText;
function load(moduleCode,dependencies={}){
 const exports={};
 new Function("exports","require",moduleCode)(exports,name=>{
  if(name in dependencies)return dependencies[name];
  return {};
 });
 return exports;
}
const names=load(transpile("src/lektrusGeometryPointNames.ts"));
const plane=load(transpile("src/coordinatePlane.ts"));
// A peer deleting another point must not retarget an active dragged point.
{
 const a={x:-5,y:-4,label:""},b={x:0,y:0,label:""},c={x:4,y:-3,label:""};
 assert.equal(plane.resolveCoordinatePointIndex([b,c],[a,b,c],1),0);
 assert.equal(plane.resolveCoordinatePointIndex([a,c],[a,b,c],1),-1);
 assert.equal(plane.resolveCoordinatePointIndex([b,{...b},c],[a,b,c],1),-1);
 assert.equal(plane.resolveCoordinatePointIndex([{...a},{...b},{...b}],[a,b,b],1),1);
 const stable=[{...a,id:"a"},{...b,id:"b"},{...c,id:"c"}];
 assert.equal(plane.resolveCoordinatePointIndex([{...stable[2],x:8},{...stable[1],x:6}],stable,1),1);
 assert.equal(plane.resolveCoordinatePointIndex([stable[0],stable[2]],stable,1),-1);
 assert.equal(plane.resolveCoordinatePointIndex([stable[1],{...stable[1]}],stable,1),-1);
}

const presets=load(transpile("src/lektrusMathPresets.ts"));
const initialPlane=presets.makeMathPresetItem("blank",400,500,"default-plane");
assert.deepEqual(plane.planeRange(initialPlane),{xMin:-10,xMax:10,yMin:-10,yMax:10});
assert.equal(initialPlane.width,initialPlane.height,"Equal coordinate ranges must start with a square plane");
assert.equal(initialPlane.x+initialPlane.width/2,400);
assert.equal(initialPlane.y+initialPlane.height/2,500);
assert.equal(initialPlane.graphGridStep,1);
assert.equal(initialPlane.graphSnap,true);
const initialTicks=plane.planeAxisLayout(plane.planeRange(initialPlane),initialPlane.width/20,initialPlane.graphGridStep,plane.planeAxisLabelFont());
assert.equal(initialTicks.labelStep,1,"New plane must display unit labels without overlaps");
assert.equal(initialTicks.gridStep,1);
const initialLine=presets.makeMathPresetItem("number-line",0,0,"default-line");
assert.deepEqual([initialLine.graphXMin,initialLine.graphXMax,initialLine.graphGridStep],[-10,10,1]);
const coordinateItem={kind:"graph",graphPurpose:"coordinates",width:600,height:300,graphXMin:-10,graphXMax:10,graphYMin:-5,graphYMax:5};
assert.equal(plane.isCoordinatePlane(coordinateItem),true);
assert.equal(plane.isCoordinatePlane({...coordinateItem,graphPurpose:"function"}),false);
const range={xMin:-10,xMax:10,yMin:-5,yMax:5};
const rect={width:400,height:200};
const editorDraft={...range,title:"Coordinates",purpose:"coordinates",boardWidth:400,boardHeight:200};
assert.deepEqual(plane.planeSizeForRange(editorDraft,rect,{...editorDraft,xMax:30}),{width:800,height:200});
assert.deepEqual(plane.scalePlaneRange(editorDraft,.8),{xMin:-8,xMax:8,yMin:-4,yMax:4});
assert.deepEqual(plane.planeSizeForRange(range,rect,{...range,xMax:30}),{width:800,height:200});
assert.deepEqual(plane.planeSizeForRange(range,rect,{...range,yMax:15}),{width:400,height:400});
const zoomItem={...coordinateItem,width:400,height:200,graphXMin:-10,graphXMax:10,graphYMin:-5,graphYMax:5,graphPoints:[{x:2,y:3}]};
const wide=plane.resizeCoordinatePlane(zoomItem,{...zoomItem,width:800,height:200},"e");
assert.equal(wide.graphXMin,-10);assert.equal(wide.graphXMax,30);
assert.equal(wide.graphXMax-wide.graphXMin,40);
assert.equal(wide.graphYMax-wide.graphYMin,10);
assert.deepEqual(wide.graphPoints,zoomItem.graphPoints);
const zoomed=plane.zoomCoordinatePlane(zoomItem,.8);
assert.equal(zoomed.width,400);assert.equal(zoomed.height,200);
assert.equal(zoomed.graphXMax-zoomed.graphXMin,16);
assert.equal(zoomed.graphYMax-zoomed.graphYMin,8);
assert.deepEqual(zoomed.graphPoints,zoomItem.graphPoints);
assert.equal(plane.planeAxisLabelScale(zoomItem.graphAxisLabelScale),1);
assert.equal(zoomed.graphAxisLabelScale,1.25);
assert.equal(plane.zoomCoordinatePlane(zoomItem,1.25).graphAxisLabelScale,.8);
assert.deepEqual(plane.zoomCoordinatePlane(zoomed,1.25),zoomItem);
assert.equal(plane.resizeCoordinatePlane(zoomed,{...zoomed,width:800},"e").graphAxisLabelScale,1.25);
assert.equal(plane.planeAxisLabelScale(wide.graphAxisLabelScale),1);
assert.equal(plane.zoomPlaneAxisLabelScale(1,range,plane.scalePlaneRange(range,.8)),1.25);
assert.equal(plane.zoomPlaneAxisLabelScale(1.25,range,range),1.25);
assert.equal(plane.planeAxisLabelScale(1e12),1e9);
assert.equal(plane.planeAxisLabelScale(1e-12),1e-9);
assert.equal(plane.planeAxisLabelScale(NaN),1);
assert.equal(plane.planeAxisLabelFont(),14);
assert.equal(plane.planeAxisLabelFont(100),16);
assert.equal(plane.planeAxisLabelFont(.01),12);
assert.ok(plane.planeAxisLabelFont(1.25)>14&&plane.planeAxisLabelFont(1.25)<16);
assert.ok(plane.planeAxisLabelFont(.8)<14&&plane.planeAxisLabelFont(.8)>12);
const square=extent=>({xMin:-extent,xMax:extent,yMin:-extent,yMax:extent});
const layout=(pixels,extent=40,font=14,grid=1)=>plane.planeAxisLayout(square(extent),pixels,grid,font);
for(const [p,e,want] of [[100,40,1],[30,40,2],[10,40,5],[5,40,10],[2.5,40,20],[1,100,50],[40,5,1],[2000,.1,.05]])assert.equal(layout(p,e).labelStep,want);
assert.deepEqual(layout(40,5).xLabels,[-5,-4,-3,-2,-1,1,2,3,4,5]);
const reported={xMin:-10,xMax:20,yMin:-6,yMax:6};
const screenshot=plane.planeAxisLayout(reported,21,1,14);
assert.equal(screenshot.labelStep,2);
assert.deepEqual(screenshot.xLabels,[-10,-8,-6,-4,-2,2,4,6,8,10,12,14,16,18,20]);
assert.deepEqual(screenshot.yLabels,[-6,-4,-2,2,4,6]);
assert.equal(plane.planeAxisLayout(reported,60,1,14).labelStep,1);
assert.equal(plane.planeAxisLayout(reported,8,1,14).labelStep,5);
const floating=plane.planeAxisLayout({xMin:-10.123456789,xMax:10.987654321,yMin:-5.1,yMax:5.1},26,1,14);
assert.equal(floating.labelStep,plane.planeAxisLayout({xMin:-10,xMax:10,yMin:-5,yMax:5},26,1,14).labelStep);
let labelProbe={...zoomItem,width:1494,height:919,graphXMin:-33,graphXMax:38,graphYMin:-22,graphYMax:21};
const labelInterval=item=>{
 const r=plane.planeRange(item),unit=Math.min(item.width/(r.xMax-r.xMin),item.height/(r.yMax-r.yMin));
 const l=plane.planeAxisLayout(r,unit,1,plane.planeAxisLabelFont(item.graphAxisLabelScale));
 for(const [labels,grid] of [[l.xLabels,l.xGrid],[l.yLabels,l.yGrid]])for(const v of labels){
  assert.ok(plane.isPlaneMajorTick(v,l.labelStep));
  assert.ok(grid.some(g=>Math.abs(g-v)<1e-7),"Every label sits on a grid line");
 }
 return l.labelStep;
};
const intervals=[labelInterval(labelProbe)];
for(let i=0;i<8;i++){labelProbe=plane.zoomCoordinatePlane(labelProbe,1.25);intervals.push(labelInterval(labelProbe));}
assert.ok(intervals.every((step,i)=>i===0||step>=intervals[i-1]),"Zoom out must never densify labels");
assert.ok(intervals.at(-1)>intervals[0]);
for(let i=8;i>0;i--){labelProbe=plane.zoomCoordinatePlane(labelProbe,.8);assert.equal(labelInterval(labelProbe),intervals[i-1],"Reverse zoom restores the interval")}
assert.deepEqual(plane.planeAxisLayout(square(1),0,1,14).xLabels,[]);
const manualRange={xMin:-30,xMax:30,yMin:-20,yMax:20};
const manual=plane.planeAxisLayout(manualRange,50,1,14,3);
assert.equal(manual.labelStep,3);
assert.ok(manual.xLabels.includes(3)&&manual.yLabels.includes(3));
assert.equal(plane.planeAxisLayout(manualRange,5,1,14,3).labelStep,15);
assert.equal(plane.planeAxisLayout(square(1),300,1,14,.25).labelStep,.25);
assert.equal(plane.planeAxisLayout(manualRange,50,1,14,-1).labelStep,1);
assert.equal(plane.validPlaneLabelStep(0),false);
assert.equal(plane.validPlaneLabelStep(.001),true);
assert.equal(plane.validPlaneLabelStep(1e7),false);
const manualItem={...zoomItem,graphAxisLabelStep:3};
assert.equal(plane.zoomCoordinatePlane(manualItem,.8).graphAxisLabelStep,3);
assert.equal(plane.resizeCoordinatePlane(manualItem,{...manualItem,width:800},"e").graphAxisLabelStep,3);
let far=zoomItem;
for(let i=0;i<8;i++)far=plane.zoomCoordinatePlane(far,1.25);
for(let i=0;i<8;i++)far=plane.zoomCoordinatePlane(far,.8);
assert.ok(Math.abs(plane.planeAxisLabelScale(far.graphAxisLabelScale)-1)<1e-8);
assert.ok(Math.abs(plane.planeAxisLabelFont(far.graphAxisLabelScale)-14)<1e-6);
assert.equal(plane.resizeCoordinatePlane({...zoomItem,graphPurpose:"geometry"},{...zoomItem,width:800},"e").graphXMax,10);
for(const [handle,width,height,expected] of [
 ["w",800,200,[-30,10,-5,5]],
 ["n",400,400,[-10,10,-5,15]],
 ["s",400,400,[-10,10,-15,5]],
 ["nw",800,400,[-30,10,-5,15]],
 ["ne",800,400,[-10,30,-5,15]],
 ["sw",800,400,[-30,10,-15,5]],
 ["se",800,400,[-10,30,-15,5]],
 ["e",200,200,[-10,0,-5,5]],
 ["w",200,200,[0,10,-5,5]],
 ["n",400,100,[-10,10,-5,0]],
 ["s",400,100,[-10,10,0,5]]
]){
 const resized=plane.resizeCoordinatePlane(zoomItem,{...zoomItem,width,height},handle);
 assert.deepEqual([resized.graphXMin,resized.graphXMax,resized.graphYMin,resized.graphYMax],expected,handle);
 assert.deepEqual(resized.graphPoints,zoomItem.graphPoints);
}
assert.deepEqual(plane.coordinatePlaneViewport(coordinateItem),{width:600,height:300});
// The rendered SVG user-unit to board-unit ratio is constant, so the
// explicit axis font scale stays constant at every object size.
for(const [width,height] of [[1200,300],[300,300],[600,600],[600,150],[60,60],[1700,2400]]){
 const resized={...coordinateItem,width,height};
 const viewport=plane.coordinatePlaneViewport(resized);
 assert.deepEqual(viewport,{width,height});
 assert.equal(width/viewport.width,1);
 assert.equal(height/viewport.height,1);
}
// A point on the original plane stays at exactly the same local position
// when expanding rightwards/downwards; clicking still resolves its coordinates.
const planeExpandedRight=plane.resizeCoordinatePlane(coordinateItem,{...coordinateItem,width:1200},"e");
const planeExpandedBottom=plane.resizeCoordinatePlane(coordinateItem,{...coordinateItem,height:600},"s");
for(const item of [coordinateItem,planeExpandedRight,planeExpandedBottom]){
 assert.deepEqual(plane.planePointFromSvg(item,{x:360,y:180}),{x:2,y:-1});
}
assert.deepEqual(plane.coordinatePlaneViewport({...coordinateItem,graphPurpose:"number-line",width:1200,height:200}),{width:600,height:360});
assert.deepEqual(plane.planePointFromSvg(coordinateItem,{x:345,y:175}),{x:2,y:-1});
assert.deepEqual(plane.planePointFromSvg({...coordinateItem,graphSnap:false},{x:345,y:175}),{x:1.5,y:-.8333});
assert.deepEqual(plane.planePointFromSvg({...coordinateItem,graphPurpose:"number-line"},{x:345,y:175}),{x:2,y:0});
assert.deepEqual(plane.planePointFromSvg({...coordinateItem,graphSnap:true},{x:345,y:175}),{x:2,y:-1});
const constraints=load(transpile("src/lektrusGeometryConstraints.ts"));
const precise=load(transpile("src/lektrusGeometryPrecision.ts"));
const math=load(transpile("src/LektrusGraphEditor.tsx"),{
 "./lektrusGeometryPointNames":names,
 "./lektrusGeometryConstraints":constraints,
 "./lektrusGeometryPrecision":precise
});
const linking=load(transpile("src/lektrusGeometryExistingPoints.ts"),{
 "./lektrusGeometryPointNames":names
});
const {nextGeometryPointLabel,availableGeometryLabel,isGeometryLabelInUse,repairGeometryPointLabels}=names;
const {lockGeometryConstraint,moveGeometryVertex,forgetGeometryConstraint,removeVertexConstraints,magneticGeometrySnap}=constraints;
const forest=()=>({
 points:[{x:0,y:0,label:"A"},{x:4,y:3,label:"B"},{x:4,y:5,label:"C"}],
 constraints:[],xMin:-10,xMax:10,yMin:-10,yMax:10
});
const h=lockGeometryConstraint(forest(),[0,1],"horizontal");
assert.equal(h.error,undefined);
assert.equal(h.draft.points[1].y,0);
assert.equal(h.draft.constraints.length,1);
const movedAnchor=moveGeometryVertex(h.draft,0,1,2);
assert.equal(movedAnchor.points[1].y,2,"dependent vertex follows a moving parent");
const draggedChild=moveGeometryVertex(movedAnchor,1,7,9);
assert.equal(draggedChild.points[1].y,2,"direct child drag stays horizontal");
const v=lockGeometryConstraint(forest(),[0,1],"vertical");
assert.equal(v.draft.points[1].x,0);
assert.equal(moveGeometryVertex(v.draft,1,9,6).points[1].x,0);
const lengthLock=lockGeometryConstraint(forest(),[0,1],"distance",5);
assert.equal(lengthLock.error,undefined);
const shiftedLength=moveGeometryVertex(lengthLock.draft,0,1,2);
assert.ok(Math.abs(Math.hypot(
 shiftedLength.points[1].x-shiftedLength.points[0].x,
 shiftedLength.points[1].y-shiftedLength.points[0].y)-5)<1e-5);
const circleDrag=moveGeometryVertex(shiftedLength,1,5,10);
assert.ok(Math.abs(Math.hypot(
 circleDrag.points[1].x-circleDrag.points[0].x,
 circleDrag.points[1].y-circleDrag.points[0].y)-5)<1e-5);
const chained=lockGeometryConstraint(h.draft,[1,2],"vertical");
assert.equal(chained.error,undefined);
assert.equal(moveGeometryVertex(chained.draft,1,2,0).points[2].x,2,
 "constraints follow descendants transitively");
assert.ok(lockGeometryConstraint(chained.draft,[2,0],"horizontal").error,
 "circular vertex dependencies are rejected");
assert.ok(lockGeometryConstraint(chained.draft,[0,2],"distance",4).error,
 "a child accepts at most one controlling parent");
assert.equal(forgetGeometryConstraint(chained.draft,0).constraints.length,1);
assert.deepEqual(removeVertexConstraints(chained.draft.constraints,1),[],
 "deleting the shared vertex drops both adjacent constraints");
assert.deepEqual(magneticGeometrySnap(forest().points,-1,4.08,2.6,.1),
 {x:4,y:2.6,axis:"x"},"magnet aligns one coordinate without merging vertices");
assert.deepEqual(magneticGeometrySnap([{x:4,y:3}],0,4.08,3.04,.1),
 {x:4.08,y:3.04,axis:null},"magnet never aligns with itself");
const boundedForest={...forest(),xMax:4};
assert.ok(lockGeometryConstraint(boundedForest,[0,1],"distance",9).error,
 "invalid persistent links cannot move a vertex out of view");
const {appendFreeSketchPoint,appendFreeSketchBoard,closeFreeSketch,freeSketchClosingIndex,removeGraphPoint,closeFreeSketchBoard,removeGraphBoardPoint}=math;

assert.equal(nextGeometryPointLabel([]),"A");
const legacy=repairGeometryPointLabels([{label:"A"},{label:"C"},{label:"C"},{label:"C"},{label:"D"}]);
assert.deepEqual(legacy.map(p=>p.label),["A","C","B","E","D"],
 "fix preexisting duplicate labels without changing valid first instances");
assert.equal(new Set(legacy.map(p=>p.label)).size,legacy.length);

assert.equal(nextGeometryPointLabel([{label:"A"},{label:"C"},{label:"c"}]),"B");
assert.equal(nextGeometryPointLabel([{label:"А"},{label:"В"},{label:"С"}]),"D",
 "visually identical Cyrillic vertices reserve their Latin counterparts");
assert.equal(availableGeometryLabel([{label:"C"}],"С"),"A",
 "C and Cyrillic С must not appear twice in a single diagram");
assert.equal(isGeometryLabelInUse([{label:"С"}],"C"),true);
assert.deepEqual(
 repairGeometryPointLabels([{label:"C"},{label:"С"},{label:"А"},{label:"A"}]).map(p=>p.label),
 ["C","B","А","D"],"legacy mixed-script duplicates are repaired once");
assert.equal(nextGeometryPointLabel(Array.from({length:26},(_,i)=>({label:String.fromCharCode(65+i)}))),"AA");
assert.equal(availableGeometryLabel([{label:"A"},{label:"B"}],"A"),"C");
assert.equal(availableGeometryLabel([{label:"A"}],"O"),"O");
assert.equal(isGeometryLabelInUse([{label:"A"},{label:"B"}],"a",0),false);
assert.equal(isGeometryLabelInUse([{label:"A"},{label:"B"}],"A",1),true);
const draft=()=>({
 figureId:"free",purpose:"geometry",points:[],segments:[],polygons:[],
 circles:[],angles:[],midpoints:[],showLabels:true
});
let free=draft();
for(const [x,y] of [[0,0],[4,0],[4,4]])free=appendFreeSketchPoint(free,x,y);
assert.deepEqual(free.points.map(p=>p.label),["A","B","C"]);
assert.deepEqual(free.segments.map(s=>[s.a,s.b]),[[0,1],[1,2]]);
assert.equal(freeSketchClosingIndex(free),0,"first vertex closes initial path");
const closed=closeFreeSketch(free);
assert.notEqual(closed,free);
assert.equal(closed.polygons.length,1);
assert.deepEqual(closed.polygons[0].points,[0,1,2]);
assert.equal(closed.segments.length,0,"polygon replaces temporary edges");
assert.equal(freeSketchClosingIndex(closed),null);
free=closed;
for(const [x,y] of [[7,1],[9,1],[8,3]])free=appendFreeSketchPoint(free,x,y);
assert.deepEqual(free.points.map(p=>p.label),["A","B","C","D","E","F"]);
assert.deepEqual(free.segments.map(s=>[s.a,s.b]),[[3,4],[4,5]],
 "new figure must not connect to previous polygon");
assert.equal(freeSketchClosingIndex(free),3,"click new polygon's first vertex rather than first point of whole document");
const closedTwo=closeFreeSketch(free);
assert.deepEqual(closedTwo.polygons.map(p=>p.points),[[0,1,2],[3,4,5]]);
assert.equal(closeFreeSketch(closedTwo),closedTwo,"do not create duplicates when already closed");
let separate=draft();
for(const [x,y] of [[0,0],[2,0],[3,1]])separate=appendFreeSketchPoint(separate,x,y);
const split={...separate,freePathStart:separate.points.length};
const independentFirst=appendFreeSketchPoint(split,6,2);
assert.deepEqual(independentFirst.segments.map(s=>[s.a,s.b]),[[0,1],[1,2]],
 "starting a new line must never join it to the previous figure");
const independentSecond=appendFreeSketchPoint(independentFirst,7,3);
assert.deepEqual(independentSecond.segments.map(s=>[s.a,s.b]),[[0,1],[1,2],[3,4]]);
assert.equal(freeSketchClosingIndex(independentSecond),null,
 "only new contour vertices count toward closing");
const independentThird=appendFreeSketchPoint(independentSecond,6,4);
assert.equal(freeSketchClosingIndex(independentThird),3);
const separatedClosed=closeFreeSketch(independentThird);
assert.deepEqual(separatedClosed.polygons[0].points,[3,4,5],
 "closing the new contour never merges an older polyline");
assert.deepEqual(separatedClosed.segments.map(s=>[s.a,s.b]),[[0,1],[1,2]],
 "separate open lines remain untouched after polygon closure");
const splitBoard={
 kind:"graph",graphFigureId:"free",graphPoints:separate.points,graphSegments:separate.segments,
 graphPolygons:[],graphCircles:[],graphFreePathStart:separate.points.length
};
const boardFirst=appendFreeSketchBoard(splitBoard,8,1);
assert.equal(boardFirst.graphSegments.length,2,
 "new independent line on saved board must not join older points");
assert.equal(removeGraphBoardPoint(boardFirst,0).graphFreePathStart,2,
 "deleting an earlier vertex shifts the saved free-path start");

let edited=draft();
for(const [x,y] of [[0,0],[4,0],[4,4],[0,4]])edited=appendFreeSketchPoint(edited,x,y);
const removedMiddle=removeGraphPoint(edited,1);
assert.deepEqual(removedMiddle.points.map(p=>p.label),["A","C","D"]);
assert.deepEqual(removedMiddle.segments.map(s=>[s.a,s.b]),[[1,2],[0,1]],
 "deleting one vertex reconnects the remaining unfinished polyline");
assert.equal(freeSketchClosingIndex(removedMiddle),0);
assert.equal(closeFreeSketch(removedMiddle).polygons.length,1);
const addedAfterDelete=appendFreeSketchPoint(removedMiddle,-1,3);
assert.deepEqual(addedAfterDelete.points.map(p=>p.label),["A","C","D","B"],
 "new vertices get a unique letter even when earlier indices have changed");
assert.equal(new Set(addedAfterDelete.points.map(p=>p.label)).size,4);
let bowTie=draft();
for(const [x,y] of [[0,0],[4,4],[0,4],[4,0]])bowTie=appendFreeSketchPoint(bowTie,x,y);
assert.equal(closeFreeSketch(bowTie),bowTie,
 "self-crossing free outline must not be saved as a polygon");
const boardItem={
 kind:"graph",graphFigureId:"free",graphPoints:edited.points,graphSegments:edited.segments,
 graphPolygons:[],graphCircles:[],graphAngles:[],graphMidpoints:[]
};
const boardRemove=removeGraphBoardPoint(boardItem,1);
assert.equal(freeSketchClosingIndex({
 figureId:boardRemove.graphFigureId,points:boardRemove.graphPoints,
 segments:boardRemove.graphSegments,polygons:boardRemove.graphPolygons,circles:boardRemove.graphCircles
}),0,"board should allow closure even after an intermediate point is removed");
const boardClosed=closeFreeSketchBoard(boardRemove);
assert.deepEqual(boardClosed.graphPolygons[0].points,[0,1,2]);
assert.equal(boardClosed.graphSegments.length,0);
assert.deepEqual(boardRemove.graphPolygons,[],"closing on board never mutates previous state");
const boardAfterNewVertex=appendFreeSketchBoard(boardClosed,8,8);
assert.deepEqual(boardAfterNewVertex.graphPolygons.map(p=>p.points),[[0,1,2]]);
assert.equal(boardAfterNewVertex.graphSegments.length,0,
 "a new path on the saved board must not attach to an already closed polygon");
assert.equal(boardAfterNewVertex.graphPoints.at(-1).label,"B",
 "a new board vertex reuses only a genuinely available name");
const twoBoardPoints=appendFreeSketchBoard(boardAfterNewVertex,9,9);
assert.deepEqual(twoBoardPoints.graphSegments.map(s=>[s.a,s.b]),[[3,4]],
 "the second new vertex connects only to the new open contour");
const protectedSchoolPoint={...boardClosed,
 graphPoints:[{x:1,y:1,label:"A",schoolGroupId:"build-1"}],
 graphSegments:[],graphPolygons:[]};
const independent=appendFreeSketchBoard(protectedSchoolPoint,3,3);
assert.equal(independent.graphSegments.length,0,
 "new sketch must not extend another construction's protected point");
assert.deepEqual(independent.graphPoints.map(p=>p.label),["A","B"]);

const {linkExistingPoints}=linking;
const {removeConstruction}=load(transpile("src/lektrusConstructionCleanup.ts"));
const {geometryDistance,geometryAngle,geometryPolygonMetrics,adjustGeometryPoints,formatGeometryMetric}=precise;
assert.equal(geometryDistance({x:0,y:0},{x:3,y:4}),5);
assert.equal(geometryAngle({x:0,y:1},{x:0,y:0},{x:1,y:0}),90);
assert.equal(geometryAngle({x:-1,y:0},{x:0,y:0},{x:1,y:0}),180);
assert.equal(geometryAngle({x:0,y:0},{x:0,y:0},{x:1,y:0}),null);
assert.deepEqual(geometryPolygonMetrics([{x:0,y:0},{x:4,y:0},{x:4,y:3},{x:0,y:3}]),{perimeter:14,area:12});
assert.equal(geometryPolygonMetrics([{x:0,y:0},{x:4,y:4},{x:0,y:4},{x:4,y:0}]),null,
 "bow-tie polygon must not display a misleading area");
assert.equal(geometryPolygonMetrics([{x:0,y:0},{x:1,y:1},{x:2,y:2}]),null,
 "collinear triple has no valid interior area");
assert.equal(formatGeometryMetric(4.49999999),"4,5");
const geometry={
 points:[{x:0,y:0,label:"A"},{x:4,y:0,label:"B"},{x:4,y:3,label:"C"},{x:0,y:3,label:"D"}],
 segments:[],polygons:[],angles:[],circles:[],midpoints:[]
};
const selectionModel=load(transpile("src/lektrusBoardGeometry.ts"));
const {resolveBoardGeometrySelection}=selectionModel;
const originalPoints=geometry.points,afterPeerDelete=originalPoints.slice(1);
// B was picked at position 1. Deleting A must not turn it into C when
// the next click selects D. The saved construction remains index-based.
const rebased=resolveBoardGeometrySelection(originalPoints,afterPeerDelete,[1]);
assert.deepEqual(rebased,[0],"selection follows the surviving original vertex after a peer deletes an earlier one");
const afterPeerLink=linkExistingPoints({...geometry,points:afterPeerDelete},"segment",[...rebased,2]);
assert.equal(afterPeerLink.error,undefined);
assert.deepEqual(afterPeerLink.draft.segments.map(v=>[afterPeerLink.draft.points[v.a].label,afterPeerLink.draft.points[v.b].label]),[["B","D"]]);
assert.equal(resolveBoardGeometrySelection(originalPoints,afterPeerDelete,[0]),null,"a deleted chosen point cancels rather than selecting its successor");
assert.deepEqual(resolveBoardGeometrySelection(originalPoints,[...originalPoints,{x:2,y:8,label:"E"}],[1,3]),[1,3],"independent appended vertices keep selections");
assert.deepEqual(resolveBoardGeometrySelection(originalPoints,[...originalPoints].reverse(),[1,3]),[2,0],"reordering preserves original order of selection");
assert.equal(resolveBoardGeometrySelection(originalPoints,originalPoints.map((p,i)=>i===1?{...p,x:p.x+1}:p),[1]),null,"older id-less modified vertex requires a new pick");
assert.equal(resolveBoardGeometrySelection(originalPoints,[...afterPeerDelete,{...originalPoints[1]}],[1]),null,"ambiguous old point cannot silently retarget");
const stable=originalPoints.map((p,i)=>({...p,id:"point-"+i}));
assert.deepEqual(resolveBoardGeometrySelection(stable,[...stable.slice(1)].map((p,i)=>i===0?{...p,x:2,label:"Q"}:p),[1,3]),[0,2],"stable identity survives a peer move and rename");
assert.deepEqual(resolveBoardGeometrySelection(originalPoints,originalPoints.map(p=>({label:p.label,y:p.y,x:p.x})),[1]),[1],"JSONB key ordering is not a geometry change");
assert.equal(resolveBoardGeometrySelection(originalPoints,afterPeerDelete,[50]),null,"malformed selection fails closed");
const horizontal=adjustGeometryPoints(geometry,[0,2],"horizontal");
assert.equal(horizontal.draft.points[2].y,0);
assert.deepEqual(horizontal.draft.points[0],geometry.points[0],"fixed reference point does not move");
assert.deepEqual(geometry.points[2],{x:4,y:3,label:"C"},"precision never mutates its source");
const vertical=adjustGeometryPoints(geometry,[0,2],"vertical");
assert.equal(vertical.draft.points[2].x,0);
const lengthAdjusted=adjustGeometryPoints(geometry,[0,2],"distance",5);
assert.equal(geometryDistance(lengthAdjusted.draft.points[0],lengthAdjusted.draft.points[2]),5);
const right=adjustGeometryPoints(geometry,[0,1,2],"angle",90);
assert.equal(Math.round(geometryAngle(right.draft.points[0],right.draft.points[1],right.draft.points[2])),90);
assert.equal(geometryDistance(right.draft.points[1],right.draft.points[2]),3,
 "changing an angle preserves its other ray length");
assert.equal(adjustGeometryPoints(geometry,[0,1],"distance",-4).draft,geometry);
assert.equal(adjustGeometryPoints(geometry,[0,1],"distance",1e5).draft,geometry);
assert.equal(adjustGeometryPoints(geometry,[0,1],"distance",NaN).draft,geometry);
assert.equal(adjustGeometryPoints(geometry,[0,1,2],"angle",181).draft,geometry);
const bounded={...geometry,xMin:-5,xMax:5,yMin:-5,yMax:5};
assert.equal(adjustGeometryPoints(bounded,[0,1],"distance",10).draft,bounded,
 "precision cannot silently move a vertex outside the diagram");
assert.equal(adjustGeometryPoints(geometry,[0,1],"angle",90).draft,geometry,
 "angle requires three selected points");
const straight=linkExistingPoints(geometry,"segment",[0,1]);
assert.equal(straight.draft.points,geometry.points,"reuse shared vertices by reference");
assert.deepEqual(straight.draft.segments.map(s=>[s.a,s.b,s.kind]),[[0,1,"segment"]]);
assert.equal(linkExistingPoints(straight.draft,"segment",[1,0]).draft,straight.draft,
 "duplicate reversed segment must not mutate the draft");
assert.equal(linkExistingPoints(straight.draft,"ray",[1,0]).draft.segments.length,2,
 "a directed ray may reuse an existing segment in reverse");
const rectangle=linkExistingPoints(geometry,"polygon",[0,1,2,3]);
assert.deepEqual(rectangle.draft.polygons[0].points,[0,1,2,3]);
assert.equal(rectangle.draft.points.length,4,"polygon reuses existing points");
assert.equal(linkExistingPoints(rectangle.draft,"polygon",[2,1,0,3]).draft,rectangle.draft,
 "rotated or reversed duplicate polygon rejected");
assert.equal(linkExistingPoints(geometry,"polygon",[0,2,1,3]).draft,geometry,
 "self-intersecting polygon cannot corrupt the diagram");
assert.equal(linkExistingPoints(geometry,"polygon",[0,1,1]).draft,geometry,
 "repeated vertices are not accepted");
assert.equal(linkExistingPoints(geometry,"polygon",[0,1,10]).draft,geometry,
 "out-of-range indices are rejected");
const circle=linkExistingPoints(geometry,"circle",[0,1]);
assert.equal(circle.draft.circles[0].center,0);
assert.equal(circle.draft.circles[0].edge,1);
assert.equal(circle.draft.points.length,4);
const angle=linkExistingPoints(geometry,"angle",[0,1,2]);
assert.deepEqual(angle.draft.angles.map(a=>[a.a,a.vertex,a.b]),[[0,1,2]],
 "the second selected point must be the angle vertex");
const midpoint=linkExistingPoints(geometry,"midpoint",[0,2]);
assert.deepEqual(midpoint.draft.midpoints.map(m=>[m.a,m.b,m.label]),[[0,2,"M"]]);
assert.equal(linkExistingPoints(midpoint.draft,"midpoint",[2,0]).draft,midpoint.draft);
assert.equal(linkExistingPoints(geometry,"segment",[0,0]).draft,geometry,
 "zero-length construction does not change the drawing");
const linkWithExistingLine=linkExistingPoints(straight.draft,"polygon",[0,1,2,3]);
const afterLinkDelete=removeConstruction(linkWithExistingLine.draft,"polygon",0);
assert.equal(afterLinkDelete.polygons.length,0);
assert.equal(afterLinkDelete.points.length,4,
 "removing a reused-vertex polygon preserves all original points");
assert.deepEqual(afterLinkDelete.segments,straight.draft.segments,
 "removing a reused-vertex polygon preserves earlier supporting segments");
assert.equal(removeConstruction(straight.draft,"segment",0).points.length,4,
 "removing a linked segment preserves free-standing original points");
assert.equal(removeConstruction(circle.draft,"circle",0).points.length,4,
 "removing a linked circle preserves its original center and radius point");
assert.equal(removeConstruction(angle.draft,"angle",0).points.length,4,
 "removing a linked angle preserves its original vertices");
const straightAngle={
 ...geometry,points:[{x:-1,y:0,label:"A"},{x:0,y:0,label:"B"},{x:1,y:0,label:"C"}]
};
assert.equal(linkExistingPoints(straightAngle,"angle",[0,1,2]).draft.angles.length,1,
 "a straight 180 degree angle is valid");
assert.equal(linkExistingPoints(straightAngle,"angle",[0,1,0]).draft,straightAngle,
 "the same point cannot be chosen twice");
const app=read("src/BoardApp.tsx"),editor=read("src/LektrusGraphEditor.tsx");
const css=read("src/lektrusMathTouchPolish.css"),main=read("src/appEntry.tsx");
assert.match(app,/onCloseFreePolygon=\{\(\)=>changeLiveGraphDraft\(/,"preview closes polygon at first point");
assert.match(app,/onCloseFreePolygon=\{graphPointEditId===item\.id&&selectedIds\.has\(item\.id\)/,"saved board can close free geometry");
assert.match(app,/Math\.hypot\(ev\.clientX-startX,ev\.clientY-startY\)>\(ev\.pointerType==="touch"\?14:7\)/,
 "tap does not instantly drag the vertex");
assert.match(app,/freeContacts\.current\.size>1/,
 "touch-down involving multiple fingers cannot create a random point");
assert.match(app,/onPointerCancel=\{event=>\{/,"cancelled touch never creates a point");
assert.doesNotMatch(app,/candidate\.graphFigureId==="free"\?String\.fromCharCode/,
 "saved board names must never depend on point index");
assert.match(editor,/↶ Назад/,"undo button reverts the last complete construction action");
assert.match(editor,/lektrus-free-build-status/);
assert.match(css,/\.lektrus-free-close-target/);
assert.match(css,/@media\(pointer:coarse\)/);
assert.match(main,/import "\.\/lektrusMathTouchPolish\.css"/);
assert.match(app,/repairGeometryPointLabels\(Array\.isArray\(item\.graphPoints\)/);
assert.match(app,/event\.pointerType==="touch"\?14:9/,
 "touch placement tolerates the small motion caused by a finger tap");
assert.match(app,/onPointerDownCapture=/,
 "SVG must track all fingers even when touching existing vertices");
assert.match(app,/freePointGesture/,
 "second finger cancels an existing point gesture");
assert.match(app,/appendFreeSketchBoard\(candidate,x,y\)/,
 "saved board uses the same geometry path builder");
assert.match(editor,/adjustGeometryPoints\(draft,linkPoints,kind,value\)/,
 "geometry editor delegates exact alignments to the validated model");
assert.match(editor,/geometryPolygonMetrics\(linkPoints\.map/,
 "measurements update from referenced vertex positions");
assert.match(editor,/linkKind==="measure"/,
 "measurement mode keeps the selection rather than adding a construction");
assert.match(editor,/lektrus-precision-target/,
 "mobile editor exposes an exact measurement field");
assert.match(editor,/polygon\.showMetrics===true/,
 "polygon has an optional computed area and perimeter overlay");
assert.match(editor,/segment\.measure===true/,
 "segment length readout is user-switchable");
assert.match(editor,/angle\.autoMeasure===true/,
 "angle readout is user-switchable");
assert.match(app,/geometryPolygonMetrics\(pts\)/,
 "saved board and preview compute polygon area from actual positions");
assert.match(app,/formatGeometryMetric\(geometryDistance\(a,b\)\)/,
 "segment length labels follow changing endpoints");
assert.match(app,/formatGeometryMetric\(geometryAngle\(a,v,b\)\?\?NaN\)/,
 "angle labels follow actual geometry rather than stale values");
assert.match(css,/lektrus-live-geometry-metrics/,
 "computed measurement labels are styled for white backgrounds");
assert.match(editor,/lockGeometryConstraint\(draft,linkPoints,kind,value\)/,
 "persistent links use validated directed dependency model");
assert.match(editor,/>Точки<\/button>/,
 "points are accessible through the compact inspector tab");
assert.match(editor,/<span>2D<\/span>/,
 "the 2D catalog is always accessible in the compact header");
assert.match(editor,/<span>3D<\/span>/,
 "the 3D catalog is always accessible in the compact header");
assert.match(editor,/LektrusGeometryPresetGlyph id=\{p.id\}/,
 "each figure preset has a recognisable preview drawing");
assert.match(editor,/showFigureCatalog\("Объёмные фигуры"\)/,
 "3D library navigation opens the catalog directly");
assert.doesNotMatch(editor,/lektrus-geometry-rail-library/,
 "2D/3D switch is not duplicated in the tool rail");
assert.match(app,/singleSelected\.graphPurpose!=="geometry"\|\|isSchoolDiagramId\(singleSelected\.graphFigureId\)/,
 "the restored Configure button opens editors for school diagrams as well as non-geometry graphs");
assert.doesNotMatch(editor,/className=\{tab==="connect"\?"active"/,
 "connecting points is part of the existing points section, not a fifth tab");
assert.match(editor,/className="lektrus-link-kind-picker"/,
 "a compact selector replaces eight competing buttons");
assert.match(editor,/Закрепить расположение/,
 "advanced constraints appear only in an optional disclosure");
assert.match(app,/magneticGeometrySnap\(item\.graphPoints/,
 "geometry drag snaps gently to neighboring coordinate axes");
assert.match(app,/moveGeometryVertex\(current,i,xx,yy\)/,
 "drags preserve live vertex dependencies");
assert.match(app,/graphConstraints:d\.constraints/,
 "persistent links survive save");
assert.match(app,/graphMagneticSnap:d\.magneticSnap/,
 "snap preference survives save");
const boardModel=read("src/boardModel.ts");
assert.match(boardModel,/"graphConstraints","graphMagneticSnap"/,
 "new geometry settings are included in board import/export allowlist");
assert.match(math.removeGraphBoardPoint.toString(),/graphConstraints/,
 "deleting a vertex in a saved board removes dangling constraints");
const fourTabs=(editor.match(/tab==="presets"\?"active"|tab==="givens"\?"active"|tab==="geometry"\?"active"|tab==="points"\|\|tab==="connect"\?"active"/g)||[]);
assert.equal(fourTabs.length,4,"only four top-level editor tabs");
assert.match(editor,/linkExistingPoints\(source,linkKind,selected\)/,
 "editor invokes pure existing-vertex geometry builder");
assert.match(editor,/onPickPoint:pickLinkPoint,onCreateAndPickPoint:createAndSelectPoint,pickedPoints:linkPoints/,
 "preview forwards touch vertex selection and highlights picks");
assert.match(app,/if\(tap\.index!==null\)\{/,
 "one SVG capture processes each selected vertex once");
assert.match(app,/onPickPoint\(tap\.index\)/,
 "single tap forwards the selected point");
assert.match(app,/onRemovePoint\(tap\.index\)/,
 "touch double tap removes the point without reopening the editor");
assert.match(css,/lektrus-link-vertex-list/,
 "the same vertex selection is possible through accessible large buttons");

assert.match(editor,/Построение фигур/,
 "full screen figure editor uses a consistent title");
assert.match(app,/className="lektrus-graph-canvas-editor"/,
 "selected geometry opens its editor inside the graphic at the former title position");
const boardGeometryCss=read("src/lektrusBoardGeometryPanel.css");
assert.match(boardGeometryCss,/\.graph-view\.graph-purpose-geometry \.lektrus-graph-canvas-editor/,
 "the editor button is styled in the top-left corner of the graph");
assert.match(boardGeometryCss,/position:absolute;left:10px;top:9px/,
 "the editor button occupies the old top-left title position");
assert.match(app,/onPointerDown=\{event=>event\.stopPropagation\(\)\}/,
 "the new overlay does not begin an accidental board drag");

assert.match(app,/className="lektrus-graph-canvas-construction"/,
 "the icon-only construction control lives beside the in-canvas editor");
assert.match(app,/name="construction" size=\{21\}/,
 "on-board construction has its own geometry icon");
assert.doesNotMatch(app,/className="lektrus-graph-inline-draw"/,
 "on-board geometry is no longer in the bottom selection toolbar");
assert.doesNotMatch(app,/<span>Построение<\/span>/,
 "the construction control is icon-only, with its accessible label in aria-label");
assert.match(editor,/LektrusGeometryToolIcon name="close"/,
 "workspace has a consistent vector close icon");
assert.match(editor,/lektrus-start-free-drawing/,
 "an obvious build-by-points entry exists on the first geometry screen");
assert.match(editor,/onCreateAndPickPoint:createAndSelectPoint/,
 "new vertices are created and selected by a single touch without tab switching");
assert.match(app,/lektrus-connect-drawing-surface/,
 "an actual SVG hit area must receive taps on blank construction canvas");
assert.match(app,/let nearest:number\|null=null,best=radius\*radius/,
 "nearest real vertex wins when large mobile touch areas overlap");
assert.match(app,/selectionContacts\.current\.size>1/,
 "two-finger navigation cancels point selection");
assert.match(app,/:boardGeometryMode\?\.id===item\.id&&selectedIds\.has\(item\.id\)/,
 "vertex dragging is opt-in so ordinary object dragging remains available");
assert.match(app,/if\(onPointMoveEnd\)setLiveVertex/,
 "local drag preview does not write remote history at every pointer step");
assert.match(app,/onPointMoveEnd\(i,lastPosition\.x,lastPosition\.y\)/,
 "vertex position commits once on pointer release");
assert.match(app,/onClose=\{closeGraphEditor\}/,
 "closing or cancelling editor does not persist unfinished construction");
assert.match(editor,/const undoDraft=\(\)=>/,
 "undo restores the entire graph draft, independent of the selected construction");
assert.match(editor,/const redoDraft=\(\)=>/,
 "redo restores global geometry revisions");
assert.match(editor,/history\.past\.push\(previous\)/,
 "changes in any geometry tab are saved in a shared undo history");
assert.match(editor,/onPointMoveEnd:\(i:number,x:number,y:number\)=>/,
 "one completed vertex drag is stored as one undo step");
assert.match(editor,/onPointMove:undefined,onPointMoveEnd:/,
 "dragging does not create one history item per pointer movement");
assert.match(editor,/const sameGesture=!!group&&history\.lastGroup===group/,
 "only explicitly grouped gestures may share an undo step");
assert.doesNotMatch(editor,/const kind: "zoom"\|"drag"\|null=/,
 "independent point moves are never coalesced merely because they happened close together");
assert.match(editor,/singleAction\(\(\)=>\{/,
 "creating and linking a vertex in one tap is one undo step");
assert.match(editor,/history\.future\.push\(history\.current\)/,
 "undo pushes exactly one current snapshot into redo");
assert.match(editor,/onAddPoint:draft\.figureId==="free"\?\(x:number,y:number\)=>onChange\(appendFreeSketchPoint\(draft,x,y\)\)/,
 "free drawing edits are also undoable");
assert.doesNotMatch(editor,/const undoLinkPoint=\(\)=>/,
 "history is no longer limited to a single point selection");
assert.match(editor,/const resetLinkSelection=\(\)=>/,
 "cancel clears unfinished vertices, not just their selection");
assert.match(css,/lektrus-connect-drawing-surface/,
 "geometry tap surface is accessible on touch devices");
const parsedApp=ts.createSourceFile("src/BoardApp.tsx",app,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
const parsedEditor=ts.createSourceFile("src/LektrusGraphEditor.tsx",editor,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
assert.equal(parsedApp.parseDiagnostics.length,0,
 "board JSX with nested graph action buttons must parse successfully");
assert.equal(parsedEditor.parseDiagnostics.length,0,
 "geometry editor JSX must parse successfully");
assert.match(app,/onDoubleClick=\{e=>\{if\(purpose==="geometry"\)/,
 "double-clicking the graph surface cannot open settings or add stray geometry");
assert.match(app,/onOpenEditor=\{canOpenGraphContentEditor\(item\)&&item\.graphPurpose==="geometry"&&selectedIds\.has\(item\.id\)&&canEdit&&!item\.locked&&!selectionLocked&&!structurallyLockedForStudent\(item\)&&tool==="select"&&!presentation/,
 "the canvas editor button exists only for a selected editable geometry item");
assert.match(app,/onClick=\{event=>\{event\.preventDefault\(\);event\.stopPropagation\(\);onOpenEditor\(\)\}\}/,
 "the in-graphic editor button opens in one click without selecting or dragging the board");
assert.match(app,/purpose==="geometry" \? \(onOpenEditor&&/,
 "the old geometry caption is fully replaced by the canvas editor action");
assert.match(app,/\.selection-toolbar-screen,button,input,select,textarea/,
 "board selection capture leaves toolbar clicks intact");
assert.doesNotMatch(app,/className="lektrus-graph-board-actions"/,
 "redundant on-canvas settings toolbar was removed");
assert.match(app,/aria-label="Открыть редактор построения"/,
 "the in-graphic editor button has an accessible name");
assert.match(app,/onToggleConstruction=\{item\.graphPurpose==="geometry"&&selectedIds\.has\(item\.id\)/,
 "only selected editable planar geometry shows the construction icon");
assert.match(app,/changeBoardGeometryMode\(item,"move"\)/,
 "the on-canvas icon toggles the full on-board construction panel");
assert.match(app,/constructionActive=\{boardGeometryMode\?\.id===item\.id\}/,
 "the canvas icon reflects whether construction mode is active");
assert.match(app,/aria-pressed=\{constructionActive\}/,
 "the on-canvas construction toggle exposes active state to assistive technologies");
assert.match(boardGeometryCss,/\.lektrus-graph-canvas-construction\[aria-pressed="true"\]/,
 "active on-graph construction button is visibly distinguished");
assert.match(app,/onAddPoint=\{isCoordinatePointGraph\(item\).*?\?\(x,y\)=>/,
 "coordinate planes accept points without opening the editor");
assert.match(app,/:graphPointEditId===item\.id&&item\.graphPurpose!=="geometry"/,
 "other graphs still require explicit point edit mode");
assert.match(app,/onCloseFreePolygon=\{graphPointEditId===item\.id/,
 "a normal graph drag no longer closes a free polygon accidentally");
assert.match(app,/activeBoardGeometryMode\(item\)==="move"/,
 "vertex manipulation is separated from geometry construction modes");
assert.match(app,/if\(touchControl && !boardHandle\)return/,
 "board capture never treats the settings toolbar as an ink or eraser gesture");
assert.match(app,/if\(tool==="eraser"&&!\(/,
 "eraser click capture respects interactive diagram buttons");
assert.match(app,/className="graph-selection-controls"/,
 "settings and point mode are together in a single toolbar");
assert.match(app,/const editBlankTap=useRef/,
 "board has its own cancellable background point-tap gesture");
assert.match(app,/if\(onPointMoveEnd&&onAddPoint&&item\.graphFigureId!=="free"/,
 "one-tap vertex creation is enabled only in explicit edit mode");
assert.match(app,/if\(editBlankTap\.current\?\.id===event\.pointerId\)/,
 "point is added only on release of its original finger");
assert.match(app,/if\(editBlankTap\.current\)editBlankTap\.current\.cancelled=true/,
 "pinch cancels provisional vertex placement");
assert.match(app,/onDoubleClick=\{onRemovePoint&&\(purpose==="geometry"\|\|isCoordinatePointGraph\(item\)\)/,
 "double-click removes a vertex or coordinate point");
assert.match(app,/onRemovePoint=\{isCoordinatePointGraph\(item\)&&tool==="select"/,
 "coordinate point deletion is available directly on the board");
assert.match(css,/\.board-object\.object-graph \.lektrus-connect-drawing-surface/,
 "the board has a dedicated touch-safe blank drawing surface");
assert.match(app,/ignoreNativeDoubleClickUntil/,
 "mobile double-tap cannot delete two vertices accidentally");
assert.match(app,/boardGestureHandle=target\.closest/,
 "board handles control clicks before any selection mutation");
assert.match(app,/window\.addEventListener\("pointerup",up,true\)/,
 "vertex release is captured even when the board consumes bubble events");
assert.match(app,/window\.addEventListener\("pointerdown",secondaryPointer,true\)/,
 "a second finger cancels ongoing vertex drag");
assert.match(app,/graphFreePathStart:d\.freePathStart/,
 "independent line boundary is saved with the graph");
assert.match(app,/freePathStart:item\.graphFreePathStart\?\?0/,
 "saved independent paths are restored when editor opens");
assert.match(app,/graphFreePathStart:item\.graphPoints\?\.length\?\?0/,
 "new line action starts after existing points");
assert.match(editor,/Новая линия/,
 "the same new line action is available in editor");
assert.match(boardModel,/"graphFreePathStart"/,
 "free path start is included in board import and export allowlist");
const boardPanel=read("src/LektrusBoardGeometryPanel.tsx");
assert.match(boardPanel,/<strong>Построение<\/strong>/,
 "board construction panel and selection toolbar share their title");
assert.doesNotMatch(boardPanel,/onOpenEditor/,
 "the compact construction panel has no duplicate editor button");
assert.match(boardPanel,/lektrus-board-geometry-display/,
 "secondary display settings stay collapsed by default");
const boardActions=read("src/lektrusBoardGeometry.ts");
assert.match(app,/onPickPoint=\{item\.graphPurpose==="geometry"/,
 "clicking an existing point enters the active board construction");
assert.match(app,/onCreateAndPickPoint=\{item\.graphPurpose==="geometry"/,
 "tapping empty graph space creates and selects a vertex");
assert.match(app,/linkBoardGeometry\(original,mode,next\)/,
 "two or three taps complete line, circle and angle on the saved object");
assert.match(boardPanel,/onConstraint\("distance",length\?\?undefined\)/,
 "precise constraints are accessible without opening a dialog");
assert.match(boardPanel,/schoolActions\.map\(/,
 "school constructions are accessible directly on the board");
assert.match(boardActions,/removeBoardGeometryElement/,
 "construction element removal is available on the board");
const geometryWorkspaceCss=read("src/lektrusGeometryWorkspace.css");
assert.match(editor,/lektrus-geometry-workspace/,
 "geometry uses an independently styled fullscreen studio");
assert.match(editor,/lektrus-geometry-tool-rail/,
 "geometry tools are always accessible to the left of the canvas");
assert.match(editor,/canvasTool==="point"/,
 "single touch point creation is distinct from vertex movement");
assert.match(geometryWorkspaceCss,/grid-template-columns:58px minmax\(0,1fr\) minmax\(290px,312px\)/,
 "one compact rail and inspector leave the large central canvas accessible");
assert.match(geometryWorkspaceCss,/grid-template-columns:repeat\(2,max-content\)!important/,
 "2D and 3D header buttons are forced into the same row even in mobile layouts");
assert.match(editor,/lektrus-geometry-zoom-controls/,
 "zoom controls remain accessible beside the full drawing");
assert.match(editor,/onWheel=\{event=>/,
 "the editor supports scrolling to change its coordinate viewport");
assert.match(editor,/onPointerMoveCapture=\{event=>\{/,
 "the editor listens for touch pinch gestures to change its coordinate scale");
assert.match(editor,/pinchPointers\.current\.size===2/,
 "a single finger cannot change zoom or interfere with point placement");
assert.match(editor,/const source=historyRef\.current\.current/,
 "consecutive zoom steps use the latest viewport rather than a stale render");
assert.match(editor,/const fitViewport=\(\)=>/,
 "the full diagram can be fitted to all current coordinates");
assert.match(editor,/lektrus-geometry-viewport-settings/,
 "manual axis limits and extended coordinate presets are available");
assert.match(editor,/onClick=\{undoDraft\}/,
 "the same global undo command is shared by the editor action buttons");
assert.match(app,/setPendingMathItem\(item\);\s*setSelected\(\[\]\);setTool\("select"\);\s*openGraphEditor\(item\)/,
 "new geometry remains pending until the large editor is saved");
assert.match(app,/boardGeometryMode\?\.id===singleSelected\.id&&/,
 "quick geometry panel does not appear when merely selecting a drawing");
console.log("Geometry construction regression checks: fullscreen workspace, creation, edit gestures and cancellation.");
