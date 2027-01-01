import type {Item,Point} from "./boardModel";
import {boardTone,entryBelongsToSubject,isSubjectBoard} from "./LektrusSubjectBoard";
import {makeSciencePresetItem} from "./lektrusSciencePresets";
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
/** Strict allowlist: educational reagent identities only, no product,
 * quantities, loaded reagents, experiment protocol or automatic simulation. */
export function recognizeLabReaction(condition:string):boolean{
 if(condition.length>1000||/[\r\n]/.test(condition)||containsKey(condition))return false;
 const s=condition.trim().replace(/[.!]$/,"").replace(/[₀₁₂₃₄₅₆₇₈₉]/g,v=>String("₀₁₂₃₄₅₆₇₈₉".indexOf(v)));
 return /^(?:(?:запишите уравнение|рассмотрите)\s+)?реакци(?:я|и|ю)\s+хлорида кальция\s+с\s+карбонатом натрия$/iu.test(s)||
 /^(?:реакция\s+)?(?:CaCl2\s*\+\s*Na2CO3|Na2CO3\s*\+\s*CaCl2)$/.test(s);
}
export function buildLabPreparation(condition:string,index:number,center:Point,createId:()=>string):{items:Item[];preview:string[]}|null{
 if(!recognizeLabReaction(condition)||!Number.isInteger(index)||index<1||index>40)return null;
 const bench=makeSciencePresetItem("chem-experiment-free",center.x,center.y,createId);
 const lab=bench.scienceLabBench;
 if(!lab||lab.simulationPaused!==true||lab.vessels.some(v=>v.reagents.length||v.observed)||lab.event!==0)return null;
 const list:Item={id:createId(),kind:"checklist",x:bench.x+bench.width+32,y:bench.y,width:440,height:270,
   text:`Задание ${index} · виртуальные реагенты (не загружены)`,fontSize:18,color:"#5355c9",
   checklistItems:["CaCl₂ — хлорид кальция","Na₂CO₃ — карбонат натрия","Пустая виртуальная посуда; симуляция на паузе"],checklistDone:[false,false,false]};
 return {items:[bench,list],preview:[`Задание ${index}: распознаны только обозначения двух виртуальных реагентов — CaCl₂ и Na₂CO₃.`,"Создам новый пустой виртуальный лабораторный стол на паузе и отдельный список реагентов.","Реагенты не загружены; дозировки, нагрев, смешивание и запуск не выполняются. Не инструкция для реального опыта."]};
}
