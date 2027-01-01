import type {Item,Point} from "./boardModel";
import {boardTone,entryBelongsToSubject,isSubjectBoard} from "./LektrusSubjectBoard";
import {makeSciencePresetItem} from "./lektrusSciencePresets";
import {identifyReaction,substances} from "./lektrusReactionDatabase";
export function parseLabPreparationRequest(prompt:string):{kind:"numbered";index:number}|{kind:"clarify"}|null{
 const s=prompt.trim().replace(/ё/gi,"е");
 const m=s.match(/^подготовь(?:те)? (?:все для реакции|виртуальную лабораторию для реакции) в (?:задаче|задании) (?:№\s*)?(\d{1,2})[.!]?$/iu);
 if(m){const index=Number(m[1]);return index>=1&&index<=40?{kind:"numbered",index}:{kind:"clarify"};}
 const word=s.match(/^подготовь(?:те)? (?:все для реакции|виртуальную лабораторию для реакции) в (первой|второй|третьей|четвертой|пятой|шестой|седьмой|восьмой|девятой|десятой) задаче[.!]?$/iu);
 if(word)return {kind:"numbered",index:["первой","второй","третьей","четвертой","пятой","шестой","седьмой","восьмой","девятой","десятой"].indexOf(word[1].toLowerCase())+1};
 return /^подготовь(?:те)?\s+.*(?:для реакции|виртуальную лабораторию)/iu.test(s)?{kind:"clarify"}:null;
}
const containsKey=(s:string)=>/(?:^|[\s;])(?:правильный\s+)?(?:ответ|ключ|решение)\s*:/iu.test(s);
export function numberedLabCondition(item:Item,index:number):string|undefined{
 if(!Number.isInteger(index)||index<1||index>40||item.hidden)return undefined;
 if(isSubjectBoard(item)&&boardTone(item)==="chemistry"&&!item.subjectBoardStandalone){
   const entries=(item.subjectBoardEntries??[]).filter(entry=>entryBelongsToSubject("chemistry",entry));
   const entry=entries[index-1],value=entry?.prompt;
   // Read only the actual rendered condition. Other populated fields may
   // introduce constraints; don't silently drop them or inspect answers.
   const title=entry?.title.trim()??"";
   const titleNumber=title.match(/^(?:задача|задание)\s+(\d{1,2})$/iu);
   if(!entry||entry.kind!=="task"||entry.activity||Object.values(entry.details??{}).some(v=>v.trim())||
     title&&(!titleNumber||Number(titleNumber[1])!==index))return undefined;
   return typeof value==="string"&&value.trim()&&value.length<=1000&&!containsKey(value)?value.trim():undefined;
 }
 if(item.kind==="checklist"){
   const value=item.checklistItems?.[index-1];
   return typeof value==="string"&&value.trim()&&value.length<=1000&&!containsKey(value)?value.trim():undefined;
 }
 if(!["text","sticky"].includes(item.kind)||typeof item.text!=="string"||item.text.length>20000||containsKey(item.text))return undefined;
 // A selected text can contain several numbered lines. Require one exact
 // explicit numbering match; never infer task order from visual position.
 const lines=item.text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 const rows=lines.map(line=>line.match(/^(?:(?:задача|задание)\s+)?(\d{1,2})[.):]\s+(.+)$/iu));
 // An unnumbered continuation can reverse or qualify a condition; do not
 // silently discard any text that cannot be assigned to one numbered row.
 if(rows.some(row=>!row))return undefined;
 const matches=rows.flatMap(row=>row&&Number(row[1])===index?[row[2].trim()]:[]);
 return matches.length===1&&matches[0].length<=1000?matches[0]:undefined;
}
/** Finite allowlist of native virtual reference cases, not predictive chemistry.
 * Neither quantities, reaction procedures nor products are extracted. A neutral
 * reference is accepted only when the condition explicitly asks to compare. */
