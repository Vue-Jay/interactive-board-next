import {subjectEditorStyle} from "./lektrusSubjectAccent";
import {cloneElement,isValidElement,useEffect,useRef,useState,type ReactElement,type ReactNode} from "react";
import "./lektrusGeometryWorkspace.css";
import LektrusGeometryToolIcon from "./LektrusGeometryToolIcon";
import type {Item} from "./boardModel";
import LektrusColorPicker from "./LektrusColorPicker";
import {removeConstruction,removeSchoolConstructionGroup,type ConstructionKind} from "./lektrusConstructionCleanup";
import {isStructuralSolidSegment} from "./lektrusSolid3d";
import {buildSchoolConstruction,type SchoolConstruction} from "./lektrusSchoolConstructions";
import {mathPresets,makeMathPresetItem,formatPiRadians,type MathPresetId} from "./lektrusMathPresets";
import {nextGeometryPointLabel,availableGeometryLabel,isGeometryLabelInUse} from "./lektrusGeometryPointNames";
import {existingPointTools,linkExistingPoints,type ExistingPointTool} from "./lektrusGeometryExistingPoints";
import {adjustGeometryPoints,geometryDistance,geometryAngle,geometryPolygonMetrics,formatGeometryMetric,type PrecisionMode} from "./lektrusGeometryPrecision";
import {lockGeometryConstraint,forgetGeometryConstraint,moveGeometryVertex,removeVertexConstraints} from "./lektrusGeometryConstraints";
import {compileGraphExpression} from "./lektrusGraphExpression";
import {planeSizeForRange,scalePlaneRange,zoomPlaneAxisLabelScale,validPlaneLabelStep,type PlaneRange} from "./coordinatePlane";

/** Small vector thumbnails make the school shape library usable at a glance. */
function LektrusGeometryPresetGlyph({id}:{id:MathPresetId}){



  const points:Record<string,string>={
    triangle:"20,52 79,52 50,11","triangle-right":"19,52 78,52 19,12",
    "triangle-isosceles":"19,52 81,52 50,10","triangle-equilateral":"19,54 81,54 50,11",
    quadrilateral:"22,17 77,16 82,52 19,54",square:"28,10 71,10 71,55 28,55",
    rectangle:"17,16 83,16 83,49 17,49",
    parallelogram:"31,14 83,14 69,52 17,52",
    rhombus:"50,8 82,33 50,59 18,33",
    kite:"50,8 73,37 50,58 27,37",
    trapezoid:"36,15 65,15 81,52 17,52",
    "trapezoid-isosceles":"35,15 65,15 82,52 18,52",
    "trapezoid-right":"23,15 68,15 83,52 23,52"
  };
  const regular:Record<string,number>={pentagon:5,hexagon:6,octagon:8};
  const n=regular[id];
  const poly=n?Array.from({length:n},(_,i)=>{const t=Math.PI*2*i/n-Math.PI/2;return `${(50+30*Math.cos(t)).toFixed(1)},${(33+26*Math.sin(t)).toFixed(1)}`}).join(" "):points[id];
  const cube=<><polygon points="21,21 56,21 56,53 21,53"/><polygon points="41,10 78,10 78,42 56,53 56,21"/><path d="M21 21 41 10M21 53 41 42 78 42M41 10V42"/></>;
  return <svg className="lektrus-geometry-preset-glyph" viewBox="0 0 100 66"
    fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {poly&&<polygon points={poly}/>}
    {id==="circle"&&<><circle cx="50" cy="33" r="25"/><circle cx="50" cy="33" r="2.5" fill="currentColor"/></>}
    {id==="angle"&&<><path d="M16 53H79M16 53 66 13"/><path d="M38 53 A22 22 0 0 0 32 35" strokeDasharray="3 3"/></>}
    {id==="segment"&&<><path d="M17 50 81 15"/><circle cx="17" cy="50" r="3" fill="currentColor"/><circle cx="81" cy="15" r="3" fill="currentColor"/></>}
    {id==="ray"&&<><path d="M17 52 78 14M65 14H78V27"/><circle cx="17" cy="52" r="3" fill="currentColor"/></>}
    {id==="line"&&<><path d="M12 52 86 11M12 52 21 51M12 52 16 43M86 11 77 12M86 11 82 20"/></>}
    {id==="parallel"&&<><path d="M16 27H85M16 47H85M77 22 85 27 77 32M77 42 85 47 77 52"/></>}
    {id==="perpendicular"&&<><path d="M16 42H84M50 9V58M50 33H59V42"/></>}
    {(id==="cube"||id==="rectangular-prism")&&cube}
    {id==="prism"&&<><polygon points="20,44 54,44 35,20"/><polygon points="45,54 83,54 64,30"/><path d="M20 44 45 54M54 44 83 54M35 20 64 30" strokeDasharray="5 4"/></>}
    {id==="pyramid"&&<><polygon points="15,46 60,58 86,43 43,32"/><path d="M53 5 15 46M53 5 60 58M53 5 86 43M53 5 43 32" strokeDasharray="5 2"/></>}
    {id==="triangular-pyramid"&&<><polygon points="16,50 83,50 51,30"/><path d="M51 6 16 50M51 6 83 50M51 6 51 30" strokeDasharray="5 2"/></>}
    {id==="cylinder"&&<><ellipse cx="50" cy="17" rx="27" ry="10"/><path d="M23 17V49M77 17V49M23 49A27 10 0 0 0 77 49"/><path d="M23 49A27 10 0 0 1 77 49" strokeDasharray="4 3"/></>}
    {id==="cone"&&<><path d="M50 4 21 51M50 4 79 51"/><path d="M21 51A29 10 0 0 0 79 51"/><path d="M21 51A29 10 0 0 1 79 51" strokeDasharray="4 3"/></>}
    {id==="sphere"&&<><circle cx="50" cy="33" r="28"/><ellipse cx="50" cy="33" rx="28" ry="10" strokeDasharray="4 3"/><ellipse cx="50" cy="33" rx="10" ry="28" strokeDasharray="4 3"/></>}
  </svg>;
}

