import type {GraphDraft} from "./LektrusGraphEditor";
import {compileGraphExpression} from "./lektrusGraphExpression";
import {nextGeometryPointLabel,isGeometryLabelInUse} from "./lektrusGeometryPointNames";
import {linkExistingPoints,type ExistingPointTool} from "./lektrusGeometryExistingPoints";
import {moveGeometryVertex} from "./lektrusGeometryConstraints";
import {planeSizeForRange} from "./coordinatePlane";
type Result={ok:true;draft:GraphDraft;answer?:string}|{ok:false;message:string};
export const graphAssistantHelp="Замени функцию: y=x^2-4 · Установи диапазон X от -10 до 10 · Установи диапазон Y от -5 до 10 · Добавь точку (2; 3) (независимая вершина) · Перемести точку A в (3; 4) · Переименуй точку A в B · Соедини точки A и B отрезком";
export function supportsGraphAssistant(d:GraphDraft){return d.purpose==="function"&&["","linear","quadratic","hyperbola","sin","cos"].includes(d.figureId)||d.purpose==="coordinates"&&["","blank"].includes(d.figureId)||d.purpose==="geometry"&&d.figureId==="free";}
export function applyGraphAssistant(d:GraphDraft,prompt:string):Result{
 const fail=(message="Команда не поддерживается для текущего графика.")=>({ok:false as const,message});
 const ok=(draft:GraphDraft,answer?:string)=>({ok:true as const,draft,answer});
 if(!supportsGraphAssistant(d))return fail();
 const raw=prompt.trim();
 const expression=raw.match(/^замени функцию\s*:\s*(.+)$/iu);
 if(expression){
   if(d.purpose!=="function")return fail("Откройте редактор функции.");
   const text=expression[1].replace(/^y\s*=\s*/i,"").replace(/²/g,"^2").replace(/³/g,"^3");
   const evaluate=compileGraphExpression(text);
   if(!evaluate||!Array.from({length:129},(_,i)=>d.xMin+(d.xMax-d.xMin)*i/128).some(x=>Number.isFinite(evaluate(x))))return fail("Некорректная запись или нет вычислимых значений в диапазоне. График не изменён.");
   // Use exactly the existing graph expression engine. Existing hand-placed
   // points are independent of this curve and must not be silently moved.
   return ok({...d,expression:text,showCurve:true});
 }
 const n="([-+]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+))";
 const num=(s:string)=>Number(s.replace(",","."));
 const valid=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=1e6&&Number(v.toFixed(4))===v;
 const range=raw.match(new RegExp("^установи диапазон ([xyху]) от "+n+" до "+n+"$","iu"));
 if(range){
   const axis=range[1].toLowerCase(),a=num(range[2]),b=num(range[3]);
   if(!valid(a)||!valid(b)||b-a<.0001)return fail("Нужен корректный возрастающий диапазон.");
   const isX=axis==="x"||axis==="х";
   if(isX?a===d.xMin&&b===d.xMax:a===d.yMin&&b===d.yMax)return ok(d);
   const next={...d,...(isX?{xMin:a,xMax:b}:{yMin:a,yMax:b})};
   if(d.purpose==="coordinates"){
     const size=planeSizeForRange(d,{width:d.boardWidth??520,height:d.boardHeight??312},next);
     return ok({...next,boardWidth:size.width,boardHeight:size.height});
   }
   return ok(next);
 }
 if(d.purpose!=="geometry")return fail("Для построения из вершин откройте свободный чертёж.");
 const names=[...d.points,...d.midpoints].filter(p=>p.label.trim());
 const ids=d.points.flatMap(p=>p.id?[p.id]:[]);
 const refs=[...d.segments.flatMap(v=>[v.a,v.b]),...d.circles.flatMap(v=>[v.center,v.edge]),...d.angles.flatMap(v=>[v.a,v.vertex,v.b]),...d.polygons.flatMap(v=>v.points),...d.midpoints.flatMap(v=>[v.a,v.b]),...d.constraints.flatMap(v=>[v.a,v.b])];
 if(names.some((p,i)=>isGeometryLabelInUse(names,p.label,i))||new Set(ids).size!==ids.length||refs.some(i=>!Number.isInteger(i)||i<0||i>=d.points.length))return fail("В чертеже неоднозначные обозначения или связи. Откройте актуальное построение.");
 const label="([A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё0-9_]{0,15})";
 const coordinate="\\(\\s*"+n+"\\s*;\\s*"+n+"\\s*\\)";
 const find=(s:string)=>{const indices=d.points.flatMap((p,i)=>p.label===s?[i]:[]);return indices.length===1?indices[0]:-1;};
 const coords=(x:number,y:number)=>valid(x)&&valid(y)&&x>=d.xMin&&x<=d.xMax&&y>=d.yMin&&y<=d.yMax;
 const add=raw.match(new RegExp("^добавь точку "+coordinate+"$","iu"));
 if(add){
  const x=num(add[1]),y=num(add[2]);if(!coords(x,y)||d.points.length>=40||d.points.some(p=>p.x===x&&p.y===y))return fail("Точка вне диапазона, совпадает с существующей или достигнут предел 40.");
  return ok({...d,points:[...d.points,{x,y,label:nextGeometryPointLabel([...d.points,...d.midpoints]),color:"#111111"}]});
 }
 const move=raw.match(new RegExp("^перемести точку "+label+" в "+coordinate+"$","iu"));
 if(move){
   const index=find(move[1]),x=num(move[2]),y=num(move[3]);
   if(index<0||!coords(x,y)||d.points.some((p,i)=>i!==index&&p.x===x&&p.y===y))return fail("Точка неоднозначна или координаты недопустимы.");
   // Do not silently relocate linked constrained vertices as a side effect.
   if(d.constraints.length||refs.includes(index))return fail("Точка связана с построением или на чертеже есть ограничения; используйте штатный инструмент перемещения.");
   const next=moveGeometryVertex(d,index,x,y);
   if(next.points[index]?.x!==x||next.points[index]?.y!==y)return fail("Штатное построение не приняло точные координаты.");
   return ok(next);
 }
 const rename=raw.match(new RegExp("^переименуй точку "+label+" в "+label+"$","iu"));
 if(rename){const index=find(rename[1]);if(index<0||isGeometryLabelInUse([...d.points.filter((_,i)=>i!==index),...d.midpoints],rename[2]))return fail("Точка неоднозначна или подпись занята.");return ok({...d,points:d.points.map((p,i)=>i===index?{...p,label:rename[2]}:p)});}
 const link=raw.match(new RegExp("^соедини точки "+label+" и "+label+" (отрезком|прямой|лучом|окружностью)$","iu"));
 if(link){
  const kind=({отрезком:"segment",прямой:"line",лучом:"ray",окружностью:"circle"} as Record<string,ExistingPointTool>)[link[3].toLowerCase()];
  const linked=linkExistingPoints(d,kind,[find(link[1]),find(link[2])]);
  return linked.error?fail(linked.error):ok(linked.draft);
 }
 return fail();
}