const supportedLabCases=[
 {ids:["CaCl2","Na2CO3"],status:"reaction",names:["хлорида кальция с карбонатом натрия","карбоната натрия с хлоридом кальция"]},
 {ids:["CH3COOH","NaHCO3"],status:"reaction",names:["уксусной кислоты с гидрокарбонатом натрия","гидрокарбоната натрия с уксусной кислотой"]},
 {ids:["NaCl","KCl"],status:"none"},
 {ids:["NaCl","Na2SO4"],status:"none"},
 {ids:["KCl","Na2SO4"],status:"none"},
 {ids:["NaCl","K2SO4"],status:"none"},
] as const;
const toSubscript=(s:string)=>s.replace(/\d/g,v=>"₀₁₂₃₄₅₆₇₈₉"[Number(v)]);
function supportedLabCase(condition:string){
 if(condition.length>1000||/[\r\n]/.test(condition)||containsKey(condition))return null;
 const s=condition.trim().replace(/[.!]$/,"").replace(/[₀₁₂₃₄₅₆₇₈₉]/g,v=>String("₀₁₂₃₄₅₆₇₈₉".indexOf(v)));
 const comparison=s.match(/^(?:сравните|сравни|проверьте наличие реакции между|проверь наличие реакции между)\s+(.+)$/iu)?.[1];
 const positive=s.match(/^(?:реакция\s+)?(.+)$/u)?.[1];
 const named=s.match(/^(?:(?:запишите уравнение|рассмотрите)\s+)?реакци(?:я|и|ю)\s+(.+)$/iu)?.[1].toLowerCase();
 for(const row of supportedLabCases){
   const formulaPair=(value:string|undefined)=>{
     if(!value)return false;
     const parts=value.split(/\s*(?:\+|\s+и\s+)\s*/u);
     return parts.length===2&&new Set(parts).size===2&&row.ids.every(id=>parts.includes(id));
   };
   if(row.status==="none"?!formulaPair(comparison):!formulaPair(positive)&&!formulaPair(comparison)&&!(named&&row.names.some(name=>name===named)))continue;
   const native=identifyReaction([...row.ids],"aqueous");
   const data=native.caseData;
   if(native.status!==row.status||!data||data.confidence!=="curated"||data.environment!=="aqueous"||data.reactants.length!==2||!row.ids.every(id=>data.reactants.includes(id)))return null;
   const labels=row.ids.map(id=>substances.find(value=>value.id===id));
   if(labels.some(value=>!value))return null;
   return {status:row.status,formulas:row.ids.map(toSubscript),labels:labels.map(value=>`${toSubscript(value!.formula)} — ${value!.name.toLowerCase()}`)};
 }
 return null;
}
export function recognizeLabReaction(condition:string):boolean{return supportedLabCase(condition)!==null;}
export function buildLabPreparation(condition:string,index:number,center:Point,createId:()=>string):{items:Item[];preview:string[]}|null{
 const recognized=supportedLabCase(condition);
 if(!recognized||!Number.isInteger(index)||index<1||index>40)return null;
 const bench=makeSciencePresetItem("chem-experiment-free",center.x,center.y,createId);
 const lab=bench.scienceLabBench;
 // Only the native untouched preset is permitted. An upstream change that
 // inserts active apparatus, material or state must fail closed here.
 if(!lab||lab.simulationPaused!==true||lab.event!==0||lab.mode!=="reactions"||lab.vessels.length!==1||
   Object.keys(lab).some(key=>!["vessels","selectedId","event","mode","settings","simulationPaused"].includes(key))||
   lab.vessels.some(v=>v.kind!=="beaker"||v.reagents.length||v.observed||Object.keys(v).some(key=>!["id","kind","x","y","reagents","environment","observed"].includes(key))))return null;
 const list:Item={id:createId(),kind:"checklist",x:bench.x+bench.width+32,y:bench.y,width:440,height:270,
   text:`Задание ${index} · виртуальные реагенты (не загружены)`,fontSize:18,color:"#5355c9",
   checklistItems:[...recognized.labels,"Пустая виртуальная посуда; симуляция на паузе"],checklistDone:[false,false,false]};
 return {items:[bench,list],preview:[`Задание ${index}: распознаны только обозначения двух виртуальных реагентов — ${recognized.formulas.join(" и ")}.`,
   ...(recognized.status==="none"?["В базе есть проверенная виртуальная пара для сравнения; не утверждаю, что произойдёт реакция."]:[]),
   "Создам новый пустой виртуальный лабораторный стол на паузе и отдельный список реагентов.","Реагенты не загружены; дозировки, нагрев, смешивание и запуск не выполняются. Не инструкция для реального опыта."]};
}