/** Presentation-only: leave the parsed equation untouched for graph calculations. */
const displayGraphFormula=(expression:string)=>"y = "+expression
  .replace(/\s*\*\s*/g," · ")
  .replace(/\^\s*([0-9]+)/g,(_,power:string)=>power.replace(/[0-9]/g,d=>"⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]))
  .replace(/\b(sin|cos|sqrt|abs)\b/g,word=>({sin:"sin",cos:"cos",sqrt:"√",abs:"abs"} as Record<string,string>)[word])
  .replace(/\s*([+\-])\s*/g," $1 ")
  .replace(/\s+/g," ").trim();

export type GraphDraft = {
  title: string; figureId:string;
  rotationX:number; rotationY:number;
  parallelMarks:NonNullable<Item["graphParallelMarks"]>;
  intervalStartClosed: boolean;
  intervalEndClosed: boolean;
  purpose: NonNullable<Item["graphPurpose"]>;
  axisMode: NonNullable<Item["graphAxisMode"]>;
  type: NonNullable<Item["graphType"]>;
  expression: string; connectPoints: boolean;
  a: number; b: number; c: number;
  xMin: number; xMax: number; yMin: number; yMax: number;
  boardWidth?:number; boardHeight?:number;
  axisLabelScale?:number;
  axisLabelStep?:number;
  grid: boolean; points: NonNullable<Item["graphPoints"]>;
  freePathStart?:number;
  constraints:NonNullable<Item["graphConstraints"]>;magneticSnap:boolean;
  showLabels: boolean; snap: boolean; axisLabels: boolean;
  gridStep: number; showCurve: boolean; projections: boolean;
  segments: NonNullable<Item["graphSegments"]>;
  angles: NonNullable<Item["graphAngles"]>;
  circles: NonNullable<Item["graphCircles"]>;
  polygons: NonNullable<Item["graphPolygons"]>;
  midpoints: NonNullable<Item["graphMidpoints"]>;
  triangleLines: NonNullable<Item["graphTriangleLines"]>;
  givenSides:string[]; givenAngles:string[]; triangleInputMode:"SSS"|"SAS"|"ASA";
  triangleVertex: 0|1|2;
  showArea: boolean;
};

export function removeGraphPoint(draft:GraphDraft,index:number):GraphDraft {
  const shift=(v:number)=>v>index?v-1:v;
  const bridge=draft.figureId==="free"&&index>0&&index<draft.points.length-1&&
    draft.segments.some(seg=>seg.kind==="segment"&&seg.a===index-1&&seg.b===index)&&
    draft.segments.some(seg=>seg.kind==="segment"&&seg.a===index&&seg.b===index+1);
  const nextSegments=draft.segments.filter(seg=>seg.a!==index&&seg.b!==index)
    .map(seg=>({...seg,a:shift(seg.a),b:shift(seg.b)}));
  if(bridge&&!nextSegments.some(seg=>seg.a===index-1&&seg.b===index)&&nextSegments.length<60)
    nextSegments.push({a:index-1,b:index,kind:"segment",label:"",measure:false});
  return {
    ...draft,
    points:draft.points.filter((_,i)=>i!==index),
    freePathStart:Math.max(0,(draft.freePathStart??0)-(index<(draft.freePathStart??0)?1:0)),
    constraints:removeVertexConstraints(draft.constraints,index),
    segments:nextSegments,
    circles:draft.circles.filter(c=>c.center!==index&&c.edge!==index).map(c=>({...c,center:shift(c.center),edge:shift(c.edge)})),
    angles:draft.angles.filter(a=>a.a!==index&&a.vertex!==index&&a.b!==index).map(a=>({...a,a:shift(a.a),vertex:shift(a.vertex),b:shift(a.b)})),
    midpoints:draft.midpoints.filter(m=>m.a!==index&&m.b!==index).map(m=>({...m,a:shift(m.a),b:shift(m.b)})),
    polygons:draft.polygons.map(p=>({...p,points:p.points.filter(i=>i!==index).map(shift)})).filter(p=>p.points.length>=3)
  };
}

/** Simple geometry: a line is drawn between every two consecutive user points.
 * Closing a shape replaces its linear outline with a true polygon.
 */
type FreeSketchSource=Pick<GraphDraft,"figureId"|"points"|"segments"|"polygons"|"circles"> & Pick<GraphDraft,"freePathStart">;
export function appendFreeSketchPoint<T extends FreeSketchSource>(draft:T,x:number,y:number):T {
  if(draft.figureId!=="free"||draft.points.length>=40||!Number.isFinite(x)||!Number.isFinite(y))return draft;
  const n=draft.points.length;
  const lastClosed=draft.polygons.some(poly=>poly.points.includes(n-1))||
    !!draft.points[n-1]?.schoolGroupId||
    draft.circles.some(circle=>circle.center===n-1||circle.edge===n-1);
  const label=nextGeometryPointLabel(draft.points);
  const segments=n>Math.min(n,Math.max(0,draft.freePathStart??0))&&!lastClosed&&draft.segments.length<60?
    [...draft.segments,{a:n-1,b:n,kind:"segment" as const,label:"",measure:false}]:draft.segments;
  return {...draft,points:[...draft.points,{x,y,label}],segments};
}
/** The board and the modal use precisely the same point/segment rules.
 * This also guards against re-linking old circles or completed constructions. */
export function appendFreeSketchBoard(item:Item,x:number,y:number):Item {
  const model={
    figureId:item.graphFigureId??"",
    points:item.graphPoints??[],segments:item.graphSegments??[],
    polygons:item.graphPolygons??[],circles:item.graphCircles??[],freePathStart:item.graphFreePathStart
  };
  const next=appendFreeSketchPoint(model,x,y);
  return next===model?item:{...item,graphPoints:next.points,graphSegments:next.segments};
}
/** First vertex of the currently unfinished path, or null if it cannot close.
 * The first point may be AFTER a previously completed polygon. */
export function freeSketchClosingIndex(draft:FreeSketchSource):number|null {
  if(draft.figureId!=="free"||draft.polygons.length>=20)return null;
  const n=draft.points.length;
  const protectedPoint=(index:number)=>!!draft.points[index]?.schoolGroupId||
    draft.polygons.some(poly=>poly.points.includes(index))||
    draft.circles.some(circle=>circle.center===index||circle.edge===index);
  let first=n;
  while(first>Math.min(n,Math.max(0,draft.freePathStart??0))){
    const index=first-1;
    if(protectedPoint(index))break;
    if(index<n-1&&!draft.segments.some(seg=>seg.kind==="segment"&&seg.a===index&&seg.b===index+1))break;
    first=index;
  }
  return n-first>=3?first:null;
}
const closeFreeSketchParts=(draft:FreeSketchSource)=>{
  const first=freeSketchClosingIndex(draft);
  if(first===null)return null;
  const n=draft.points.length;
  const polygonPoints=Array.from({length:n-first},(_,i)=>first+i);
  if(!geometryPolygonMetrics(polygonPoints.map(i=>draft.points[i])))return null;
  const sections=draft.segments.filter(seg=>!(seg.a>=first&&seg.b>=first&&
    Math.abs(seg.a-seg.b)===1&&seg.kind==="segment"));
  return {segments:sections,polygons:[...draft.polygons,{points:polygonPoints,label:"",measure:false}],freePathStart:n};
};
export function closeFreeSketch(draft:GraphDraft):GraphDraft {
  const result=closeFreeSketchParts(draft);
  return result?{...draft,...result}:draft;
}
export function closeFreeSketchBoard(item:Item):Item {
  const result=closeFreeSketchParts({
    figureId:item.graphFigureId??"",points:item.graphPoints??[],
    segments:item.graphSegments??[],polygons:item.graphPolygons??[],
    circles:item.graphCircles??[],freePathStart:item.graphFreePathStart
  });
  return result?{...item,graphSegments:result.segments,graphPolygons:result.polygons,graphFreePathStart:result.freePathStart}:item;
}

// Keep point-index references consistent when a point is removed directly on the board.
export function removeGraphBoardPoint(item:Item,index:number):Item {
  const shift=(v:number)=>v>index?v-1:v;
  const existing=item.graphSegments??[];
  const bridge=item.graphFigureId==="free"&&index>0&&index<(item.graphPoints??[]).length-1&&
    existing.some(seg=>seg.kind==="segment"&&seg.a===index-1&&seg.b===index)&&
    existing.some(seg=>seg.kind==="segment"&&seg.a===index&&seg.b===index+1);
  const nextSegments=existing.filter(seg=>seg.a!==index&&seg.b!==index)
    .map(seg=>({...seg,a:shift(seg.a),b:shift(seg.b)}));
  if(bridge&&!nextSegments.some(seg=>seg.a===index-1&&seg.b===index)&&nextSegments.length<60)
    nextSegments.push({a:index-1,b:index,kind:"segment",label:"",measure:false});
  return {
    ...item,
    graphPoints:(item.graphPoints??[]).filter((_,i)=>i!==index),
    graphFreePathStart:Math.max(0,(item.graphFreePathStart??0)-(index<(item.graphFreePathStart??0)?1:0)),
    graphConstraints:removeVertexConstraints(item.graphConstraints,index),
    graphSegments:nextSegments,
    graphCircles:(item.graphCircles??[]).filter(v=>v.center!==index&&v.edge!==index).map(v=>({...v,center:shift(v.center),edge:shift(v.edge)})),
    graphAngles:(item.graphAngles??[]).filter(v=>v.a!==index&&v.vertex!==index&&v.b!==index).map(v=>({...v,a:shift(v.a),vertex:shift(v.vertex),b:shift(v.b)})),
    graphMidpoints:(item.graphMidpoints??[]).filter(v=>v.a!==index&&v.b!==index).map(v=>({...v,a:shift(v.a),b:shift(v.b)})),
    graphPolygons:(item.graphPolygons??[]).map(v=>({...v,points:v.points.filter(i=>i!==index).map(shift)})).filter(v=>v.points.length>=3)
  };
}

type Props = {
  draft:GraphDraft; userId:string; preview:ReactNode; mode:"coordinates"|"geometry";
  collaborative?:boolean; definitionLocked?:boolean; assistant?:ReactNode; assistantRevision?:number;
  onChange:(value:GraphDraft)=>void;
  onSave:()=>void; onCancel:()=>void; onClose:()=>void;
};

const finiteNumber=(text:string,fallback:number)=>{const value=Number(text);return Number.isFinite(value)?value:fallback};

const formulas:Record<GraphDraft["type"],string>={
  linear:"2*x + 1",quadratic:"x^2 - 4*x + 3",hyperbola:"1/x",sin:"sin(x)",cos:"cos(x)"
};

const rangeKeys=["xMin","xMax","yMin","yMax"] as const;
const rangeStrings=(range:PlaneRange)=>({xMin:String(range.xMin),xMax:String(range.xMax),yMin:String(range.yMin),yMax:String(range.yMax)});
function CoordinateRangePanel({range,labelStep,onApply}:{range:PlaneRange;labelStep?:number;onApply:(next:PlaneRange,step?:number)=>void}){
  const {xMin,xMax,yMin,yMax}=range;
  const [fields,setFields]=useState(()=>rangeStrings(range));
  const [automatic,setAutomatic]=useState(labelStep===undefined);
  const [stepText,setStepText]=useState(String(labelStep??1));
  useEffect(()=>{setAutomatic(labelStep===undefined);setStepText(String(labelStep??1))},[labelStep]);
  useEffect(()=>setFields(rangeStrings({xMin,xMax,yMin,yMax})),[xMin,xMax,yMin,yMax]);
  const read=(key:typeof rangeKeys[number])=>fields[key].trim()===""?NaN:Number(fields[key].replace(",","."));
  const next={xMin:read("xMin"),xMax:read("xMax"),yMin:read("yMin"),yMax:read("yMax")};
  const validX=Number.isFinite(next.xMin)&&Number.isFinite(next.xMax)&&Math.abs(next.xMin)<=1e6&&Math.abs(next.xMax)<=1e6&&next.xMax>next.xMin;
  const validY=Number.isFinite(next.yMin)&&Number.isFinite(next.yMax)&&Math.abs(next.yMin)<=1e6&&Math.abs(next.yMax)<=1e6&&next.yMax>next.yMin;
  const manualValue=stepText.trim()===""?NaN:Number(stepText.replace(",","."));
  const validStep=automatic||validPlaneLabelStep(manualValue);
  const nextStep=automatic?undefined:manualValue;
  const dirty=rangeKeys.some(key=>fields[key]!==String(range[key]))||nextStep!==labelStep;
  const apply=(value:PlaneRange,step?:number)=>{setFields(rangeStrings(value));setAutomatic(step===undefined);setStepText(String(step??1));onApply(value,step)};
  return <form className="lektrus-graph-section lektrus-coordinate-range-panel" aria-label="Диапазон координатной плоскости" onSubmit={event=>{
    event.preventDefault();if(validX&&validY&&validStep&&dirty)apply(next,nextStep);
  }}>
    <div className="lektrus-coordinate-range-intro"><strong>Границы плоскости</strong><small>Задайте видимые координаты. Размер плоскости изменится автоматически.</small></div>
    {(["X","Y"] as const).map(axis=>{
      const min=axis==="X"?"xMin":"yMin",max=axis==="X"?"xMax":"yMax";
      const valid=axis==="X"?validX:validY;
      return <fieldset key={axis} className="lektrus-coordinate-axis-card">
        <legend><span className="lektrus-coordinate-axis-icon" aria-hidden="true">{axis==="X"?"↔":"↕"}</span> Ось {axis}</legend>
        <div className="lektrus-coordinate-axis-fields">
          <label>От<input type="text" inputMode="decimal" aria-label={axis+" от"} aria-invalid={!valid} value={fields[min]} onChange={event=>setFields(old=>({...old,[min]:event.target.value}))}/></label>
          <span aria-hidden="true">→</span>
          <label>До<input type="text" inputMode="decimal" aria-label={axis+" до"} aria-invalid={!valid} value={fields[max]} onChange={event=>setFields(old=>({...old,[max]:event.target.value}))}/></label>
        </div>
        {valid?<small>Длина оси: {formatGeometryMetric(next[max]-next[min])}</small>:<small role="alert">Конец должен быть больше начала. Введите числа до ±1 000 000.</small>}
      </fieldset>;
    })}
    <fieldset className="lektrus-coordinate-axis-card lektrus-coordinate-step-card">
      <legend>Шаг подписей осей</legend>
      <div className="lektrus-coordinate-step-mode" role="group" aria-label="Режим шага подписей">
        <button type="button" aria-pressed={automatic} onClick={()=>setAutomatic(true)}>Автоматический</button>
        <button type="button" aria-pressed={!automatic} onClick={()=>setAutomatic(false)}>Ручной</button>
      </div>
      {!automatic&&<label className="lektrus-coordinate-step-input">Шаг по X и Y
        <input type="text" inputMode="decimal" aria-label="Шаг подписей" aria-invalid={!validStep} value={stepText} onChange={event=>setStepText(event.target.value)}/>
      </label>}
      {!validStep?<small role="alert">Введите шаг от 0,001 до 1 000 000.</small>:<small>{automatic?"Шаг подбирается по масштабу для обеих осей.":"Заданный шаг сохраняется. При отдалении подписи прореживаются кратно ему, чтобы цифры не перекрывались."}</small>}
    </fieldset>
    <div className="lektrus-coordinate-range-actions">
      <button type="button" onClick={()=>apply({xMin:-10,xMax:10,yMin:-6,yMax:6})}>По умолчанию</button>
      <button type="submit" className="primary" disabled={!dirty||!validX||!validY||!validStep}>Применить</button>
    </div>
    <small>Кнопки + и − изменяют масштаб, не меняя размер плоскости.</small>
  </form>;
}

export default function LektrusGraphEditor({draft,userId,preview,mode,collaborative=false,definitionLocked=false,assistant,assistantRevision=0,onChange:emitChange,onSave,onCancel,onClose}:Props) {
  // Keep unfinished expressions local; collaborators must not receive half-typed syntax.
  const [expressionInput,setExpressionInput]=useState(draft.expression);
  useEffect(()=>setExpressionInput(draft.expression),[draft.expression,draft.purpose]);
  const expressionInvalid=draft.purpose==="function"&&!compileGraphExpression(expressionInput);
  // Record exactly one history step per completed user action.
  // Continuous wheel/pinch gestures and one tap that both creates and links
  // a point are explicit groups. Unrelated edits are NEVER time-merged.
  const historyRef=useRef<{
    past:GraphDraft[];future:GraphDraft[];current:GraphDraft;
    lastGroup:string|null;lastWheelAt:number
  }>({past:[],future:[],current:draft,lastGroup:null,lastWheelAt:0});
  const [,refreshHistory]=useState(0);
  useEffect(()=>{historyRef.current={past:[],future:[],current:draft,lastGroup:null,lastWheelAt:0};refreshHistory(v=>v+1);},[assistantRevision]);
  const groupRef=useRef<string|null>(null);
  const actionSequence=useRef(0);
  const pinchPointers=useRef(new Map<number,{x:number;y:number}>());
  const pinchDistance=useRef<number|null>(null);
  const pinchGroup=useRef<string|null>(null);
  const singleAction=(action:()=>void)=>{
    const outer=groupRef.current;
    groupRef.current="action-"+(++actionSequence.current);
    try{action()}finally{groupRef.current=outer;}
  };
  if(historyRef.current.current!==draft)historyRef.current.current=draft;
  const onChange=(next:GraphDraft)=>{
    const history=historyRef.current,previous=history.current;
    if(previous===next)return;
    const now=Date.now(),group=groupRef.current;
    const sameGesture=!!group&&history.lastGroup===group&&history.past.length>0&&
      (group!=="wheel"||now-history.lastWheelAt<240);
    if(!sameGesture){
      history.past.push(previous);
      if(history.past.length>160)history.past.shift();
    }
    history.future=[];history.current=next;history.lastGroup=group;
    history.lastWheelAt=group==="wheel"?now:0;
    emitChange(next);refreshHistory(n=>n+1);
  };
  const undoDraft=()=>{
    const history=historyRef.current;
    if(!history.past.length)return;
    const previous=history.past.pop()!;
    history.future.push(history.current);
    history.current=previous;history.lastGroup=null;history.lastWheelAt=0;
    setLinkPoints([]);setCreatedLinkPoints([]);setGeometryError("");
    emitChange(previous);refreshHistory(n=>n+1);
  };
  const redoDraft=()=>{
    const history=historyRef.current;
    if(!history.future.length)return;
    const next=history.future.pop()!;
    history.past.push(history.current);
    history.current=next;history.lastGroup=null;history.lastWheelAt=0;
    setLinkPoints([]);setCreatedLinkPoints([]);setGeometryError("");
    emitChange(next);refreshHistory(n=>n+1);
  };
  const [tab,setTab]=useState<"presets"|"givens"|"points"|"geometry"|"connect"|"range">("presets");
  const [previewExpanded,setPreviewExpanded]=useState(false);
  const [settingsOpen,setSettingsOpen]=useState(()=>mode!=="geometry"||typeof window==="undefined"||window.innerWidth>900);
  // Left-rail tools control the drawing itself. The sidebar only configures them.
  const [canvasTool,setCanvasTool]=useState<"select"|"point"|ExistingPointTool>(()=>mode==="geometry"&&draft.figureId==="free"?"point":"select");
  const [geometryError,setGeometryError]=useState("");
  const [linkKind,setLinkKind]=useState<ExistingPointTool>("segment");
  const [linkPoints,setLinkPoints]=useState<number[]>([]);
  const [createdLinkPoints,setCreatedLinkPoints]=useState<number[]>([]);
  const [precisionValue,setPrecisionValue]=useState("5");
  const [regularSides,setRegularSides]=useState<3|4|5|6|8>(6);
  const [figureCategory,setFigureCategory]=useState<"Геометрия"|"Объёмные фигуры">(()=>["cube","prism","pyramid","rectangular-prism","triangular-pyramid","sphere","cylinder","cone"].includes(draft.figureId)?"Объёмные фигуры":"Геометрия");
  const solidPresetIds=new Set<MathPresetId>(["cube","prism","pyramid","rectangular-prism","triangular-pyramid","sphere","cylinder","cone"]);
  const isSolid=solidPresetIds.has(draft.figureId as MathPresetId);
  const roundSolid=draft.figureId==="cone"||draft.figureId==="cylinder";
  const equalSideFigure=["square","rhombus","pentagon","hexagon","octagon"].includes(draft.figureId);
  const rectangleFigure=["square","rectangle"].includes(draft.figureId);
  const parameterQuadrilateral=["parallelogram","rhombus","trapezoid","trapezoid-isosceles","trapezoid-right"].includes(draft.figureId);
  const schoolGroups=Array.from(new Map(
    [...draft.points,...draft.segments,...draft.circles,...draft.polygons,...draft.angles,...draft.midpoints]
      .filter(entry=>entry.schoolGroupId)
      .map(entry=>[entry.schoolGroupId!,entry.schoolGroupLabel||"Школьное построение"] as const)
  ),([id,label])=>({id,label}));

  const extraElementCount=draft.segments.filter(segment=>!segment.schoolGroupId&&(!isSolid||!isStructuralSolidSegment(draft.figureId,segment))).length+
    draft.polygons.filter(p=>!p.schoolGroupId).length+draft.angles.filter(a=>!a.schoolGroupId).length+draft.midpoints.filter(m=>!m.schoolGroupId).length+
    draft.circles.filter((circle,i)=>!circle.schoolGroupId&&!(draft.figureId==="sphere"&&i===0)).length;
  const transversal=draft.figureId==="parallel"?draft.segments.find((seg,i)=>i>=2&&seg.kind==="line"):undefined;
  const hasTransversal=!!transversal&&!!draft.points[transversal.a]&&!!draft.points[transversal.b];
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();event.stopPropagation();onClose()}
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="z"){
        event.preventDefault();event.stopPropagation();
        if(event.shiftKey)redoDraft();else undoDraft();
      }else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="y"){
        event.preventDefault();event.stopPropagation();redoDraft();
      }
      if((event.ctrlKey||event.metaKey)&&event.key==="Enter"){event.preventDefault();event.stopPropagation();if(!expressionInvalid)onSave()}
    };
    document.addEventListener("keydown",key,true);
    return ()=>document.removeEventListener("keydown",key,true);
  },[onClose,onSave,undoDraft,redoDraft,expressionInvalid]);
  const patch=(next:Partial<GraphDraft>)=>onChange({...draft,...next});
  // The axes are the viewport. Zoom changes their range, never vertex values.
  const validViewport=Number.isFinite(draft.xMin)&&Number.isFinite(draft.xMax)&&
    Number.isFinite(draft.yMin)&&Number.isFinite(draft.yMax)&&
    draft.xMax>draft.xMin&&draft.yMax>draft.yMin;
  const zoomViewport=(factor:number,gesture:"wheel"|"pinch"|null=null)=>{
    const source=historyRef.current.current;
    if(!Number.isFinite(source.xMin)||!Number.isFinite(source.xMax)||
       !Number.isFinite(source.yMin)||!Number.isFinite(source.yMax)||
       source.xMin>=source.xMax||source.yMin>=source.yMax||
       !Number.isFinite(factor)||factor<=0)return;
    if(source.purpose==="coordinates"){
      const next=scalePlaneRange(source,factor);
      onChange({...source,...next,axisLabelScale:zoomPlaneAxisLabelScale(source.axisLabelScale,source,next)});
      return;
    }
    const spanX=source.xMax-source.xMin,spanY=source.yMax-source.yMin;
    const nextX=Math.max(.4,Math.min(1e6,spanX*factor));
    const nextY=Math.max(.24,Math.min(6e5,spanY*factor));
    if(Math.abs(nextX-spanX)<1e-9&&Math.abs(nextY-spanY)<1e-9)return;
    const cx=(source.xMin+source.xMax)/2,cy=(source.yMin+source.yMax)/2;
    const outer=groupRef.current;
    groupRef.current=gesture==="pinch"?pinchGroup.current:gesture==="wheel"?"wheel":null;
    try{onChange({...source,xMin:cx-nextX/2,xMax:cx+nextX/2,yMin:cy-nextY/2,yMax:cy+nextY/2})}
    finally{groupRef.current=outer;}
  };
  const fitViewport=()=>{
    const points=draft.points.filter(point=>Number.isFinite(point.x)&&Number.isFinite(point.y));
    if(!points.length){patch({xMin:-10,xMax:10,yMin:-6,yMax:6});return;}
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    const cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2;
    const span=Math.max(10,(Math.max(...xs)-Math.min(...xs))*1.4,
      (Math.max(...ys)-Math.min(...ys))*1.4*5/3);
    patch({xMin:cx-span/2,xMax:cx+span/2,yMin:cy-span*.3,yMax:cy+span*.3});
  };
  const setAxisBoundary=(key:"xMin"|"xMax"|"yMin"|"yMax",value:number)=>{
    if(!Number.isFinite(value)||Math.abs(value)>1e6)return;
    // Keep the visible interval valid on every keystroke.
    const counterpart=key==="xMin"?draft.xMax:key==="xMax"?draft.xMin:key==="yMin"?draft.yMax:draft.yMin;
    if((key==="xMin"||key==="yMin")&&value>=counterpart)return;
    if((key==="xMax"||key==="yMax")&&value<=counterpart)return;
    const next={...draft,[key]:value};
    if(draft.purpose==="coordinates"){
      const size=planeSizeForRange(draft,{width:draft.boardWidth??520,height:draft.boardHeight??312},next);
      onChange({...next,boardWidth:size.width,boardHeight:size.height});
    }else onChange(next);
  };
  const createSchool=(kind:SchoolConstruction,sides?:3|4|5|6|8)=>{
    const result=buildSchoolConstruction(draft,{kind,sides});
    if(result.error){setGeometryError(result.error);return}
    setGeometryError("");onChange(result.draft);
  };
  const deleteConstruction=(kind:ConstructionKind,index:number)=>onChange(removeConstruction(draft,kind,index));
  const deleteSchoolGroup=(groupId:string)=>onChange(removeSchoolConstructionGroup(draft,groupId));
  const adjustGeometry=(kind:PrecisionMode,value?:number)=>{
    const result=adjustGeometryPoints(draft,linkPoints,kind,value);
    if(result.error){setGeometryError(result.error);return;}
    const changed=result.draft.points.findIndex((p,i)=>p.x!==draft.points[i]?.x||p.y!==draft.points[i]?.y);
    const moved=changed>=0?moveGeometryVertex(draft,changed,result.draft.points[changed].x,result.draft.points[changed].y):draft;
    setGeometryError("");setCreatedLinkPoints([]);onChange(moved);
  };
  const lockConstraint=(kind:"horizontal"|"vertical"|"distance")=>{
    const value=kind==="distance"?Number(precisionValue.replace(",",".")):undefined;
    const result=lockGeometryConstraint(draft,linkPoints,kind,value);
    if(result.error){setGeometryError(result.error);return}
    setGeometryError("");setCreatedLinkPoints([]);onChange(result.draft);
  };
  const finishLink=(selected:readonly number[],source:GraphDraft=draft)=>{
    const result=linkExistingPoints(source,linkKind,selected);
    if(result.error){setGeometryError(result.error);return;}
    setGeometryError("");setLinkPoints([]);setCreatedLinkPoints([]);onChange(result.draft);
  };
  const pickLinkPoint=(index:number,source:GraphDraft=draft)=>{
    if(index<0||index>=source.points.length)return;
    if(linkPoints.includes(index)){
      if(linkKind==="measure"){setLinkPoints(linkPoints.filter(i=>i!==index));setGeometryError("");return;}
      if(linkKind==="polygon"&&linkPoints[0]===index&&linkPoints.length>=3)
        finishLink(linkPoints,source);
      else setGeometryError("Эта вершина уже выбрана. Для отмены используйте кнопку «Назад».");
      return;
    }
    const next=[...linkPoints,index];
    if(linkKind==="polygon"||linkKind==="measure"){
      if(next.length>20){setGeometryError("Допустимо не более 20 вершин.");return;}
      setLinkPoints(next);setGeometryError("");return;
    }
    if(next.length>=(linkKind==="angle"?3:2))finishLink(next,source);
    else{setLinkPoints(next);setGeometryError("");}
  };
  const connectionActive=mode==="geometry"&&!isSolid&&draft.figureId!=="ray"&&
    canvasTool!=="select"&&canvasTool!=="point";
  const resetLinkSelection=()=>{
    let model=draft;
    for(const index of [...createdLinkPoints].sort((a,b)=>b-a)){
      if(index===model.points.length-1&&linkPoints.includes(index))
        model=removeGraphPoint(model,index);
    }
    if(model!==draft)onChange(model);
    setCreatedLinkPoints([]);setLinkPoints([]);setGeometryError("");
  };
  const createAndSelectPoint=(x:number,y:number)=>{
    if(draft.points.length>=40){setGeometryError("На одном чертеже допускается не более 40 точек.");return}
    singleAction(()=>{
      const next:GraphDraft={...draft,points:[...draft.points,{
        x,y,label:nextGeometryPointLabel(draft.points)
      }]};
      onChange(next);
      setCreatedLinkPoints(previous=>[...previous,next.points.length-1]);
      pickLinkPoint(next.points.length-1,next);
    });
  };
  // Wrap preview edits as well: point drags, freehand vertex placement,
  // deleting vertices and 3D rotations must participate in the same undo history.
  const previewWithLink=mode==="geometry"&&isValidElement(preview)?
    cloneElement(preview as ReactElement<{
      onPickPoint?: (index:number)=>void;onCreateAndPickPoint?: (x:number,y:number)=>void; pickedPoints?:readonly number[];
      onAddPoint?: (x:number,y:number)=>void;onPointMove?: (i:number,x:number,y:number)=>void;
      onPointMoveEnd?: (i:number,x:number,y:number)=>void;
      onRemovePoint?: (i:number)=>void;onCloseFreePolygon?:()=>void;
      onRotate?: (x:number,y:number)=>void;onRayChange?: (x:number,y:number)=>void;
      onGridChange?: (enabled:boolean)=>void;onSnapChange?: (enabled:boolean)=>void;
    }>,isSolid?{
      onRotate:(x:number,y:number)=>onChange({...draft,rotationX:x,rotationY:y}),
      onGridChange:(enabled:boolean)=>patch({grid:enabled}),onSnapChange:(enabled:boolean)=>patch({snap:enabled})
    }:connectionActive?{
      onPickPoint:pickLinkPoint,onCreateAndPickPoint:createAndSelectPoint,pickedPoints:linkPoints,
      onAddPoint:undefined,onPointMove:undefined,onRemovePoint:undefined,onCloseFreePolygon:undefined,
      onGridChange:(enabled:boolean)=>patch({grid:enabled}),onSnapChange:(enabled:boolean)=>patch({snap:enabled})
    }:canvasTool==="point"?{
      onPointMoveEnd:undefined,
      onPickPoint:draft.figureId==="free"?undefined:()=>{},
      onCreateAndPickPoint:draft.figureId==="free"?undefined:(x:number,y:number)=>{
        if(draft.points.length>=40){setGeometryError("На чертеже может быть не более 40 точек.");return}
        onChange({...draft,points:[...draft.points,{x,y,label:nextGeometryPointLabel(draft.points)}]});
        setGeometryError("");
      },
      onAddPoint:draft.figureId==="free"?(x:number,y:number)=>onChange(appendFreeSketchPoint(draft,x,y)):undefined,
      onPointMove:undefined,onRemovePoint:undefined,
      onCloseFreePolygon:draft.figureId==="free"?()=>onChange(closeFreeSketch(draft)):undefined,
      onGridChange:(enabled:boolean)=>patch({grid:enabled}),onSnapChange:(enabled:boolean)=>patch({snap:enabled})
    }:{
      onPickPoint:undefined,onCreateAndPickPoint:undefined,pickedPoints:[],
      onAddPoint:undefined,onCloseFreePolygon:undefined,
      // The dragged vertex is previewed locally; only pointer release is
      // committed to history, so one entire drag needs one undo.
      onPointMove:undefined,onPointMoveEnd:(i:number,x:number,y:number)=>{
        if(!draft.points[i])return;
        onChange(moveGeometryVertex(draft,i,x,y));
      },
      onRemovePoint:(i:number)=>onChange(removeGraphPoint(draft,i)),
      onRayChange:(x:number,y:number)=>draft.points[1]&&onChange({
        ...draft,points:draft.points.map((point,i)=>i===1?{...point,x,y}:point)
      }),
      onGridChange:(enabled:boolean)=>patch({grid:enabled}),
      onSnapChange:(enabled:boolean)=>patch({snap:enabled})
    }):preview;
  const setDrawingTool=(tool:"select"|"point"|ExistingPointTool)=>{
    if(tool==="point"&&draft.figureId==="ray"){setGeometryError("Для добавления отдельных точек выберите плоский чертёж.");return}
    if(isSolid){setGeometryError("Настройки объёмной фигуры доступны в разделе «Размеры».");return}
    if(tool!==canvasTool){resetLinkSelection();}
    setCanvasTool(tool);setGeometryError("");
    if(tool!=="select"&&tool!=="point"){setLinkKind(tool);setTab("connect")}
    else setTab("points");
    if(typeof window!=="undefined"&&window.innerWidth<=900)setSettingsOpen(false);
  };
  const drawingTools=[
    {id:"select",name:"Выбор",hint:"Перемещать вершины"},
    {id:"point",name:"Точка",hint:"Поставить новую точку"},
    {id:"segment",name:"Отрезок",hint:"Две вершины"},
    {id:"line",name:"Прямая",hint:"Через две точки"},
    {id:"ray",name:"Луч",hint:"Начало и направление"},
    {id:"polygon",name:"Контур",hint:"Три или больше точек"},
    {id:"angle",name:"Угол",hint:"Три точки, вершина вторая"},
    {id:"circle",name:"Окружность",hint:"Центр и радиус"},
    {id:"midpoint",name:"Середина",hint:"Две точки"},
    {id:"measure",name:"Измерить",hint:"Измерения и связи"}
  ] as const;
  const canvasHelp=isSolid?"Для вращения перетаскивайте оси X, Y, Z в углу чертежа. Изменение размеров доступно в настройках.":canvasTool==="select"?"Перетащите вершину для изменения фигуры.":
    canvasTool==="point"?"Коснитесь чертежа, чтобы поставить точку.":"Выбирайте вершины на поле. На пустом месте новая точка создаётся автоматически.";
  const loadPreset=(id:MathPresetId)=>{
    const sample=makeMathPresetItem(id,0,0,"editor");
    setExpressionInput(sample.graphExpression??"");
    setGeometryError("");setLinkPoints([]);setCanvasTool(id==="free"?"point":"select");
    if(mode==="geometry"){setFigureCategory(solidPresetIds.has(id)?"Объёмные фигуры":"Геометрия");setTab(id==="free"?"points":"presets");if(typeof window!=="undefined"&&window.innerWidth<=900)setSettingsOpen(false)}
    patch({
      ...(sample.graphPurpose==="coordinates"?{boardWidth:sample.width,boardHeight:sample.height}:{}),
      figureId:id,rotationX:sample.graphRotationX??25,rotationY:sample.graphRotationY??-35,parallelMarks:[],title:sample.text,purpose:sample.graphPurpose??"coordinates",axisMode:sample.graphAxisMode??"both",
      type:sample.graphType??"quadratic",expression:sample.graphExpression??"",
      connectPoints:sample.graphConnectPoints===true,grid:sample.graphGrid!==false,
      gridStep:sample.graphGridStep??1,xMin:sample.graphXMin??-10,xMax:sample.graphXMax??10,
      yMin:sample.graphYMin??-6,yMax:sample.graphYMax??6,
      points:(sample.graphPoints??[]).map(p=>({...p})),constraints:[],magneticSnap:true,freePathStart:0,
      segments:(sample.graphSegments??[]).map(v=>({...v})),
      angles:(sample.graphAngles??[]).map(v=>({...v})),
      circles:(sample.graphCircles??[]).map(v=>({...v})),
      polygons:(sample.graphPolygons??[]).map(v=>({...v,points:[...v.points]})),
      midpoints:(sample.graphMidpoints??[]).map(v=>({...v})),
      triangleLines:[...(sample.graphTriangleLines??[])],givenSides:[],givenAngles:id==="triangle-right"?["90","",""]:[],triangleInputMode:id==="triangle-right"?"SAS":"SSS",
      triangleVertex:sample.graphTriangleVertex??0,showArea:sample.graphShowArea!==false,
      intervalStartClosed:sample.graphIntervalStartClosed!==false,
      intervalEndClosed:sample.graphIntervalEndClosed!==false,
      showCurve:sample.graphShowCurve===true,projections:sample.graphProjections===true,
      snap:sample.graphSnap===true,axisLabels:sample.graphAxisLabels!==false,axisLabelScale:sample.graphAxisLabelScale,axisLabelStep:sample.graphAxisLabelStep,showLabels:sample.graphShowLabels!==false
    });
  };
  const activeAngle=()=>{
    const point=draft.points[5];
    if(draft.purpose!=="unit-circle"||!point)return 0;
    return (Math.atan2(point.y,point.x)*180/Math.PI+360)%360;
  };
  const setCircleAngle=(degrees:number)=>{
    const theta=degrees*Math.PI/180;
    const x=Number(Math.cos(theta).toFixed(6)),y=Number(Math.sin(theta).toFixed(6));
    if(draft.points.length>5)patch({points:draft.points.map((p,i)=>i===5?{...p,x,y,label:formatPiRadians(theta)}:p)});
    else loadPreset("unit-circle");
  };
  const editPoint=(i:number,change:Partial<GraphDraft["points"][number]>)=>{
    const previous=draft.points[i];if(!previous)return;
    const moved=change.x!==undefined||change.y!==undefined?
      moveGeometryVertex(draft,i,change.x??previous.x,change.y??previous.y):draft;
    onChange({...moved,points:moved.points.map((p,j)=>j===i?{...p,...change,
      x:p.x,y:p.y}:p)});
  };
  const addPoint=()=>{
    if(draft.points.length>=40||draft.purpose==="unit-circle")return;
    if(draft.figureId==="free"){
      const i=draft.points.length;
      onChange(appendFreeSketchPoint(draft,-4+(i%5)*2,-2+Math.floor(i%8/5)*3));
      return;
    }
    const label=draft.purpose==="geometry"?nextGeometryPointLabel(draft.points):"";
    patch({points:[...draft.points,{x:0,y:0,label}]});
  };
  const addConstruction=(kind:"circle"|"polygon"|"segment"|"angle")=>{
    const index=draft.points.length;
    if(index>34)return;
    const originals=kind==="circle"?[{x:0,y:0,label:"O"},{x:3,y:0,label:"R"}]:
      kind==="polygon"?[{x:-3,y:-2,label:"A"},{x:3,y:-2,label:"B"},{x:0,y:3,label:"C"}]:
      kind==="angle"?[{x:3,y:0,label:"A"},{x:0,y:0,label:"O"},{x:2,y:3,label:"B"}]:
      [{x:-3,y:0,label:"A"},{x:3,y:0,label:"B"}];
    const reserved=[...draft.points];
    const points=originals.map(point=>{
      const label=availableGeometryLabel(reserved,point.label);
      const next={...point,label};
      reserved.push(next);
      return next;
    });
    patch({
      purpose:"geometry",title:draft.purpose==="geometry"?draft.title:"Геометрическое построение",showCurve:false,
      points:[...draft.points,...points],
      circles:kind==="circle"?[...draft.circles,{center:index,edge:index+1,label:"",measure:true}]:draft.circles,
      polygons:kind==="polygon"?[...draft.polygons,{points:[index,index+1,index+2],label:points.map(p=>p.label).join(""),measure:true}]:draft.polygons,
      segments:kind==="segment"?[...draft.segments,{a:index,b:index+1,kind:"segment",label:"",measure:true}]:
        kind==="angle"?[...draft.segments,{a:index+1,b:index,kind:"ray",label:"",measure:false},{a:index+1,b:index+2,kind:"ray",label:"",measure:false}]:draft.segments,
      angles:kind==="angle"?[...draft.angles,{a:index,vertex:index+1,b:index+2,label:"∠"+points.map(p=>p.label).join("")}]:draft.angles
    });
  };
  const addSchoolElement=(kind:"diagonal"|"midpoint"|"midline"|"perpendicular-bisector"|"incircle"|"circumcircle"|"radius"|"diameter"|"chord"|"tangent"|"secant"|"axis")=>{
    const points=draft.points.map(p=>({...p}));
    const segments=draft.segments.map(v=>({...v}));
    const circles=draft.circles.map(v=>({...v}));
    const midpoints=draft.midpoints.map(v=>({...v}));
    const push=(x:number,y:number,label="")=>{
      if(points.length>=40)return -1;
      points.push({x,y,label:label?availableGeometryLabel(points,label):""});return points.length-1;
    };
    const line=(a:number,b:number,lineKind:"segment"|"line"="segment")=>{
      if(a>=0&&b>=0&&a!==b&&segments.length<60)segments.push({a,b,kind:lineKind,label:"",measure:false});
    };
    const poly=draft.polygons.find(p=>p.points.length>=3);
    const circle=draft.circles[0];
    const get=(index:number)=>points[index];
    if(["diagonal","midpoint","midline","perpendicular-bisector","incircle","circumcircle"].includes(kind)){
      if(!poly){setGeometryError("Сначала выберите многоугольник.");return}
      const ids=poly.points;
      const a=get(ids[0]),b=get(ids[1]),c=get(ids[2]);
      if(!a||!b||!c)return;
      const midpoint=(p:typeof a,q:typeof a)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2});
      if(kind==="diagonal"){
        if(ids.length<4){setGeometryError("Диагональ можно построить у фигуры с четырьмя и более вершинами.");return}
        line(ids[0],ids[2]);
      }
      if(kind==="midpoint"&&midpoints.length<40)midpoints.push({a:ids[0],b:ids[1],label:availableGeometryLabel([...points,...midpoints],"M")});
      if(kind==="midline"){
        const m=midpoint(a,b),n=midpoint(a,c);
        line(push(m.x,m.y,"M"),push(n.x,n.y,"N"));
      }
      if(kind==="perpendicular-bisector"){
        const m=midpoint(a,b),dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
        const p=push(m.x-dy/len*3,m.y+dx/len*3,""),q=push(m.x+dy/len*3,m.y-dx/len*3,"");
        line(p,q,"line");
        if(midpoints.length<40)midpoints.push({a:ids[0],b:ids[1],label:availableGeometryLabel([...points,...midpoints],"M")});
      }
      if((kind==="incircle"||kind==="circumcircle")&&ids.length===3){
        let cx=0,cy=0,radius=0;
        if(kind==="incircle"){
          const aa=Math.hypot(b.x-c.x,b.y-c.y),bb=Math.hypot(a.x-c.x,a.y-c.y),cc=Math.hypot(a.x-b.x,a.y-b.y);
          const total=aa+bb+cc;if(total<.0001)return;
          cx=(aa*a.x+bb*b.x+cc*c.x)/total;cy=(aa*a.y+bb*b.y+cc*c.y)/total;
          radius=Math.abs((b.x-a.x)*(a.y-cy)-(a.x-cx)*(b.y-a.y))/Math.max(.0001,Math.hypot(b.x-a.x,b.y-a.y));
        }else{
          const det=2*(a.x*(b.y-c.y)+b.x*(c.y-a.y)+c.x*(a.y-b.y));
          if(Math.abs(det)<.00001){setGeometryError("У этих вершин нельзя построить описанную окружность.");return}
          const q=a.x*a.x+a.y*a.y,w=b.x*b.x+b.y*b.y,z=c.x*c.x+c.y*c.y;
          cx=(q*(b.y-c.y)+w*(c.y-a.y)+z*(a.y-b.y))/det;
          cy=(q*(c.x-b.x)+w*(a.x-c.x)+z*(b.x-a.x))/det;
          radius=Math.hypot(cx-a.x,cy-a.y);
        }
        const center=push(cx,cy,"O"),edge=push(cx+radius,cy,"");
        if(center>=0&&edge>=0&&circles.length<30)circles.push({center,edge,label:"",measure:false});
      }
    }else if(kind==="axis"&&roundSolid){
      if(points.length>=38){setGeometryError("Достигнут предел опорных точек.");return}
      const bottom=points[0],top=points[17];
      if(!bottom||!top)return;
      const a=push(0,bottom.y,"O"),b=push(0,top.y,"O₁");
      line(a,b);
    }else{
      if(!circle){setGeometryError("Сначала добавьте окружность.");return}
      const origin=get(circle.center),edge=get(circle.edge);
      if(!origin||!edge)return;
      const dx=edge.x-origin.x,dy=edge.y-origin.y,r=Math.hypot(dx,dy);
      if(r<.0001)return;
      const nx=dx/r,ny=dy/r;
      if(kind==="radius")line(circle.center,circle.edge);
      if(kind==="diameter"){
        const opposite=push(origin.x-dx,origin.y-dy,"B");
        line(circle.edge,opposite);
      }
      if(kind==="chord"||kind==="secant"){
        const offset=.4*r,span=(kind==="chord"?.9165:1.4)*r;
        const a=push(origin.x+nx*offset-ny*span,origin.y+ny*offset+nx*span,"A");
        const b=push(origin.x+nx*offset+ny*span,origin.y+ny*offset-nx*span,"B");
        line(a,b,kind==="secant"?"line":"segment");
      }
      if(kind==="tangent"){
        const a=push(edge.x-ny*r,edge.y+nx*r,""),b=push(edge.x+ny*r,edge.y-nx*r,"");
        line(a,b,"line");
      }
    }
    if(points.length===draft.points.length&&segments.length===draft.segments.length&&circles.length===draft.circles.length&&midpoints.length===draft.midpoints.length)return;
    patch({points,segments,circles,midpoints});setGeometryError("");
  };
  const figureSections=mode!=="geometry"?
    ["Числа и координаты","Функции","Тригонометрия"].map(name=>({name,presets:mathPresets.filter(p=>p.group===name)})):
    figureCategory==="Геометрия"?[
      {name:"Треугольники",ids:["triangle","triangle-right","triangle-isosceles","triangle-equilateral"]},
      {name:"Четырёхугольники",ids:["quadrilateral","square","rectangle","parallelogram","rhombus","kite","trapezoid","trapezoid-isosceles","trapezoid-right"]},
      {name:"Правильные многоугольники",ids:["pentagon","hexagon","octagon"]},
      {name:"Окружность и углы",ids:["circle","angle"]},
      {name:"Прямые и отрезки",ids:["segment","ray","line","parallel","perpendicular"]}
    ].map(section=>({name:section.name,presets:mathPresets.filter(p=>section.ids.includes(p.id))})):
    [
      {name:"Многогранники",ids:["cube","rectangular-prism","prism","pyramid","triangular-pyramid"]},
      {name:"Тела вращения",ids:["cylinder","cone","sphere"]}
    ].map(section=>({name:section.name,presets:mathPresets.filter(p=>section.ids.includes(p.id))}));
  const showFigureCatalog=(category:"Геометрия"|"Объёмные фигуры")=>{
    resetLinkSelection();
    setFigureCategory(category);setTab("presets");setSettingsOpen(true);setGeometryError("");
  };
  const sectionTabs=<nav className={`lektrus-graph-tabs ${mode==="geometry"&&isSolid?"is-solid-tabs":""}`} aria-label="Разделы редактора">
        <button type="button" className={tab==="presets"?"active":""} onClick={()=>{setTab("presets");setSettingsOpen(true)}}>{mode==="geometry"?"Фигуры":"Построение"}</button>
        {mode==="geometry"&&<button type="button" className={tab==="givens"?"active":""} onClick={()=>{setTab("givens");setSettingsOpen(true)}}>Размеры</button>}
        {mode==="geometry"&&<button type="button" className={tab==="geometry"?"active":""} onClick={()=>{setTab("geometry");setSettingsOpen(true)}}>Элементы</button>}
        {mode!=="geometry"&&draft.purpose==="coordinates"&&<button type="button" className={tab==="range"?"active":""} onClick={()=>{setTab("range");setSettingsOpen(true)}}>Диапазон</button>}
        {!isSolid&&<button type="button" className={tab==="points"||tab==="connect"?"active":""} onClick={()=>{setTab("points");setSettingsOpen(true)}}>Точки</button>}
      </nav>;
  return <div className={`graph-editor-backdrop lektrus-graph-overlay ${previewExpanded?"is-preview-expanded":""} ${mode==="geometry"?"lektrus-geometry-workspace":""} ${!settingsOpen?"is-settings-hidden":""}`} style={subjectEditorStyle("mathematics")} onPointerDown={e=>{if(e.target===e.currentTarget)onClose()}}>
    <section className="graph-editor-modal lektrus-graph-dialog" role="dialog" aria-modal="true" aria-label="Редактор учебного объекта"
      onPointerDown={e=>e.stopPropagation()}>
      <header className="graph-editor-header lektrus-graph-head">
        <div><strong>{mode==="geometry"?"Построение фигур":"Координатная плоскость"}</strong><span>{mode==="geometry"?"Создание и редактирование чертежа":"Графики, координаты и тригонометрия"}</span></div>
        {mode==="geometry"&&<div className="lektrus-geometry-header-catalog" role="group" aria-label="Библиотека фигур">
          <button type="button" className={settingsOpen&&tab==="presets"&&figureCategory==="Геометрия"?"active":""}
            aria-pressed={settingsOpen&&tab==="presets"&&figureCategory==="Геометрия"}
            onClick={()=>showFigureCatalog("Геометрия")}><LektrusGeometryToolIcon name="2d" size={18}/> <span>2D</span></button>
          <button type="button" className={settingsOpen&&tab==="presets"&&figureCategory==="Объёмные фигуры"?"active":""}
            aria-pressed={settingsOpen&&tab==="presets"&&figureCategory==="Объёмные фигуры"}
            onClick={()=>showFigureCatalog("Объёмные фигуры")}><LektrusGeometryToolIcon name="3d" size={18}/> <span>3D</span></button>
        </div>}
        {mode==="geometry"&&<button type="button" className="lektrus-geometry-properties-toggle"
          aria-label={settingsOpen?"Скрыть панель параметров":"Показать панель параметров"}
          aria-expanded={settingsOpen} onClick={()=>setSettingsOpen(open=>!open)}>
          <LektrusGeometryToolIcon name="elements" size={17}/><span>Параметры</span>
        </button>}
        <button type="button" className={mode==="geometry"?"lektrus-geometry-modal-close":undefined}
          aria-label={collaborative?"Закрыть редактор":"Закрыть редактор без сохранения"} title={collaborative?"Закрыть редактор":"Закрыть без сохранения"} onClick={onClose}>
          {mode==="geometry"?<LektrusGeometryToolIcon name="close" size={20}/>: "×"}
        </button>
      </header>
      {mode!=="geometry"&&sectionTabs}
      <div className="graph-editor-body lektrus-graph-content">
        {mode==="geometry"&&<nav className="lektrus-geometry-tool-rail" aria-label="Инструменты геометрического построения">
          {!isSolid?drawingTools.map(tool=><button key={tool.id} type="button"
            className={canvasTool===tool.id?"active":""} title={`${tool.name}: ${tool.hint}`}
            aria-label={`${tool.name}: ${tool.hint}`}
            aria-pressed={canvasTool===tool.id} onClick={()=>setDrawingTool(tool.id)}>
            <LektrusGeometryToolIcon name={tool.id}/>
            <span>{tool.name}</span>
          </button>):<>
            <button type="button" aria-label="Открыть размеры объёмной фигуры"
              className={tab==="givens"&&settingsOpen?"active":""}
              onClick={()=>{setTab("givens");setSettingsOpen(true)}}>
              <LektrusGeometryToolIcon name="dimensions"/><span>Размеры</span>
            </button>
            <button type="button" aria-label="Показать дополнительные построения объёмной фигуры"
              className={tab==="geometry"&&settingsOpen?"active":""}
              onClick={()=>{setTab("geometry");setSettingsOpen(true)}}>
              <LektrusGeometryToolIcon name="elements"/><span>Элементы</span>
            </button>
          </>}
        </nav>}
        <div className="graph-editor-form lektrus-graph-settings">
          {mode==="geometry"&&sectionTabs}
          {tab==="presets"&&<div className="lektrus-graph-section lektrus-math-presets">
            <strong>{mode==="geometry"?(figureCategory==="Геометрия"?"Плоские фигуры":"Объёмные фигуры"):"Выберите построение"}</strong>
            {mode==="geometry"&&figureCategory==="Геометрия"&&<button type="button" className="lektrus-start-free-drawing"
              onClick={()=>{loadPreset("free");setCanvasTool("polygon");setLinkKind("polygon");setLinkPoints([]);setTab("connect");}}>
              <strong>Свой чертёж</strong>
              <small>Начать с пустого поля</small>
            </button>}
            {mode!=="geometry"&&<small>Выберите готовую фигуру или начните свой чертёж.</small>}
            {figureSections.map(section=>
              <div className="lektrus-math-preset-group" key={section.name}>
                <h4>{section.name}</h4>
                <div className="lektrus-math-preset-grid">{section.presets.map(p=>
                  <button type="button" key={p.id} className={draft.figureId===p.id||!draft.figureId&&draft.title===p.title?"active":""}
                    disabled={definitionLocked} title={p.subtitle} onClick={()=>loadPreset(p.id)}>{mode==="geometry"&&<LektrusGeometryPresetGlyph id={p.id}/>}<strong>{p.title}</strong><small>{p.subtitle}</small></button>
                )}</div>
              </div>)}

            <label className="lektrus-graph-field"><span>Название построения</span><input readOnly={definitionLocked} value={draft.title} maxLength={100} onChange={e=>patch({title:e.target.value})}/></label>
            {draft.purpose==="coordinates"&&<label className="lektrus-graph-check"><input type="checkbox" checked={draft.snap} onChange={e=>patch({snap:e.target.checked})}/> Привязывать точки к сетке</label>}
            {draft.purpose==="function"&&<div className="lektrus-graph-section"><strong>Функция</strong>
              <label className="lektrus-graph-field"><span>Шаблон построения</span>
                <select disabled={definitionLocked} value={draft.type} onChange={e=>{const type=e.target.value as GraphDraft["type"];setExpressionInput(formulas[type]);patch({type,expression:formulas[type],showCurve:true})}}>
                  <option value="linear">Линейная</option><option value="quadratic">Квадратичная</option>
                  <option value="hyperbola">Гипербола</option><option value="sin">Синус</option><option value="cos">Косинус</option>
                </select>
              </label>
              <label className="lektrus-graph-field"><span>Формула y =</span><input readOnly={definitionLocked} value={expressionInput} maxLength={500} aria-invalid={expressionInvalid} onChange={e=>{const expression=e.target.value;setExpressionInput(expression);if(compileGraphExpression(expression))patch({expression})}} placeholder="Например: x^2 - 4*x + 3"/></label>
              {expressionInvalid&&<small role="alert">Проверьте запись функции. Показан последний корректный график.</small>}
              <small>{definitionLocked?"Формулу и тип построения задаёт преподаватель.":"Можно менять формулу вручную. Доступны +, −, *, /, ^, sin, cos, sqrt, abs, exp, ln."}</small>
              <div className="lektrus-graph-formula-typeset" aria-label="Математическая запись формулы">{displayGraphFormula(expressionInput)}</div>
              <div className="lektrus-graph-axis-ranges">
                <strong>Длина координатных осей</strong>
                <small>Задайте любое нужное значение начала и конца каждой оси. Увеличение диапазона не ограничивается фиксированным школьным масштабом.</small>
                <div style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:8}}>
                  {([["Начало X","xMin"],["Конец X","xMax"],["Начало Y","yMin"],["Конец Y","yMax"]] as const).map(([label,key])=>
                    <label key={key} className="lektrus-graph-field"><span>{label}</span>
                      <input type="number" step="any" value={draft[key]}
                        onChange={e=>{const value=Number(e.target.value);if(Number.isFinite(value))patch({[key]:value})}}/>
                    </label>)}
                </div>
                {(draft.xMin>=draft.xMax||draft.yMin>=draft.yMax)&&<small role="alert">Конец оси должен быть больше её начала.</small>}
              </div>
              <label className="lektrus-graph-check"><input type="checkbox" disabled={definitionLocked} checked={draft.showCurve} onChange={e=>patch({showCurve:e.target.checked})}/> Показывать график функции</label>
            </div>}
            {draft.purpose==="number-line"&&<div className="lektrus-graph-section">
              <strong>Промежуток на числовой прямой</strong>
              <label className="lektrus-graph-check"><input type="checkbox" checked={draft.snap} onChange={e=>patch({snap:e.target.checked})}/> Привязывать точки к делениям</label>
              <small>Первые две точки задают границы. Пустая точка означает, что число не входит в промежуток.</small>
              <div className="lektrus-graph-intervals">
                <label><input type="checkbox" checked={draft.intervalStartClosed} onChange={e=>patch({intervalStartClosed:e.target.checked})}/> Левая граница включена</label>
                <label><input type="checkbox" checked={draft.intervalEndClosed} onChange={e=>patch({intervalEndClosed:e.target.checked})}/> Правая граница включена</label>
              </div>
              {draft.points.length>=2&&<strong>{draft.intervalStartClosed?"[":"("}{Math.min(draft.points[0].x,draft.points[1].x)}; {Math.max(draft.points[0].x,draft.points[1].x)}{draft.intervalEndClosed?"]":")"}</strong>}
            </div>}
            {draft.purpose==="unit-circle"&&<div className="lektrus-graph-section lektrus-unit-circle-controls">
              <strong>Угол на единичной окружности</strong>
              <small>Перемещайте радиус или задавайте угол. Подписи углов показаны в радианах без готовых значений тригонометрических функций.</small>
              <label className="lektrus-graph-field">Угол, градусы
                <input type="range" min="0" max="360" step="1" value={Math.round(activeAngle())} onChange={e=>setCircleAngle(Number(e.target.value))}/>
              </label>
              <div className="lektrus-math-angle-shortcuts">{[0,30,45,60,90,120,135,150,180,225,270,315,330].map(v=>
                <button key={v} type="button" onClick={()=>setCircleAngle(v)}>{formatPiRadians(v*Math.PI/180)}</button>)}</div>
            </div>}
          </div>}
          {mode==="geometry"&&tab==="givens"&&<div className="lektrus-graph-section lektrus-geometry-guided">
            <div className="lektrus-graph-section-head"><strong>Размеры и подписи</strong></div>
            <small>{roundSolid?"Настройте радиус основания и высоту.":isSolid?"Размеры и оформление объёмной фигуры.":"Для треугольника можно задать стороны и углы. Готовые ответы не выводятся."}</small>
            {parameterQuadrilateral&&<div className="lektrus-geometry-givens">
              <strong>Построить фигуру по размерам</strong>
              <small>Стороны и высота указываются в единицах условия. Пропорции чертежа соответствуют введённым значениям, готовые расчёты не показываются.</small>
              <div className="lektrus-geometry-given-grid">
                {(draft.figureId.startsWith("trapezoid")?
                  [{label:"Нижнее основание AB",index:0},{label:"Верхнее основание CD",index:2},{label:"Высота h",index:4}]:
                  draft.figureId==="rhombus"?
                  [{label:"Сторона a",index:0},{label:"Угол A, °",index:-1}]:
                  [{label:"Основание AB",index:0},{label:"Боковая сторона BC",index:1},{label:"Угол A, °",index:-1}]
                ).map(field=><label key={field.index}>{field.label}
                  <input inputMode="decimal" placeholder={field.index===-1?"Например, 60":"Например, 5"}
                    value={field.index===-1?draft.givenAngles[0]??"":draft.givenSides[field.index]??""}
                    onChange={e=>field.index===-1?patch({givenAngles:[e.target.value,...draft.givenAngles.slice(1)]}):patch({givenSides:Array.from({length:Math.max(5,draft.givenSides.length)},(_,j)=>j===field.index?e.target.value:draft.givenSides[j]??"")})}/>
                </label>)}
              </div>
              <button type="button" onClick={()=>{
                const parse=(value:string|undefined)=>Number((value??"").trim().replace(",","."));
                const a=parse(draft.givenSides[0]),b=parse(draft.givenSides[draft.figureId.startsWith("trapezoid")?2:draft.figureId==="rhombus"?0:1]);
                const h=draft.figureId.startsWith("trapezoid")?parse(draft.givenSides[4]):0;
                const angle=draft.figureId.startsWith("trapezoid")?0:parse(draft.givenAngles[0]);
                if(!(a>0&&b>0)||draft.figureId.startsWith("trapezoid")&&!(h>0)||!draft.figureId.startsWith("trapezoid")&&!(angle>0&&angle<180)){
                  setGeometryError("Заполните все размеры положительными числами. Угол должен быть от 0° до 180°.");return;
                }
                let coords:[number,number][];
                if(draft.figureId.startsWith("trapezoid")){
                  const shift=draft.figureId==="trapezoid-right"?0:draft.figureId==="trapezoid-isosceles"?(a-b)/2:(a-b)*.3;
                  coords=[[0,0],[a,0],[shift+b,h],[shift,h]];
                }else{
                  const side=draft.figureId==="rhombus"?a:b,theta=angle*Math.PI/180;
                  const dx=side*Math.cos(theta),dy=side*Math.sin(theta);
                  coords=[[0,0],[a,0],[a+dx,dy],[dx,dy]];
                }
                const scaleFactor=7/Math.max(...coords.flat().map(Math.abs),1);
                const poly=draft.polygons.find(p=>p.points.length===4);if(!poly)return;
                const sides=draft.figureId==="rhombus"?[draft.givenSides[0],draft.givenSides[0],draft.givenSides[0],draft.givenSides[0]]:
                  draft.figureId==="parallelogram"?[draft.givenSides[0],draft.givenSides[1],draft.givenSides[0],draft.givenSides[1]]:draft.givenSides;
                patch({points:draft.points.map((point,i)=>{
                  const position=poly.points.indexOf(i);return position<0?point:{...point,x:coords[position][0]*scaleFactor-3,y:coords[position][1]*scaleFactor-2};
                }),givenSides:[...sides]});
                setGeometryError("");
              }}>Построить по размерам</button>
              {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
            </div>}
            {!isSolid&&draft.polygons.some(p=>p.points.length!==3)&&<div className="lektrus-geometry-givens">
              <strong>Подписи сторон и углов</strong>
              <small>Значения, которые вы впишете, будут показаны непосредственно у соответствующей стороны или вершины. Они не являются ответами и не вычисляются автоматически.</small>
              {draft.polygons.slice(0,1).map((poly,pi)=><div key={pi}>
                {!rectangleFigure&&!parameterQuadrilateral&&<div className="lektrus-geometry-given-grid">
                  {poly.points.map((index,i)=>{
                    if(equalSideFigure&&i>0)return null;
                    const next=poly.points[(i+1)%poly.points.length];
                    const name=(draft.points[index]?.label||String.fromCharCode(65+i))+(draft.points[next]?.label||String.fromCharCode(65+(i+1)%poly.points.length));
                    return <label key={i}>{equalSideFigure?"Все стороны":name}
                      <input aria-label={"Длина стороны "+name} inputMode="decimal" maxLength={32} placeholder="Например, 5 см"
                        value={draft.givenSides[i]??""} onChange={e=>patch({givenSides:Array.from({length:Math.max(poly.points.length,draft.givenSides.length)},(_,j)=>equalSideFigure?e.target.value:j===i?e.target.value:draft.givenSides[j]??"")})}/>
                    </label>;
                  })}
                </div>}
                <details className="lektrus-geometry-extra-labels"><summary>Подписать углы</summary>
                  <div className="lektrus-geometry-given-grid">
                    {poly.points.map((index,i)=><label key={i}>Угол {draft.points[index]?.label||String.fromCharCode(65+i)}
                      <input aria-label={"Величина угла "+(draft.points[index]?.label||i+1)} inputMode="decimal" maxLength={32} placeholder="Например, 60"
                        value={draft.givenAngles[i]??""} onChange={e=>patch({givenAngles:Array.from({length:Math.max(poly.points.length,draft.givenAngles.length)},(_,j)=>j===i?e.target.value:draft.givenAngles[j]??"")})}/>
                    </label>)}
                  </div>
                </details>
              </div>)}
            </div>}
            {draft.figureId==="ray"&&draft.points.length>=2&&<div className="lektrus-geometry-givens">
              <strong>Направление луча</strong>
              <small>Захватите линию на рисунке, чтобы свободно повернуть луч. Здесь можно точно указать угол направления.</small>
              <label className="lektrus-graph-field"><span>Направление относительно горизонтали, °</span>
                <input inputMode="decimal" type="number" step="any"
                  value={Number((Math.atan2(draft.points[1].y-draft.points[0].y,draft.points[1].x-draft.points[0].x)*180/Math.PI).toFixed(1))}
                  onChange={e=>{
                    const degrees=Number(e.target.value),origin=draft.points[0];
                    if(!Number.isFinite(degrees)||!origin)return;
                    const radians=degrees*Math.PI/180;
                    patch({points:draft.points.map((p,i)=>i===1?{...p,x:origin.x+5*Math.cos(radians),y:origin.y+5*Math.sin(radians)}:p)});
                  }}/>
              </label>
            </div>}
            {!isSolid&&draft.angles.length>0&&<div className="lektrus-geometry-givens">
              <strong>Величина угла</strong>
              <small>Введите градусы. На чертеже величина появится возле дуги угла.</small>
              {draft.angles.map((angle,i)=><div key={i} className="lektrus-geometry-given-grid">
                <label>Угол {i+1}, °
                  <input inputMode="decimal" placeholder="Например, 45" value={angle.label.replace(/°$/,"")}
                    onChange={e=>patch({angles:draft.angles.map((a,j)=>j===i?{...a,label:e.target.value.slice(0,30)}:a)})}/>
                </label>
                <button type="button" onClick={()=>{
                  const value=Number(angle.label.replace("°","").replace(",","."));
                  if(!(value>0&&value<180)){setGeometryError("Введите угол больше 0° и меньше 180°.");return}
                  const origin=draft.points[angle.vertex],start=draft.points[angle.a],end=draft.points[angle.b];
                  if(!origin||!start||!end)return;
                  const radians=(Math.atan2(start.y-origin.y,start.x-origin.x)+value*Math.PI/180);
                  const length=Math.max(2,Math.hypot(end.x-origin.x,end.y-origin.y));
                  patch({points:draft.points.map((p,j)=>j===angle.b?{...p,x:origin.x+length*Math.cos(radians),y:origin.y+length*Math.sin(radians)}:p)});
                  setGeometryError("");
                }}>Построить угол</button>
              </div>)}
              {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
            </div>}
            {!isSolid&&draft.segments.length>0&&draft.polygons.length===0&&draft.angles.length===0&&<div className="lektrus-geometry-givens">
              <strong>Обозначения отрезков и прямых</strong>
              {draft.segments.map((seg,i)=><label key={i}>Отрезок или прямая {i+1}
                <input placeholder="Длина или обозначение" value={seg.label} onChange={e=>patch({segments:draft.segments.map((v,j)=>j===i?{...v,label:e.target.value.slice(0,32)}:v)})}/>
              </label>)}
            </div>}
            {(!isSolid||draft.figureId==="sphere")&&draft.circles.length>0&&<div className="lektrus-geometry-givens">
              <strong>Радиусы окружностей</strong>
              <small>Изменяйте значение здесь. Радиус сразу меняется и подписывается на рисунке.</small>
              <div className="lektrus-geometry-given-grid">
                {draft.circles.map((circle,i)=>{
                  const center=draft.points[circle.center],edge=draft.points[circle.edge];
                  const saved=circle.label.match(/^r\s*=\s*(.*)$/i)?.[1];
                  const radius=saved??((draft.figureId==="circle"||draft.figureId==="sphere")?draft.givenSides[i]:undefined)??String(Math.hypot((edge?.x??3)-(center?.x??0),(edge?.y??0)-(center?.y??0)).toFixed(2));
                  return <label key={i}>r{i?i+1:""}
                    <input inputMode="decimal" maxLength={32} aria-label={"Радиус окружности "+(i+1)}
                      placeholder="Например, 3" value={radius}
                      onChange={e=>{
                        const value=e.target.value.slice(0,32),numeric=Number(value.replace(",","."));
                        const points=draft.points.map(p=>({...p}));
                        if(center&&edge&&value.trim()!==""&&Number.isFinite(numeric)&&numeric>0){
                          const theta=Math.atan2(edge.y-center.y,edge.x-center.x);
                          points[circle.edge]={...edge,x:center.x+numeric*Math.cos(theta),y:center.y+numeric*Math.sin(theta)};
                        }
                        patch({
                          circles:draft.circles.map((c,j)=>j===i?{...c,label:value?"r = "+value:""}:c),
                          points
                        });
                      }}/>
                  </label>;
                })}
              </div>
            </div>}
            {!isSolid&&rectangleFigure&&draft.polygons.some(p=>p.points.length===4)&&<div className="lektrus-geometry-givens">
              <strong>{draft.figureId==="square"?"Сторона квадрата":"Длина и ширина прямоугольника"}</strong>
              <small>Задайте длину и ширину для прямоугольной основы. Подписи можно изменить на вкладке «Точки».</small>
              <div className="lektrus-geometry-given-grid">
                {(draft.figureId==="square"?["Сторона"]:["Длина","Ширина"]).map((label,i)=><label key={label}>{label}
                  <input type="number" min="0.1" step="any" value={draft.givenSides[i]??"6"}
                    onChange={e=>{const v=e.target.value;patch({givenSides:draft.figureId==="square"?[v,v,v,v]:[v===undefined?"":i===0?v:draft.givenSides[0]??"6",i===1?v:draft.givenSides[1]??"6",i===0?v:draft.givenSides[0]??"6",i===1?v:draft.givenSides[1]??"6"]})}}/>
                </label>)}
              </div>
              <button type="button" onClick={()=>{
                const length=Number(draft.givenSides[0]??"6"),width=draft.figureId==="square"?length:Number(draft.givenSides[1]??"6");
                if(!Number.isFinite(length)||!Number.isFinite(width)||length<=0||width<=0){setGeometryError("Укажите положительные размеры.");return}
                const poly=draft.polygons.find(p=>p.points.length===4);
                if(!poly)return;
                const factor=7/Math.max(length,width);
                const coords=[[-length/2,-width/2],[length/2,-width/2],[length/2,width/2],[-length/2,width/2]];
                patch({points:draft.points.map((point,index)=>{
                  const k=poly.points.indexOf(index);return k<0?point:{...point,x:coords[k][0]*factor,y:coords[k][1]*factor};
                })});setGeometryError("");
              }}>Применить размеры</button>
              {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
            </div>}
            {isSolid&&!roundSolid&&draft.figureId!=="sphere"&&draft.segments.some(seg=>isStructuralSolidSegment(draft.figureId,seg))&&
              <div className="lektrus-geometry-givens lektrus-solid-edge-dimensions">
                <strong>Размеры рёбер</strong>
                <small>Впишите значение рядом с обозначением ребра. Оно сразу появится у ребра на чертеже и сохранится вместе с фигурой. Дополнительные элементы остаются в соседней вкладке.</small>
                <div className="lektrus-solid-edge-grid">
                  {draft.segments.map((segment,i)=>{
              if(segment.schoolGroupId)return null;
                    if(!isStructuralSolidSegment(draft.figureId,segment))return null;
                    const first=draft.points[segment.a]?.label||String.fromCharCode(65+segment.a%26);
                    const second=draft.points[segment.b]?.label||String.fromCharCode(65+segment.b%26);
                    const edgeName=first+second;
                    return <label key={i} className="lektrus-school-element-row lektrus-solid-edge-row">
                      <strong title={"Ребро "+edgeName}>{edgeName}</strong>
                      <input inputMode="decimal" maxLength={32} placeholder="Длина"
                        aria-label={"Размер ребра "+edgeName} value={segment.label}
                        onChange={event=>patch({segments:draft.segments.map((value,j)=>j===i?{...value,label:event.target.value}:value)})}/>
                    </label>;
                  })}
                </div>
              </div>}
            {isSolid&&!roundSolid&&draft.figureId!=="sphere"&&<div className="lektrus-geometry-givens">
              <strong>{draft.figureId==="cube"?"Ребро куба":"Длина, ширина и высота"}</strong>
              <small>Задайте пропорции объёмной фигуры; готовые формулы и ответы не выводятся.</small>
              <div className="lektrus-geometry-given-grid">
                {(draft.figureId==="cube"?["Ребро"]:["Длина","Ширина","Высота"]).map((label,i)=><label key={label}>{label}
                  <input type="number" min="0.1" step="any" inputMode="decimal" value={draft.givenSides[i]??"4"} onChange={e=>patch({givenSides:draft.figureId==="cube"?[e.target.value,e.target.value,e.target.value]:[0,1,2].map(j=>j===i?e.target.value:draft.givenSides[j]??"4")})}/>
                </label>)}
              </div>
              <button type="button" onClick={()=>{
                const dimensions=[0,1,2].map(i=>Number((draft.givenSides[i]??"4").replace(",",".")));
                if(dimensions.some(n=>!Number.isFinite(n)||n<=0)){setGeometryError("Все размеры должны быть положительными.");return}
                const [length,width,height]=draft.figureId==="cube"?[dimensions[0],dimensions[0],dimensions[0]]:dimensions;
                const max=Math.max(...dimensions);
                const lx=length/max*5,wy=width/max*2,h=height/max*6;
                const vertices=(draft.figureId==="cube"||draft.figureId==="rectangular-prism")?
                  [[-lx/2-wy/2,-h/2-wy/2],[lx/2-wy/2,-h/2-wy/2],[lx/2+wy/2,-h/2+wy/2],[-lx/2+wy/2,-h/2+wy/2],[-lx/2-wy/2,h/2-wy/2],[lx/2-wy/2,h/2-wy/2],[lx/2+wy/2,h/2+wy/2],[-lx/2+wy/2,h/2+wy/2]]:
                  draft.figureId==="prism"?
                  [[-lx/2,-h/2],[lx/2,-h/2],[0,-h/2+wy],[-lx/2+wy/2,h/2],[lx/2+wy/2,h/2],[wy/2,h/2+wy]]:
                  draft.figureId==="triangular-pyramid"?
                  [[-lx/2,-h/2],[lx/2,-h/2],[0,-h/2+wy],[0,h/2]]:
                  [[-lx/2,-h/2],[lx/2,-h/2],[lx/2+wy/2,-h/2+wy/2],[-lx/2+wy/2,-h/2+wy/2],[wy/4,h/2]];
                patch({points:draft.points.map((p,i)=>vertices[i]?{...p,x:vertices[i][0],y:vertices[i][1]}:p)});
                setGeometryError("");
              }}>Применить размеры</button>
              {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
            </div>}
            {roundSolid&&<div className="lektrus-geometry-givens">
              <strong>Радиус основания и высота</strong>
              <small>Задайте радиус и высоту, не редактируя точки окружностей.</small>
              <div className="lektrus-geometry-given-grid">
                {(["Радиус","Высота"] as const).map((label,i)=><label key={label}>{label}
                  <input type="number" min="0.1" step="any" inputMode="decimal" value={draft.givenSides[i]??(i===0?"3.2":"6")} onChange={e=>patch({givenSides:[0,1].map(j=>j===i?e.target.value:draft.givenSides[j]??(j===0?"3.2":"6"))})}/>
                </label>)}
              </div>
              <button type="button" onClick={()=>{
                const radius=Number((draft.givenSides[0]??"3.2").replace(",",".")),height=Number((draft.givenSides[1]??"6").replace(",","."));
                if(!Number.isFinite(radius)||!Number.isFinite(height)||radius<=0||height<=0){setGeometryError("Укажите положительные радиус и высоту.");return}
                const radiusView=4*radius/Math.max(radius,height),heightView=7*height/Math.max(radius,height);
                const arc=(cy:number)=>Array.from({length:17},(_,i)=>({x:Number((radiusView*Math.cos(2*Math.PI*i/16)).toFixed(5)),y:Number((cy+radiusView*.34*Math.sin(2*Math.PI*i/16)).toFixed(5)),label:""}));
                patch({points:[...arc(-heightView/2),...(draft.figureId==="cylinder"?arc(heightView/2):[{x:0,y:heightView/2,label:"S"}])]});
                setGeometryError("");
              }}>Применить размеры</button>
              {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
            </div>}
            {!isSolid&&draft.polygons.some(p=>p.points.length===3)?<>
              <div className="lektrus-geometry-givens">
                <strong>Дано в условии задачи</strong>
                <small>Значения указываются на рисунке. Автоматические ответы и вычисления не показываются.</small>
                {!["triangle-right","triangle-equilateral","triangle-isosceles"].includes(draft.figureId)&&<label>Способ построения
                  <select value={draft.triangleInputMode} onChange={e=>patch({triangleInputMode:e.target.value as "SSS"|"SAS"|"ASA"})}>
                    <option value="SSS">По трём сторонам (AB, BC, CA)</option>
                    <option value="SAS">По двум сторонам AB, CA и углу A</option>
                    <option value="ASA">По стороне AB и двум углам A, B</option>
                  </select>
                </label>}
                {draft.figureId==="triangle-right"&&<small>Прямой угол A = 90°. Введите катеты AB и AC.</small>}
                {draft.figureId==="triangle-equilateral"&&<small>Введите одну сторону. Остальные равны ей.</small>}
                {draft.figureId==="triangle-isosceles"&&<small>Введите основание AB и равную боковую сторону BC = CA.</small>}
                <div className="lektrus-geometry-given-grid">
                  {["AB","BC","CA"].map((side,i)=>{
                    const required=draft.figureId==="triangle-equilateral"?i===0:draft.figureId==="triangle-isosceles"?i<2:draft.figureId==="triangle-right"?i!==1:draft.triangleInputMode==="SSS"||i===0||draft.triangleInputMode==="SAS"&&i===2;
                    return required?<label key={side}>{side} <small>длина</small>
                      <input inputMode="decimal" placeholder="Например, 5" value={draft.givenSides[i]??""} onChange={e=>{const value=e.target.value.slice(0,32);const sides=draft.figureId==="triangle-equilateral"?[value,value,value]:[0,1,2].map(j=>j===i?value:draft.givenSides[j]??"");if(draft.figureId==="triangle-isosceles"&&i===1)sides[2]=value;patch({givenSides:sides})}}/>
                    </label>:null;
                  })}
                  {["∠A","∠B","∠C"].map((angle,i)=>{
                    const required=["triangle-right","triangle-isosceles","triangle-equilateral"].includes(draft.figureId)?false:draft.triangleInputMode==="SAS"&&i===0||draft.triangleInputMode==="ASA"&&i<2;
                    return required?<label key={angle}>{angle} <small>градусы</small>
                      <input inputMode="decimal" placeholder="Например, 60" value={draft.givenAngles[i]??""} onChange={e=>patch({givenAngles:[0,1,2].map(j=>j===i?e.target.value.slice(0,32):draft.givenAngles[j]??"")})}/>
                    </label>:null;
                  })}
                </div>
                <details className="lektrus-geometry-extra-labels">
                  <summary>Остальные подписи для условия задачи</summary>
                  <small>Необязательные значения подписываются на чертеже, но не используются для построения.</small>
                  <div className="lektrus-geometry-given-grid">
                    {["AB","BC","CA"].map((side,i)=><label key={side}>{side}
                      <input inputMode="decimal" placeholder="Подпись стороны" value={draft.givenSides[i]??""} onChange={e=>patch({givenSides:[0,1,2].map(j=>j===i?e.target.value.slice(0,32):draft.givenSides[j]??"")})}/>
                    </label>)}
                    {["∠A","∠B","∠C"].map((angle,i)=><label key={angle}>{angle}
                      <input inputMode="decimal" placeholder="Подпись угла" value={draft.givenAngles[i]??""} onChange={e=>patch({givenAngles:[0,1,2].map(j=>j===i?e.target.value.slice(0,32):draft.givenAngles[j]??"")})}/>
                    </label>)}
                  </div>
                </details>
                <button type="button" onClick={()=>{
                  const parse=(text:string)=>{const n=Number(text.replace(",",".").trim());return text.trim()!==""&&Number.isFinite(n)&&n>0?n:NaN};
                  const ab=parse(draft.givenSides[0]??""),bc=parse(draft.givenSides[1]??""),ca=parse(draft.givenSides[2]??"");
                  let ax=0,ay=0,bx=0,by=0,cx=0,cy=0;
                  if(draft.triangleInputMode==="SSS"){
                    if(![ab,bc,ca].every(Number.isFinite)||ab+bc<=ca||ab+ca<=bc||bc+ca<=ab){setGeometryError("Укажите три положительные стороны, удовлетворяющие неравенству треугольника.");return}
                    bx=ab;cx=(ab*ab+ca*ca-bc*bc)/(2*ab);cy=Math.sqrt(Math.max(0,ca*ca-cx*cx));
                  }else if(draft.triangleInputMode==="SAS"){
                    const degrees=parse(draft.givenAngles[0]??"");
                    if(!Number.isFinite(ab)||!Number.isFinite(ca)||!Number.isFinite(degrees)||degrees>=180){setGeometryError("Для построения укажите AB, CA и угол A от 0° до 180°.");return}
                    bx=ab;cx=ca*Math.cos(degrees*Math.PI/180);cy=ca*Math.sin(degrees*Math.PI/180);
                  }else{
                    const angleA=parse(draft.givenAngles[0]??""),angleB=parse(draft.givenAngles[1]??"");
                    if(!Number.isFinite(ab)||!Number.isFinite(angleA)||!Number.isFinite(angleB)||angleA+angleB>=180){
                      setGeometryError("Для построения укажите сторону AB и два положительных угла A и B, сумма которых меньше 180°.");return;
                    }
                    const a=angleA*Math.PI/180,b=angleB*Math.PI/180,c=Math.PI-a-b;
                    const ac=ab*Math.sin(b)/Math.sin(c);
                    bx=ab;cx=ac*Math.cos(a);cy=ac*Math.sin(a);
                  }
                  const triangle=draft.polygons.find(p=>p.points.length===3);
                  if(!triangle){setGeometryError("Сначала выберите шаблон треугольника.");return}
                  const max=Math.max(ab,Number.isFinite(ca)?ca:0,Math.abs(cx),Math.abs(cy),1),factor=5/max;
                  const coords=[{x:ax,y:ay},{x:bx*factor,y:by},{x:cx*factor,y:cy*factor}];
                  patch({points:draft.points.map((p,i)=>{const k=triangle.points.indexOf(i);return k<0?p:{...p,...coords[k]}})});
                  setGeometryError("");
                }}>Построить по заданным значениям</button>
                {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
              </div>


            </>:!roundSolid&&<div className="lektrus-graph-empty">{isSolid?"Габариты проекции настраиваются перемещением вершин в предпросмотре или на вкладке «Точки».":"Построение по заданным сторонам и углам доступно для треугольника. Выберите его во вкладке «Фигура»."}</div>}
          </div>}
          {tab==="connect"&&mode==="geometry"&&!isSolid&&<div className="lektrus-graph-section lektrus-point-link-builder">
            <div className="lektrus-link-topbar">
              <button type="button" className="lektrus-link-back" onClick={()=>{resetLinkSelection();setTab("points");}}>← К точкам</button>
              <strong>Соединить точки</strong>
            </div>
            <label className="lektrus-link-kind-picker"><span>Построить</span>
              <select aria-label="Выберите построение" value={linkKind} onChange={e=>{
                resetLinkSelection();setLinkKind(e.target.value as ExistingPointTool);setCanvasTool(e.target.value as ExistingPointTool);
              }}>{existingPointTools.map(tool=><option value={tool.id} key={tool.id}>{tool.label}</option>)}</select>
            </label>
            <small>Коснитесь готовой точки или свободного места на рисунке, чтобы создать новую вершину и сразу включить её в построение.</small>
            <div className="lektrus-link-instructions" role="status">
              {linkKind==="polygon"?"Последовательно укажите вершины многоугольника. Завершите нажатием на первую вершину или кнопкой ниже.":
               linkKind==="angle"?"Выберите точку первой стороны, затем вершину угла, затем точку второй стороны.":
               linkKind==="measure"?"Выберите две точки для длины, три для угла (вершина вторая), три или более для периметра и площади. Выравнивание меняет только выбранную вершину.":
               linkKind==="circle"?"Выберите центр окружности, затем точку на окружности.":
               linkKind==="ray"?"Сначала начало луча, затем точку, задающую направление.":
               linkKind==="midpoint"?"Выберите две вершины: между ними появится обозначенная середина.":
               "Выберите две точки. Они останутся на своих местах."}
            </div>
            <div className="lektrus-link-selected" aria-live="polite">
              <strong>Выбрано: {linkPoints.length}</strong>
              <span>{linkPoints.map(i=>draft.points[i]?.label||`Точка ${i+1}`).join(" → ")||"Нажмите первую вершину"}</span>
            </div>
            <div className="lektrus-link-vertex-list" role="group" aria-label="Выбор существующих точек">
              {draft.points.map((point,index)=><button type="button" key={index}
                className={linkPoints.includes(index)?"is-selected":""}
                aria-pressed={linkPoints.includes(index)}
                aria-label={`Выбрать точку ${point.label||index+1}`}
                onClick={()=>pickLinkPoint(index)}>
                <strong>{point.label||`№${index+1}`}</strong>
                <small>{Number(point.x.toFixed(2))}; {Number(point.y.toFixed(2))}</small>
              </button>)}
            </div>
            {linkKind==="measure"&&linkPoints.length>=2&&<div className="lektrus-precision-panel">
              <strong>Точные измерения</strong>
              <small>Значения рассчитываются по координатам в условных единицах и изменяются при перемещении точек.</small>
              <div className="lektrus-precision-values">
                <span>Расстояние: <b>{formatGeometryMetric(geometryDistance(draft.points[linkPoints[0]],draft.points[linkPoints[1]]))} ед.</b></span>
                <span>ΔX: <b>{formatGeometryMetric(draft.points[linkPoints[1]].x-draft.points[linkPoints[0]].x)}</b></span>
                <span>ΔY: <b>{formatGeometryMetric(draft.points[linkPoints[1]].y-draft.points[linkPoints[0]].y)}</b></span>
                {linkPoints.length>=3&&<span>Угол при второй точке: <b>{formatGeometryMetric(geometryAngle(draft.points[linkPoints[0]],draft.points[linkPoints[1]],draft.points[linkPoints[2]])??NaN)}°</b></span>}
                {linkPoints.length>=3&&(()=>{
                  const result=geometryPolygonMetrics(linkPoints.map(i=>draft.points[i]));
                  return result?<><span>Периметр выбранного контура: <b>{formatGeometryMetric(result.perimeter)} ед.</b></span>
                    <span>Площадь: <b>{formatGeometryMetric(result.area)} ед.²</b></span></>:null;
                })()}
              </div>
              <strong>Точное построение</strong>
              <small>Разовое выравнивание: первая точка остаётся неподвижной, вторая перемещается. Для угла перемещается третья точка. Построения, использующие эти вершины, перестраиваются вместе с ними.</small>
              <div className="lektrus-precision-actions">
                <button type="button" disabled={linkPoints.length!==2} onClick={()=>adjustGeometry("horizontal")}>Горизонтально</button>
                <button type="button" disabled={linkPoints.length!==2} onClick={()=>adjustGeometry("vertical")}>Вертикально</button>
              </div>
              <label className="lektrus-precision-target"><span>{linkPoints.length===3?"Точный угол, °":"Точная длина, ед."}</span>
                <input type="text" inputMode="decimal" aria-label="Целевое значение размера" value={precisionValue}
                  onChange={e=>setPrecisionValue(e.target.value.slice(0,24))} placeholder={linkPoints.length===3?"90":"5"}/>
                <button type="button" disabled={linkPoints.length!==2&&linkPoints.length!==3}
                  onClick={()=>adjustGeometry(linkPoints.length===3?"angle":"distance",Number(precisionValue.replace(",",".")))}>
                  Применить
                </button>
              </label>
              {linkPoints.length===2&&<details className="lektrus-constraint-options">
                <summary>Закрепить расположение</summary>
                <small>Первая точка опорная, вторая зависимая. Можно закрепить горизонталь, вертикаль или расстояние. Любую связь можно снять.</small>
                <div className="lektrus-precision-actions">
                  <button type="button" onClick={()=>lockConstraint("horizontal")}>Закрепить горизонталь</button>
                  <button type="button" onClick={()=>lockConstraint("vertical")}>Закрепить вертикаль</button>
                  <button type="button" onClick={()=>lockConstraint("distance")}>Закрепить длину</button>
                </div>
              </details>}
              {linkPoints.length===3&&<div className="lektrus-precision-actions">
                <button type="button" onClick={()=>adjustGeometry("angle",90)}>Прямой угол 90°</button>
                <button type="button" onClick={()=>adjustGeometry("angle",60)}>Угол 60°</button>
              </div>}
            </div>}
            {draft.points.length<2&&<small>Пока недостаточно точек. Добавьте их во вкладке «Точки».</small>}
            {draft.constraints.length>0&&<details className="lektrus-constraint-list">
              <summary>Закреплённые связи ({draft.constraints.length})</summary>
              {draft.constraints.map((constraint,i)=><div className="lektrus-constraint-item" key={i}>
                <span>{draft.points[constraint.a]?.label||"№"+(constraint.a+1)} → {draft.points[constraint.b]?.label||"№"+(constraint.b+1)} · {constraint.kind==="horizontal"?"горизонтально":constraint.kind==="vertical"?"вертикально":"длина "+formatGeometryMetric(constraint.value??0)}</span>
                <button type="button" aria-label={"Снять связь "+(i+1)} onClick={()=>onChange(forgetGeometryConstraint(draft,i))}>Снять</button>
              </div>)}
            </details>}
            <div className="lektrus-link-actions">
              <button type="button" disabled={!historyRef.current.past.length} onClick={undoDraft}>↶ Назад</button>
              <button type="button" disabled={!linkPoints.length} onClick={resetLinkSelection}>Очистить выбор</button>
              {linkKind==="polygon"&&<button type="button" className="lektrus-link-finish"
                disabled={linkPoints.length<3} onClick={()=>finishLink(linkPoints)}>Замкнуть фигуру</button>}
            </div>
            {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
          </div>}
          {mode!=="geometry"&&draft.purpose==="coordinates"&&tab==="range"&&<CoordinateRangePanel range={draft} labelStep={draft.axisLabelStep} onApply={(range,axisLabelStep)=>{
            const source=historyRef.current.current;
            const size=planeSizeForRange(source,{width:source.boardWidth??520,height:source.boardHeight??312},range);
            onChange({...source,...range,axisLabelStep,boardWidth:size.width,boardHeight:size.height});
          }}/>}
          {tab==="points"&&<div className="lektrus-graph-section">
            {mode==="geometry"&&!isSolid&&draft.figureId!=="ray"&&<div className="lektrus-point-quick-actions">
              <button type="button" onClick={()=>{setTab("connect");setCanvasTool(linkKind);setLinkPoints([]);setGeometryError("");}}>
                Соединить или измерить точки →
              </button>
              <label><input type="checkbox" checked={draft.magneticSnap}
                onChange={e=>patch({magneticSnap:e.target.checked})}/> Магнитное выравнивание</label>
            </div>}
            {draft.figureId==="free"&&<div className="lektrus-school-point-builder">
              <strong>Свободное построение</strong>
              <small>Коснитесь рисунка для добавления точек, первую вершину нажмите для замыкания. «Новая линия» начинает отдельный контур без соединения с предыдущим.</small>
              <div className="lektrus-free-build-status" role="status">
                <span className={closeFreeSketch(draft)!==draft?"is-ready":""}>{closeFreeSketch(draft)!==draft?"● Можно замкнуть":draft.points.length>0&&draft.points.length===(draft.freePathStart??0)?"● Новая линия готова":"● Ставьте точки по порядку"}</span>
                <span>{draft.points.length} точек · {draft.polygons.length} фигур</span>
              </div>
              {freeSketchClosingIndex(draft)!==null&&closeFreeSketch(draft)===draft&&
                <small role="alert" className="lektrus-geometry-error">Контур пересекает сам себя или имеет нулевую площадь. Исправьте положение вершин.</small>}
              <div className="lektrus-graph-construct-actions">
                <button type="button" onClick={addPoint} disabled={draft.points.length>=40}>+ Точка</button>
                <button type="button" disabled={!historyRef.current.past.length} onClick={undoDraft} title="Отменить последнее изменение всего чертежа">↶ Назад</button>
                <button type="button" className="lektrus-free-close-action" disabled={closeFreeSketch(draft)===draft}
                  onClick={()=>onChange(closeFreeSketch(draft))}>Замкнуть с первой точкой</button>
                <button type="button" disabled={draft.points.length<1||draft.points.length<=(draft.freePathStart??0)}
                  onClick={()=>patch({freePathStart:draft.points.length})} title="Следующая точка начнёт отдельную линию без соединения с предыдущей">Новая линия</button>
              </div>
            </div>}
            {mode==="geometry"&&!isSolid&&<details className="lektrus-geometry-viewport-settings">
              <summary>Масштаб и диапазон координат</summary>
              <small>Расширяйте область для больших чертежей. Координаты существующих точек не изменяются.</small>
              <div className="lektrus-geometry-range-presets">
                {[10,20,50,100].map(half=><button key={half} type="button" onClick={()=>{
                  const cx=(draft.xMin+draft.xMax)/2,cy=(draft.yMin+draft.yMax)/2;
                  patch({xMin:cx-half,xMax:cx+half,yMin:cy-half*.6,yMax:cy+half*.6});
                }}>±{half}</button>)}
                <button type="button" onClick={fitViewport}>Вписать все точки</button>
              </div>
              <div className="lektrus-geometry-range-inputs">
                {([["X от","xMin"],["X до","xMax"],["Y от","yMin"],["Y до","yMax"]] as const).map(([label,key])=>
                  <label key={key}>{label}
                    <input type="number" step="any" key={key+":"+draft[key]} defaultValue={draft[key]}
                      onBlur={event=>{
                        const value=Number(event.target.value);
                        if(event.target.value.trim()!==""&&Number.isFinite(value)){
                          setAxisBoundary(key,value);
                        }else event.target.value=String(draft[key]);
                      }}
                      onKeyDown={event=>{if(event.key==="Enter")event.currentTarget.blur()}}/>
                  </label>)}
              </div>
            </details>}
            <div className="lektrus-graph-section-head"><strong>Точки чертежа</strong>{draft.figureId!=="free"&&<button type="button" disabled={draft.figureId==="ray"||isSolid||draft.purpose==="unit-circle"||draft.points.length>=40} onClick={addPoint}>+ Точка</button>}</div>
            <small>{draft.purpose==="unit-circle"?
              "Контрольные точки единичной окружности фиксированы. Угол можно задать во вкладке «Построить» или переместить радиус.":
              draft.figureId==="free"?"Здесь можно менять названия вершин и точные координаты. Для обычного построения достаточно нажимать на рисунок.":"Точки можно перемещать прямо на рисунке. На мобильном для точного положения используйте поля X и Y."}</small>
            {draft.figureId==="ray"&&<small>У луча только одна начальная точка. Чтобы повернуть луч, захватите линию на чертеже и перетащите в нужном направлении.</small>}
            {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}
            {draft.points.length===0&&<p className="lektrus-graph-empty">Пока нет точек. Добавьте первую.</p>}
            {draft.points.map((p,i)=>draft.figureId==="ray"&&i===1?null:<div className="lektrus-graph-point-row" key={i}>
              <input aria-label={"Подпись точки "+(i+1)} maxLength={24}
                value={draft.purpose==="unit-circle"&&i>0?(i===5?formatPiRadians(Math.atan2(p.y,p.x)):p.label):draft.purpose==="number-line"?"":p.label}
                placeholder={draft.purpose==="geometry"?"A, B, C…":"Без подписи"} disabled={draft.purpose==="unit-circle"||draft.purpose==="number-line"}
                onChange={e=>{setGeometryError("");editPoint(i,{label:e.target.value})}}
                 onBlur={e=>{if(draft.purpose==="geometry"&&isGeometryLabelInUse(draft.points,e.target.value,i)){
                   editPoint(i,{label:nextGeometryPointLabel(draft.points)});
                   setGeometryError("Подписи точек должны быть уникальными. Повторяющееся имя заменено свободной буквой.");
                 }}}/>
              <input aria-label={"X точки "+(i+1)} disabled={draft.purpose==="unit-circle"} type="number" inputMode="decimal" step=".25" value={p.x} onChange={e=>editPoint(i,{x:finiteNumber(e.target.value,p.x)})}/>
              <input aria-label={"Y точки "+(i+1)} title={draft.purpose==="number-line"?"На числовой прямой все точки имеют Y = 0":undefined} disabled={draft.purpose==="number-line"||draft.purpose==="unit-circle"} type="number" inputMode="decimal" step=".25" value={draft.purpose==="number-line"?0:p.y} onChange={e=>editPoint(i,{y:finiteNumber(e.target.value,p.y)})}/>
              <LektrusColorPicker userId={userId} label="" compact value={p.color??"#111111"} onChange={color=>editPoint(i,{color})}/>
              <button type="button" disabled={draft.figureId==="ray"||isSolid||draft.purpose==="unit-circle"} aria-label={"Удалить точку "+(i+1)} title="Удалить точку и связанные с ней построения" onClick={()=>onChange(removeGraphPoint(draft,i))}><LektrusGeometryToolIcon name="trash" size={17}/></button>
            </div>)}
            {draft.purpose==="number-line"&&<p className="lektrus-graph-note">Точки на числовой прямой обозначают числа. Соедините две точки, чтобы показать промежуток. Положение точек можно менять в предпросмотре.</p>}
            {draft.figureId!=="free"&&<label className="lektrus-graph-check"><input type="checkbox" disabled={definitionLocked} checked={draft.connectPoints} onChange={e=>patch({connectPoints:e.target.checked})}/> Соединять все точки по порядку</label>}
            <label className="lektrus-graph-check"><input type="checkbox" disabled={definitionLocked} checked={draft.projections} onChange={e=>patch({projections:e.target.checked})}/> Строить проекции точек на оси</label>
          </div>}
          {mode==="geometry"&&tab==="geometry"&&<div className="lektrus-graph-section">
            <strong>Дополнительные элементы</strong><small>Добавьте вспомогательные фигуры и линии. Длины рёбер и углы задаются во вкладке «Размеры».</small>
            {schoolGroups.length>0&&<div className="lektrus-school-construction-list">
              <strong>Добавленные школьные построения</strong>
              <small>Каждое построение можно удалить целиком, вместе с его собственными опорными точками.</small>
              {schoolGroups.map(group=><div key={group.id} className="lektrus-school-construction-row">
                <span>{group.label}</span>
                <button type="button" aria-label={"Удалить построение "+group.label}
                  onClick={()=>deleteSchoolGroup(group.id)}>Удалить</button>
              </div>)}
            </div>}

            {draft.figureId==="parallel"&&<div className="lektrus-graph-construction lektrus-parallel-construction">
              <strong>Параллельные прямые и секущая</strong>
              <small>Здесь можно показать признаки и свойства параллельных прямых: соответственные, накрест лежащие, односторонние, вертикальные и смежные углы. Числовые ответы не рассчитываются.</small>
              {!hasTransversal?<button type="button" onClick={()=>{
                if(draft.points.length>38)return;
                const n=draft.points.length;
                patch({points:[...draft.points,{x:-2,y:-4,label:""},{x:2,y:4,label:""}],
                  segments:[...draft.segments,{a:n,b:n+1,kind:"line",label:"c",measure:false}],
                  parallelMarks:["corresponding"]});
              }}>+ Добавить секущую</button>:<>
                <label className="lektrus-graph-field"><span>Показать пару углов</span>
                  <select value={draft.parallelMarks[0]??""} onChange={e=>patch({parallelMarks:e.target.value?[e.target.value as NonNullable<GraphDraft["parallelMarks"]>[number]]:[]})}>
                    <option value="">Без выделения углов</option>
                    <option value="corresponding">Соответственные</option>
                    <option value="alternate-interior">Накрест лежащие внутренние</option>
                    <option value="alternate-exterior">Накрест лежащие внешние</option>
                    <option value="same-side-interior">Односторонние внутренние</option>
                    <option value="vertical">Вертикальные</option>
                    <option value="adjacent">Смежные</option>
                  </select>
                </label>
                <div className="lektrus-geometry-given-grid">
                  {[0,1].map(i=><label key={i}>Угол {i+1}, °
                    <input inputMode="decimal" placeholder="Можно оставить пустым" maxLength={24}
                      value={draft.givenAngles[i]??""} onChange={e=>patch({givenAngles:[0,1].map(j=>j===i?e.target.value:draft.givenAngles[j]??"")})}/>
                  </label>)}
                </div>
                <div className="lektrus-graph-construct-actions">
                  <button type="button" disabled={draft.points.length>37} onClick={()=>{
                    const a=draft.points[0],b=draft.points[1],c=draft.points[2],d=draft.points[3];
                    if(!a||!b||!c||!d)return;
                    const vx=b.x-a.x,vy=b.y-a.y,len=vx*vx+vy*vy;
                    if(len<.001)return;
                    const top={x:(c.x+d.x)/2,y:(c.y+d.y)/2},t=((top.x-a.x)*vx+(top.y-a.y)*vy)/len;
                    const foot={x:a.x+vx*t,y:a.y+vy*t},n=draft.points.length;
                    const first={...top,label:availableGeometryLabel(draft.points,"H₁")};
                    const second={...foot,label:availableGeometryLabel([...draft.points,first],"H")};
                    patch({points:[...draft.points,first,second],
                      segments:[...draft.segments,{a:n,b:n+1,kind:"segment",label:"h",measure:false}],
                      angles:[...draft.angles,{a:0,vertex:n+1,b:n,label:"90°"}]});
                  }}>+ Перпендикуляр между прямыми</button>
                  <button type="button" disabled={draft.points.length>37} onClick={()=>{
                    const a=draft.points[0],b=draft.points[1],c=transversal?draft.points[transversal.a]:undefined,d=transversal?draft.points[transversal.b]:undefined;
                    if(!a||!b||!c||!d)return;
                    const u={x:b.x-a.x,y:b.y-a.y},v={x:d.x-c.x,y:d.y-c.y};
                    const det=u.x*v.y-u.y*v.x;if(Math.abs(det)<.001){setGeometryError("Секущая должна пересекать параллельные прямые.");return}
                    const delta={x:c.x-a.x,y:c.y-a.y};
                    const factor=(delta.x*v.y-delta.y*v.x)/det;
                    const center={x:a.x+factor*u.x,y:a.y+factor*u.y};
                    const su=Math.hypot(u.x,u.y),sv=Math.hypot(v.x,v.y);if(su<.001||sv<.001)return;
                    let dx=u.x/su+v.x/sv,dy=u.y/su+v.y/sv;
                    const length=Math.hypot(dx,dy);if(length<.001){dx=-u.y/su;dy=u.x/su}
                    else {dx/=length;dy/=length}
                    const n=draft.points.length;
                    const first={...center,label:availableGeometryLabel(draft.points,"O")};
                    const second={x:center.x+dx*3,y:center.y+dy*3,label:availableGeometryLabel([...draft.points,first],"K")};
                    patch({points:[...draft.points,first,second],
                      segments:[...draft.segments,{a:n,b:n+1,kind:"ray",label:"",measure:false}]});
                    setGeometryError("");
                  }}>+ Биссектриса угла при секущей</button>
                </div>
                <button type="button" onClick={()=>{
                  if(!transversal)return;
                  const sorted=[transversal.a,transversal.b].sort((a,b)=>b-a);
                  const cleaned=sorted.reduce((state,index)=>removeGraphPoint(state,index),draft);
                  onChange({...cleaned,parallelMarks:[],givenAngles:[]});
                }}>Убрать секущую</button>
              </>}
            </div>}
            <details className="lektrus-school-free-constructions">
              <summary>Свободные дополнительные фигуры и линии</summary>
              <small>Добавляют отдельные объекты. Школьные связанные построения выбирайте выше.</small>
              <div className="lektrus-graph-construct-actions">
                <button type="button" disabled={draft.points.length>34} onClick={()=>addConstruction("circle")}>+ Окружность</button>
                <button type="button" disabled={draft.points.length>34} onClick={()=>addConstruction("polygon")}>+ Треугольник</button>
                <button type="button" disabled={draft.points.length>34} onClick={()=>addConstruction("segment")}>+ Отрезок</button>
                <button type="button" disabled={draft.points.length>34} onClick={()=>addConstruction("angle")}>+ Угол</button>
              </div>
            </details>
            {!isSolid&&draft.polygons.length>0&&<div className="lektrus-graph-construction lektrus-school-related">
              <strong>Окружность и многоугольник</strong>
              <small>Построения выполняются точно по вершинам и сторонам. Не каждый четырёхугольник допускает вписанную или описанную окружность.</small>
              <div className="lektrus-graph-construct-actions">
                <button type="button" onClick={()=>createSchool("incircle")}>+ Вписанная окружность</button>
                <button type="button" onClick={()=>createSchool("circumcircle")}>+ Описанная окружность</button>
                <button type="button" onClick={()=>createSchool("incenter")}>+ Центр вписанной окружности</button>
                <button type="button" onClick={()=>createSchool("circumcenter")}>+ Центр описанной окружности</button>
              </div>
            </div>}
            {!isSolid&&draft.polygons.length>0&&<div className="lektrus-graph-construction lektrus-school-related">
              <strong>Линии и замечательные точки</strong>
              <div className="lektrus-graph-construct-actions">
                {draft.polygons.some(p=>p.points.length>=4)&&
                  <button type="button" onClick={()=>createSchool("diagonals")}>+ Все диагонали</button>}
                {draft.figureId.startsWith("trapezoid")&&
                  <button type="button" onClick={()=>createSchool("trapezoid-midline")}>+ Средняя линия трапеции</button>}
                {draft.polygons.some(p=>p.points.length===3)&&<>
                  <button type="button" onClick={()=>createSchool("triangle-midline")}>+ Средняя линия треугольника</button>
                  <button type="button" onClick={()=>createSchool("triangle-medians")}>+ Три медианы</button>
                  <button type="button" onClick={()=>createSchool("triangle-altitudes")}>+ Три высоты</button>
                  <button type="button" onClick={()=>createSchool("triangle-bisectors")}>+ Три биссектрисы</button>
                  <button type="button" onClick={()=>createSchool("centroid")}>+ Центр тяжести (пересечение медиан)</button>
                  <button type="button" onClick={()=>createSchool("orthocenter")}>+ Ортоцентр (пересечение высот)</button>
                </>}
                <button type="button" onClick={()=>addSchoolElement("midpoint")}>+ Середина стороны</button>
                <button type="button" onClick={()=>addSchoolElement("perpendicular-bisector")}>+ Серединный перпендикуляр</button>
              </div>
            </div>}
            {!isSolid&&draft.circles.length>0&&<div className="lektrus-graph-construction lektrus-school-related">
              <strong>Вписанные и описанные многоугольники</strong>
              <small>Вписанный многоугольник имеет вершины на окружности, описанный касается её всеми сторонами.</small>
              <div className="lektrus-school-regular-controls">
                <label className="lektrus-school-side-count"><span>Число сторон</span>
                  <select aria-label="Число сторон многоугольника" value={regularSides}
                    onChange={e=>setRegularSides(Number(e.target.value) as 3|4|5|6|8)}>
                    {[3,4,5,6,8].map(n=><option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <div className="lektrus-graph-construct-actions">
                  <button type="button" onClick={()=>createSchool("inscribed-polygon",regularSides)}>+ Вписанный многоугольник</button>
                  <button type="button" onClick={()=>createSchool("circumscribed-polygon",regularSides)}>+ Описанный многоугольник</button>
                </div>
              </div>
            </div>}
            {!isSolid&&draft.circles.length>0&&<div className="lektrus-graph-construction lektrus-school-related">
              <strong>Хорды, касательные и углы окружности</strong>
              <div className="lektrus-graph-construct-actions">
                {([
                  ["radius","Радиус"],["diameter","Диаметр"],["chord","Хорда"],
                  ["tangent","Касательная"],["secant","Секущая"],
                  ["two-tangents","Две касательные из точки"],
                  ["central-angle","Центральный угол"],["inscribed-angle","Вписанный угол"]
                ] as const).map(([kind,label])=>
                  <button key={kind} type="button" onClick={()=>createSchool(kind)}>+ {label}</button>)}
              </div>
            </div>}
            {roundSolid&&<div className="lektrus-graph-construction"><strong>Элементы тела вращения</strong>
              <button type="button" onClick={()=>addSchoolElement("axis")}>+ Ось симметрии</button>
            </div>}
            {geometryError&&<small role="alert" className="lektrus-geometry-error">{geometryError}</small>}

            {draft.polygons.some(p=>p.points.length===3)&&<div className="lektrus-graph-construction">
              <strong>Медиана, высота и биссектриса</strong>
              <label className="lektrus-graph-field">Вершина построений
                <select value={draft.triangleVertex} onChange={e=>patch({triangleVertex:Number(e.target.value) as 0|1|2})}>
                  {draft.polygons.find(p=>p.points.length===3)?.points.map((pointIndex,index)=>
                    <option key={index} value={index}>{draft.points[pointIndex]?.label||["A","B","C"][index]}</option>)}
                </select>
              </label>


              <small>Построения автоматически перестраиваются при движении вершин первого треугольника.</small>
              {([{id:"median",label:"Медиана"},{id:"altitude",label:"Высота"},{id:"bisector",label:"Биссектриса"}] as const).map(option=>
                <label key={option.id} className="lektrus-graph-check"><input type="checkbox" checked={draft.triangleLines.includes(option.id)}
                  onChange={e=>patch({triangleLines:e.target.checked?[...draft.triangleLines,option.id]:draft.triangleLines.filter(v=>v!==option.id)})}/>{option.label} из выбранной вершины</label>)}
            </div>}

            {draft.circles.map((c,i)=>{
              if(c.schoolGroupId)return null;
              if(draft.figureId==="sphere"&&i===0)return null;
              const name=draft.points[c.center]?.label||"O";
              return <div className="lektrus-graph-construction lektrus-school-element" key={"circle"+i}>
                <div className="lektrus-school-element-row">
                  <strong title="Дополнительная окружность">Окружность {name}</strong>
                  <span className="lektrus-school-readonly-note">Радиус во вкладке «Размеры»</span>
                  <button type="button" className="lektrus-school-element-delete"
                    aria-label={"Удалить окружность "+(i+1)} onClick={()=>deleteConstruction("circle",i)}>Удалить</button>
                </div>
              </div>;
            })}
            {draft.polygons.map((polygon,i)=>{
              if(polygon.schoolGroupId)return null;
              const label=polygon.points.map(index=>draft.points[index]?.label||"").join("")||"Фигура";
              return <div className="lektrus-graph-construction lektrus-school-element" key={"polygon"+i}>
                <div className="lektrus-school-element-row">
                  <strong title="Вершины фигуры">{label}</strong>
                  <input aria-label={"Название фигуры "+label} placeholder="Подпись фигуры (необязательно)" maxLength={40}
                    value={polygon.label} onChange={e=>patch({polygons:draft.polygons.map((p,j)=>j===i?{...p,label:e.target.value}:p)})}/>
                  <button type="button" className="lektrus-school-element-delete" aria-label={"Удалить фигуру "+label} onClick={()=>deleteConstruction("polygon",i)}>Удалить</button>
                </div>
                <label className="lektrus-auto-metric-option"><input type="checkbox" checked={polygon.showMetrics===true}
                  onChange={e=>patch({polygons:draft.polygons.map((v,j)=>j===i?{...v,showMetrics:e.target.checked}:v)})}/>
                  Показывать вычисленные площадь и периметр
                </label>
              </div>;
            })}
            {draft.segments.map((segment,i)=>{
              if(isSolid&&isStructuralSolidSegment(draft.figureId,segment))return null;
              const pointA=draft.points[segment.a],pointB=draft.points[segment.b];
              const label=(pointA?.label||String.fromCharCode(65+segment.a%26))+(pointB?.label||String.fromCharCode(65+segment.b%26));
              return <div className="lektrus-graph-construction lektrus-school-element" key={"segment"+i}>
                <div className="lektrus-school-element-row">
                  <strong title={segment.kind==="segment"?"Отрезок":segment.kind==="ray"?"Луч":"Прямая"}>{label}</strong>
                  <input aria-label={"Длина или обозначение "+label} placeholder={segment.kind==="segment"?"Длина":"Подпись"}
                    maxLength={32} value={segment.label} onChange={e=>patch({segments:draft.segments.map((v,j)=>j===i?{...v,label:e.target.value}:v)})}/>
                  <button type="button" className="lektrus-school-element-delete" aria-label={"Удалить линию "+label} onClick={()=>deleteConstruction("segment",i)}>Удалить</button>
                </div>
                {segment.kind==="segment"&&<label className="lektrus-auto-metric-option">
                  <input type="checkbox" checked={segment.measure===true}
                    onChange={e=>patch({segments:draft.segments.map((v,j)=>j===i?{...v,measure:e.target.checked}:v)})}/>
                  Показывать вычисленную длину (ед.)
                </label>}
              </div>;
            })}
            {draft.midpoints.map((midpoint,i)=>midpoint.schoolGroupId?null:<div className="lektrus-graph-construction lektrus-school-element" key={"midpoint"+i}>
              <div className="lektrus-school-element-row">
                <strong>Середина</strong>
                <input aria-label={"Подпись середины "+(i+1)} placeholder="Название" maxLength={24} value={midpoint.label}
                  onChange={e=>patch({midpoints:draft.midpoints.map((v,j)=>j===i?{...v,label:e.target.value}:v)})}/>
                <button type="button" className="lektrus-school-element-delete" onClick={()=>deleteConstruction("midpoint",i)}>Удалить</button>
              </div>
            </div>)}
            {draft.angles.map((angle,i)=>{
              if(angle.schoolGroupId)return null;
              const a=draft.points[angle.a]?.label||"A",v=draft.points[angle.vertex]?.label||"O",b=draft.points[angle.b]?.label||"B";
              const name="∠"+a+v+b;
              return <div className="lektrus-graph-construction lektrus-school-element" key={"angle"+i}>
                <div className="lektrus-school-element-row">
                  <strong title="Величина угла">{name}</strong>
                  <input aria-label={"Величина угла "+name} placeholder="Градусы" inputMode="decimal"
                    maxLength={30} value={angle.label.replace(/°$/,"")}
                    onChange={e=>patch({angles:draft.angles.map((v,j)=>j===i?{...v,label:e.target.value}:v)})}/>
                  <span aria-hidden="true">°</span>
                  <button type="button" className="lektrus-school-element-delete" aria-label={"Удалить угол "+name} onClick={()=>deleteConstruction("angle",i)}>Удалить</button>
                </div>
                <label className="lektrus-auto-metric-option"><input type="checkbox" checked={angle.autoMeasure===true}
                  onChange={e=>patch({angles:draft.angles.map((v,j)=>j===i?{...v,autoMeasure:e.target.checked}:v)})}/>
                  Показывать вычисленный угол (°)
                </label>
              </div>;
            })}
          </div>}
        </div>
        <aside className="graph-editor-preview lektrus-graph-preview">
          <div className="lektrus-graph-preview-title"><strong>{mode==="geometry"?(isSolid?"Объёмная фигура":`Инструмент: ${drawingTools.find(tool=>tool.id===canvasTool)?.name||"Выбор"}`):"Предпросмотр"}</strong><span>{mode==="geometry"?canvasHelp:"Изменения видны сразу"}</span>
            <button type="button" className="lektrus-preview-expand" aria-pressed={previewExpanded} onClick={()=>setPreviewExpanded(value=>!value)}>
              {previewExpanded?"К настройкам":"Развернуть"}
            </button>
          </div>
          <div className={connectionActive?"lektrus-graph-canvas is-linking":"lektrus-graph-canvas"}
            onWheel={event=>{
              if(mode!=="geometry"||isSolid)return;
              event.preventDefault();event.stopPropagation();
              zoomViewport(event.deltaY>0?1.16:1/1.16,"wheel");
            }}
            onPointerDownCapture={event=>{
              if(mode!=="geometry"||isSolid||event.pointerType!=="touch")return;
              pinchPointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
              if(pinchPointers.current.size===2){
                const [a,b]=[...pinchPointers.current.values()];
                pinchDistance.current=Math.hypot(a.x-b.x,a.y-b.y);
                pinchGroup.current="pinch-"+(++actionSequence.current);
              }
            }}
            onPointerMoveCapture={event=>{
              if(mode!=="geometry"||isSolid||!pinchPointers.current.has(event.pointerId))return;
              pinchPointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
              if(pinchPointers.current.size!==2)return;
              const [a,b]=[...pinchPointers.current.values()];
              const distance=Math.hypot(a.x-b.x,a.y-b.y);
              const previous=pinchDistance.current;
              if(!previous||distance<12)return;
              event.preventDefault();event.stopPropagation();
              if(distance/previous>1.045||distance/previous<.955){
                zoomViewport(Math.max(.7,Math.min(1.4,previous/distance)),"pinch");
                pinchDistance.current=distance;
              }
            }}
            onPointerUpCapture={event=>{
              pinchPointers.current.delete(event.pointerId);
              if(pinchPointers.current.size<2){
                pinchDistance.current=null;pinchGroup.current=null;
              }
            }}
            onPointerCancelCapture={event=>{
              pinchPointers.current.delete(event.pointerId);
              if(pinchPointers.current.size<2){
                pinchDistance.current=null;pinchGroup.current=null;
              }
            }}>{previewWithLink}</div>
          {mode!=="geometry"&&draft.purpose==="coordinates"&&<div className="lektrus-coordinate-preview-zoom" role="group" aria-label="Масштаб координатной плоскости">
            <button type="button" aria-label="Уменьшить масштаб плоскости" title="Уменьшить масштаб" disabled={!validViewport} onClick={()=>zoomViewport(1.25)}>−</button>
            <span>Масштаб</span>
            <button type="button" aria-label="Увеличить масштаб плоскости" title="Увеличить масштаб" disabled={!validViewport} onClick={()=>zoomViewport(.8)}>+</button>
          </div>}
          {mode==="geometry"&&<div className="lektrus-geometry-canvas-actions" role="group" aria-label="Действия с текущим построением">
            <span className="lektrus-geometry-selection-summary" role="status">
              {isSolid?`Объёмная фигура: ${draft.title}`:
               connectionActive?`${existingPointTools.find(entry=>entry.id===linkKind)?.label||"Построение"}: ${linkPoints.map(i=>draft.points[i]?.label||String(i+1)).join(" → ")||"выберите точку"}`:
               draft.figureId==="free"&&canvasTool==="point"?`Точек: ${draft.points.length} · элементов: ${extraElementCount+schoolGroups.length}`:
               canvasTool==="point"?"Коснитесь поля для добавления точки":
               `Редактирование: ${draft.title||"чертёж"}`}
            </span>
            <button type="button" className="lektrus-geometry-history-button"
              disabled={!historyRef.current.past.length} onClick={undoDraft}
              aria-label="Назад: отменить последнее изменение чертежа" title="Назад · Ctrl+Z">
              <LektrusGeometryToolIcon name="undo" size={17}/><span>Назад</span>
            </button>
            <button type="button" className="lektrus-geometry-history-button"
              disabled={!historyRef.current.future.length} onClick={redoDraft}
              aria-label="Вперёд: вернуть изменение чертежа" title="Вперёд · Ctrl+Y">
              <LektrusGeometryToolIcon name="redo" size={17}/><span>Вперёд</span>
            </button>
            {!isSolid&&<div className="lektrus-geometry-zoom-controls" role="group" aria-label="Масштаб чертежа">
              <button type="button" onClick={()=>zoomViewport(1.25)} disabled={!validViewport} title="Отдалить чертёж" aria-label="Уменьшить масштаб">−</button>
              <span title="Ширина видимой области X">X: {formatGeometryMetric(draft.xMax-draft.xMin)}</span>
              <button type="button" onClick={()=>zoomViewport(.8)} disabled={!validViewport} title="Приблизить чертёж" aria-label="Увеличить масштаб">+</button>
              <button type="button" onClick={fitViewport} title="Показать все точки на чертеже">Вписать</button>
            </div>}
            {connectionActive&&<>
              <button type="button" disabled={!linkPoints.length} onClick={resetLinkSelection}>Сброс</button>
              {linkKind==="polygon"&&<button type="button" className="primary" disabled={linkPoints.length<3} onClick={()=>finishLink(linkPoints)}>Замкнуть</button>}
              {linkKind==="measure"&&<button type="button" onClick={()=>{setTab("connect");setSettingsOpen(true)}}>Размеры</button>}
            </>}
            {!connectionActive&&canvasTool==="point"&&draft.figureId==="free"&&<>
              <button type="button" disabled={draft.points.length===(draft.freePathStart??0)} onClick={()=>patch({freePathStart:draft.points.length})}>Новая линия</button>
              <button type="button" className="primary" disabled={closeFreeSketch(draft)===draft} onClick={()=>onChange(closeFreeSketch(draft))}>Замкнуть</button>
            </>}
            {isSolid&&<button type="button" onClick={()=>{setTab("givens");setSettingsOpen(true)}}>Параметры</button>}
          </div>}
          <div className="lektrus-graph-preview-hint">{mode==="geometry"?canvasHelp:connectionActive?"Нажимайте на существующие вершины. Выбранные точки подсвечиваются; линии создаются без новых вершин.":isSolid?"Поворачивайте фигуру, перетаскивая оси X, Y, Z в правом верхнем углу. Двойное нажатие на оси возвращает стандартный вид.":draft.figureId==="ray"?"Изменяйте направление луча, захватив его линию. На рисунке остаётся одна начальная точка.":draft.figureId==="free"?"Одно касание ставит точку. Коснитесь первой вершины для замыкания, а для перемещения удерживайте и перетаскивайте её.":"Перетаскивайте точки мышью или пальцем. Двойное нажатие добавляет или удаляет точку."}</div>
        </aside>
      </div>
      {assistant}
      <footer className="graph-editor-footer lektrus-graph-footer">
        <span>{collaborative?"Общий редактор · изменения сразу видны на доске всем участникам":"Изменения сохраняются после подтверждения"}</span>
        <div>
          {!collaborative&&<button type="button" className="secondary" onClick={onCancel}>Отмена</button>}
          <button type="button" className="primary" disabled={expressionInvalid} onClick={onSave}>{collaborative?"Готово":"Сохранить"}</button>
        </div>
      </footer>
    </section>
  </div>;
}
