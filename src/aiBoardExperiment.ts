import type {Item,Point} from "./boardModel";
import {makeSciencePresetItem} from "./lektrusSciencePresets";
import {emptyMechanics,mechanicsValid} from "./lektrusMechanicsModel";
import {emptyOptics,makeOpticalElement,validOptics,traceOpticalRay} from "./lektrusOpticsModel";
export type Experiment =
 | {kind:"motion";speed:number;seconds:number}
 | {kind:"forces";mass:number;right:number;left:number}
 | {kind:"reflection";angle:number}
 | {kind:"refraction";angle:number;n1:number;n2:number};
export const experimentExamples="Равномерное движение со скоростью 3 м/с в течение 5 с; тело массой 2 кг, сила вправо 10 Н, сила влево 4 Н; отражение света под углом 30° к нормали; преломление света под углом 30° к нормали, n1=1, n2=1,5.";
const fail=(message="Для опыта нужны полные и однозначные условия. Поддерживаемые примеры: "+experimentExamples)=>({ok:false as const,message});
const ok=(experiment:Experiment)=>({ok:true as const,experiment});
const n="([+-]?\\d+(?:[.,]\\d+)?)",num=(s:string)=>Number(s.replace(",","."));
const bounded=(x:number,min:number,max:number)=>Number.isFinite(x)&&x>=min&&x<=max&&Number(x.toFixed(4))===x;
export function parseExperimentRequest(prompt:string):{kind:"direct";condition:string}|{kind:"selected"}|{kind:"clarify"}|null{
 if(/^смоделируй выделенное[.!]?$/iu.test(prompt.trim()))return {kind:"selected"};
 const direct=prompt.trim().match(/^(?:смоделируй|создай модель) (?:опыт|опыта)\s*:\s*(.+)$/isu);
 if(direct)return {kind:"direct",condition:direct[1]};
 return /^(?:смоделируй|создай модель)\b/iu.test(prompt.trim())||/^(?:смоделируй|создай модель)(?:\s|$)/iu.test(prompt.trim())?{kind:"clarify"}:null;
}
export function parseExperimentCondition(condition:string){
 if(condition.length>1000||/[\r\n]/.test(condition))return fail();
 const s=condition.trim().replace(/[.!]$/,"");
 const match=(pattern:string)=>s.match(new RegExp("^"+pattern+"$","iu"));
 let m=match("(?:равномерное движение со скоростью|(?:тело|автомобиль|поезд) движется равномерно со скоростью) "+n+" м/с в течение "+n+" с");
 if(m){const speed=num(m[1]),seconds=num(m[2]);return bounded(speed,0,100)&&bounded(seconds,.1,1000)&&speed*seconds<=100000?ok({kind:"motion",speed,seconds}):fail("Скорость 0–100 м/с, время 0,1–1000 с.");}
 m=match("тело массой "+n+" кг, сила вправо "+n+" н, сила влево "+n+" н");
 if(m){const mass=num(m[1]),right=num(m[2]),left=num(m[3]);return bounded(mass,.001,10000)&&bounded(right,0,100000)&&bounded(left,0,100000)?ok({kind:"forces",mass,right,left}):fail("Нужны положительная масса и неотрицательные силы в пределах учебной модели.");}
 m=match("отражение света под углом "+n+"\\s*° к нормали");
 if(m){const angle=num(m[1]);return bounded(angle,0,75)?ok({kind:"reflection",angle}):fail("Угол к нормали: 0–75°.");}
 m=match("преломление света под углом "+n+"\\s*° к нормали, n1\\s*=\\s*"+n+", n2\\s*=\\s*"+n);
 if(m){const angle=num(m[1]),n1=num(m[2]),n2=num(m[3]);return bounded(angle,0,75)&&bounded(n1,1,3)&&bounded(n2,1,3)?ok({kind:"refraction",angle,n1,n2}):fail("Угол 0–75°, показатели сред 1–3.");}
 return fail();
}
const fmt=(x:number)=>String(Number(x.toFixed(4))).replace(".",",");
export function buildExperiment(e:Experiment,center:Point,createId:()=>string):{item:Item;preview:string[]} | null{
 if(e.kind==="motion"){
  if(!bounded(e.speed,0,100)||!bounded(e.seconds,.1,1000)||e.speed*e.seconds>100000)return null;
  const item=makeSciencePresetItem("physics-motion",center.x,center.y,createId);
  const points=Array.from({length:5},(_,i)=>{const x=e.seconds*i/4;return {id:createId(),x,y:e.speed*x,label:""};});
  return {item:{...item,text:"Равномерное движение · s(t)",graphXMax:Math.max(1,e.seconds),graphYMax:Math.max(1,e.speed*e.seconds),graphPoints:points,graphSnap:false,graphShowLabels:false},
   preview:["Учебный график пути, не анимация движения.",`v = ${fmt(e.speed)} м/с; t = ${fmt(e.seconds)} с; начало отсчёта пути s=0.`,`s = vt = ${fmt(e.speed*e.seconds)} м. График содержит 5 вычисленных точек.`]};
 }
 if(e.kind==="forces"){
  if(!bounded(e.mass,.001,10000)||!bounded(e.right,0,100000)||!bounded(e.left,0,100000))return null;
  const item=makeSciencePresetItem("physics-forces",center.x,center.y,createId),bodyId=createId();
  const max=Math.max(1,e.right,e.left);
  const doc={...emptyMechanics(),bodies:[{id:bodyId,kind:"block" as const,x:480,y:280,width:115,height:80,mass:e.mass,label:"Тело"}],
   forces:[{id:createId(),bodyId,x:0,y:0,angle:0,length:Math.max(15,130*e.right/max),magnitude:e.right,label:"F вправо",showValue:true},{id:createId(),bodyId,x:0,y:0,angle:180,length:Math.max(15,130*e.left/max),magnitude:e.left,label:"F влево",showValue:true}].filter(f=>f.magnitude>0)};
  if(!mechanicsValid(doc))return null;
  return {item:{...item,text:"Горизонтальные силы на тело",scienceMechanics:doc,graphPoints:[],graphSegments:[],width:850,height:525},
   preview:["Статическая схема механики; не моделирует траекторию и движение.",`m = ${fmt(e.mass)} кг; вправо ${fmt(e.right)} Н; влево ${fmt(e.left)} Н.`,`Результирующая по горизонтали: ${fmt(Math.abs(e.right-e.left))} Н${e.right===e.left?" (горизонтальное равновесие)":e.right>e.left?" вправо":" влево"}. Вертикальные силы не заданы. Длины стрелок условные.`]};
 }
 if(!bounded(e.angle,0,75)||e.kind==="refraction"&&(!bounded(e.n1,1,3)||!bounded(e.n2,1,3)))return null;
 const item=makeSciencePresetItem(e.kind==="reflection"?"physics-optics":"physics-refraction",center.x,center.y,createId);
 const source={...makeOpticalElement("source",420,280+60*Math.tan(e.angle*Math.PI/180)),id:createId()};
 // Preserve exact mathematical incidence; source placement is a visual convention.
 source.y=280+60*Math.tan(e.angle*Math.PI/180);
 const surface={...makeOpticalElement(e.kind==="reflection"?"mirror":"interface",480,280),id:createId(),length:400,...(e.kind==="refraction"?{n1:e.n1,n2:e.n2}:{})};
 const ray={id:createId(),sourceId:source.id,angle:e.angle,color:"#ef9d3e"};
 const doc={...emptyOptics(),elements:[source,surface],rays:[ray]};
 if(!validOptics(doc))return null;
 const path=traceOpticalRay(doc,ray);
 if(!path?.events?.length)return null;
 const finalSegment=path.points.length>=3?path.points.slice(-2):null;
 const exitAngle=finalSegment?Math.atan2(Math.abs(finalSegment[1].y-finalSegment[0].y),Math.abs(finalSegment[1].x-finalSegment[0].x))*180/Math.PI:undefined;
 return {item:{...item,text:e.kind==="reflection"?"Отражение света":"Преломление света",scienceOptics:doc,graphPoints:[],graphSegments:[],width:850,height:525},
  preview:["Учебная лучевая схема (геометрическая оптика), не физический опыт.",`Угол падения к нормали: ${fmt(e.angle)}°.`,...(e.kind==="refraction"?[`n₁ = ${fmt(e.n1)}; n₂ = ${fmt(e.n2)}.`]:[]),...path.events.map(v=>v.text),...(exitAngle!==undefined?[`Угол выходящего луча к нормали ≈ ${fmt(exitAngle)}°.`]:[])]};
}
