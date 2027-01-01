import {mechanicsValid,type MechanicsDocument,type MechanicsSelection} from "./lektrusMechanicsModel";
import {validOptics,type OpticsDocument} from "./lektrusOpticsModel";
import {periodicElements} from "./lektrusPeriodicElements";
import {historicalSnapshots,validAtlasDocument,type AtlasDocument} from "./lektrusAtlasModel";
type Result<T>={ok:true;next:T}|{ok:false;message:string};
const fail=(message="Команда не поддерживается для текущего предметного редактора.")=>({ok:false as const,message});
const ok=<T>(next:T)=>({ok:true as const,next});
const value=(s:string)=>Number(s.replace(",","."));
const numeric="([+-]?\\d+(?:[.,]\\d+)?)";
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const mechanicsAssistantHelp="Выберите тело или силу в редакторе. Установи массу 5 кг · Установи силу 20 Н · Установи угол силы 45° · Покажи сетку · Скрой сетку";
export function mechanicsAssistant(d:MechanicsDocument,selection:MechanicsSelection,prompt:string):Result<MechanicsDocument>{
 if(!mechanicsValid(d))return fail("Некорректная схема.");
 const s=prompt.trim();let next=d;
 const mass=s.match(new RegExp("^установи массу "+numeric+" кг$","iu")),force=s.match(new RegExp("^установи силу "+numeric+" н$","iu")),angle=s.match(new RegExp("^установи угол силы "+numeric+"\\s*°$","iu"));
 if(mass&&selection?.type==="body"&&d.bodies.some(b=>b.id===selection.id))next={...d,bodies:d.bodies.map(b=>b.id===selection.id?{...b,mass:value(mass[1])}:b)};
 else if((force||angle)&&selection?.type==="force"&&d.forces.some(f=>f.id===selection.id))next={...d,forces:d.forces.map(f=>f.id===selection.id?{...f,...(force?{magnitude:value(force[1])}:{angle:value(angle![1])})}:f)};
 else if(/^покажи сетку$/iu.test(s))next={...d,grid:true};
 else if(/^скрой сетку$/iu.test(s))next={...d,grid:false};
 else return fail("Выберите точное тело или силу и допустимое значение.");
 return mechanicsValid(next)?ok(same(next,d)?d:next):fail("Параметр вне допустимого диапазона.");
}
export const opticsAssistantHelp="Выберите линзу, границу сред или луч. Установи фокусное расстояние 150 (единицы схемы) · Установи показатель преломления 2 1,5 · Установи угол луча 20° · Покажи нормали · Скрой нормали";
export function opticsAssistant(d:OpticsDocument,selection:{kind:"element"|"ray";id:string}|null,prompt:string):Result<OpticsDocument>{
 if(!validOptics(d))return fail("Некорректная схема.");
 const s=prompt.trim();let next=d;
 const f=s.match(new RegExp("^установи фокусное расстояние "+numeric+"$","iu")),n=s.match(new RegExp("^установи показатель преломления ([12]) "+numeric+"$","iu")),angle=s.match(new RegExp("^установи угол луча "+numeric+"\\s*°$","iu"));
 const el=selection?.kind==="element"?d.elements.find(e=>e.id===selection.id):undefined;
 if(f&&el&&(el.kind==="converging-lens"||el.kind==="diverging-lens"))next={...d,elements:d.elements.map(e=>e.id===el.id?{...e,focalLength:value(f[1])}:e)};
 else if(n&&el&&el.kind==="interface")next={...d,elements:d.elements.map(e=>e.id===el.id?{...e,...(n[1]==="1"?{n1:value(n[2])}:{n2:value(n[2])})}:e)};
 else if(angle&&selection?.kind==="ray"&&d.rays.some(r=>r.id===selection.id))next={...d,rays:d.rays.map(r=>r.id===selection.id?{...r,angle:value(angle[1])}:r)};
 else if(/^покажи нормали$/iu.test(s))next={...d,normals:true};
 else if(/^скрой нормали$/iu.test(s))next={...d,normals:false};
 else return fail("Выберите точный элемент или луч и допустимое значение.");
 return validOptics(next)?ok(same(next,d)?d:next):fail("Параметр вне допустимого диапазона.");
}
export type PeriodicDraft={selected:number[];layout:"school"|"long";showNames:boolean;title:string};
export const periodicAssistantHelp="Выдели элементы H O Fe (замена выделения) · Сними выделение элементов · Покажи названия элементов · Скрой названия элементов · Установи длинную таблицу · Установи школьную таблицу";
export function periodicAssistant(d:PeriodicDraft,prompt:string):Result<PeriodicDraft>{
 if(d.selected.length>24||new Set(d.selected).size!==d.selected.length||d.selected.some(n=>!Number.isInteger(n)||n<1||n>118)||!["school","long"].includes(d.layout)||typeof d.showNames!=="boolean")return fail("Некорректное состояние таблицы.");
 const s=prompt.trim();let next=d;
 const m=s.match(/^выдели элементы\s+(.+)$/iu);
 if(m){const words=m[1].split(/[ ,;]+/),ids=words.map(w=>periodicElements.find(e=>e.symbol===w||String(e.number)===w||e.name.toLowerCase()===w.toLowerCase())?.number);
 if(!words.length||words.length>24||ids.some(x=>x===undefined)||new Set(ids).size!==ids.length)return fail("Укажите 1–24 разных точных символа, названия или номера элементов.");
 next={...d,selected:(ids as number[]).sort((a,b)=>a-b)};
 }else if(/^сними выделение элементов$/iu.test(s))next={...d,selected:[]};
 else if(/^покажи названия элементов$/iu.test(s))next={...d,showNames:true};
 else if(/^скрой названия элементов$/iu.test(s))next={...d,showNames:false};
 else if(/^установи длинную таблицу$/iu.test(s))next={...d,layout:"long"};
 else if(/^установи школьную таблицу$/iu.test(s))next={...d,layout:"school"};
 else return fail();
 return ok(same(next,d)?d:next);
}
export const atlasAssistantHelp="Установи год 1815 (только существующий исторический снимок) · Покажи подписи · Скрой подписи · Покажи сетку · Скрой сетку";
export function atlasAssistant(d:AtlasDocument,prompt:string):Result<AtlasDocument>{
 if(!validAtlasDocument(d)||d.mode==="contour")return fail("Этот режим карты не поддерживается.");
 const s=prompt.trim();let next=d;const year=s.match(/^установи год (-?\d{1,6})$/iu);
 if(year){if(d.scope!=="history"||!historicalSnapshots.some(x=>x.year===Number(year[1])))return fail("Нет точного исторического снимка этого года.");next={...d,year:Number(year[1])};}
 else if(/^покажи подписи$/iu.test(s))next={...d,showLabels:true};
 else if(/^скрой подписи$/iu.test(s))next={...d,showLabels:false};
 else if(/^покажи сетку$/iu.test(s))next={...d,showGrid:true};
 else if(/^скрой сетку$/iu.test(s))next={...d,showGrid:false};
 else return fail();
 return validAtlasDocument(next)?ok(same(next,d)?d:next):fail("Недопустимый параметр карты.");
}
