import type {Item} from './boardModel';
import type {InstrumentType} from './GeometryInstruments';
import {subjectToolsFor,subjectToolRegistry,type SubjectToolId} from './lektrusSubjectToolRegistry';
import {mathPresets} from './lektrusMathPresets';
import {scienceToolGroupForId} from './lektrusScienceCatalog';
import {boardTone,entryBelongsToSubject,isSubjectBoard} from './LektrusSubjectBoard';

export type BoardEditorEntryRequest =
 | {kind:'subject';name:string}
 | {kind:'selected'}
 | {kind:'entry';mode:'task'|'equation';position:number}
 | {kind:'instrument';instrument:InstrumentType}
 | {kind:'clarify';message:string};
const normalizedName=(raw:string)=>raw.trim().replace(/\s+/gu,' ').toLocaleLowerCase('ru-RU').replace(/ё/gu,'е');
const aliases:Record<string,string>={
 'математическую формулу':'математическая формула','координатную плоскость':'координатная плоскость','редактор дробей':'дроби','механику':'механика','оптику':'оптика',
 'электрическую цепь':'электрические цепи','периодическую систему':'периодическая система','таблицу менделеева':'периодическая система','контурную карту':'контурная карта',
 'исторический атлас':'исторические карты','географическую карту':'географические карты','химический стол':'моделирование опытов','химические опыты':'моделирование опытов',
 'анатомию человека':'анатомия человека','биологический микроскоп':'биологический микроскоп'
};
export const editorEntryName=(raw:string)=>{const s=raw.trim();const unquoted=(s.startsWith('«')&&s.endsWith('»')||s.startsWith('"')&&s.endsWith('"'))?s.slice(1,-1):s;const normalized=normalizedName(unquoted);return aliases[normalized]??normalized;};
/** No subject/editor opening grants teacher capabilities to another role. */
export function canInvokeBoardEditorEntry(request:BoardEditorEntryRequest,context:{canEdit:boolean;canUseTeacherTools:boolean;isStudent:boolean;demoMode:boolean}):boolean{
 return context.canEdit&&!context.demoMode&&request.kind!=="clarify"&&(request.kind==="instrument"||context.canUseTeacherTools&&!context.isStudent);
}
const exactRequest=(raw:string)=>raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
const unsupported={kind:'clarify',message:'Откройте один редактор отдельной командой. Используйте точное название инструмента текущего предмета; дальнейшие действия выполните в самом редакторе.'} as const;
/** Editor-opening is an explicit terminal UI intent, never a step in a data plan. */
export function parseBoardEditorEntry(raw:string):BoardEditorEntryRequest|null{
 const s=exactRequest(raw);
 if(!s||s.length>300)return null;
 const subject=s.match(/^открой\s+предметный инструмент\s+(.+)$/iu);
 if(subject){
  const name=subject[1].trim();
  if(/[;\n\r]/u.test(name)||/(?:^|\s)(?:затем|потом|и удали|и создай|и измени|если|кроме)(?=$|\s)/iu.test(name))return unsupported;
  return {kind:'subject',name};
 }
 if(/^открой\s+редактор\s+(?:выделенн(?:ого|ой|ых)|выбранн(?:ого|ой|ых))(?:\s+объекта)?$/iu.test(s))return {kind:'selected'};
 const entry=s.match(/^открой\s+(задание|уравнение)\s+(\d{1,2})\s+в\s+выделенной предметной доске$/iu);
 if(entry){const position=Number(entry[2]);return position>=1&&position<=48?{kind:'entry',mode:entry[1].toLowerCase()==='задание'?'task':'equation',position}:unsupported;}
 const instrument=s.match(/^(?:добавь|создай|поставь|размести)\s+(линейку|угольник|уголок|транспортир)$/iu);
 if(instrument)return {kind:'instrument',instrument:instrument[1].toLowerCase()==='линейку'?'ruler':instrument[1].toLowerCase()==='транспортир'?'protractor':'triangle'};
 // A short explicit toolbar label is a useful synonym, not a raw template ID.
 const direct=s.match(/^открой\s+(.+)$/iu);
 if(direct&&subjectToolRegistry.some(t=>editorEntryName(t.label)===editorEntryName(direct[1])))return {kind:'subject',name:direct[1]};
 if(/^открой\s+(?:редактор|предметный инструмент|(?:задание|уравнение)\s+\d)/iu.test(s))return unsupported;
 return null;
}
export function resolveSubjectEditorTool(name:string,subject:string,realBoardUI:boolean):SubjectToolId|null{
 const matches=subjectToolsFor(subject).filter(entry=>(realBoardUI||entry.id.startsWith('subject-task-'))&&editorEntryName(entry.label)===editorEntryName(name));
 return matches.length===1?matches[0].id:null;
}
/** An existing graph may open only if its editing family is currently offered. */
export function canOpenExistingGraphEntry(item:Item,subject:string,realBoardUI:boolean):boolean{
 if(item.kind!=='graph'||isSubjectBoard(item)||!realBoardUI)return false;
 const visible=new Set(subjectToolsFor(subject).map(x=>x.id));
 const id=item.graphFigureId??'';
 if(id==='lektrus-chart')return true; // universal chart editor
 if(id==='chem-periodic')return visible.has('chem-periodic-table');
 if(id==='chem-atom'||item.scienceAtomModel||id==='chem-experiment-free')return false;
 const group=scienceToolGroupForId(id);
 if(group)return visible.has(group.id)&&group.id!=='chem-experiments';
 if(id.startsWith('physics-')||id.startsWith('chem-'))return false;
 if(subjectToolRegistry.some(tool=>tool.id===id))return visible.has(id as SubjectToolId);
 // The generic math editor's actual published preset families only; no raw
 // subject diagram IDs can masquerade as an ordinary graph.
 if(item.schoolDiagram||item.scienceCircuit||item.scienceMechanics||item.scienceOptics||id&&!mathPresets.some(p=>p.id===id))return false;
 return item.graphPurpose==='geometry'?visible.has('math-geometry'):visible.has('math-coordinate');
}
export type BoardEditorTargetResult={item:Item;entryId?:string;mode?:'task'|'equation'}|null;
export function resolveSelectedEditorTarget(request:Extract<BoardEditorEntryRequest,{kind:'selected'|'entry'}>,items:readonly Item[],visibleIds:ReadonlySet<string>,selectedIds:readonly string[],subject:string,realBoardUI:boolean):BoardEditorTargetResult{
 if(selectedIds.length!==1||!visibleIds.has(selectedIds[0]))return null;
 const matches=items.filter(item=>item.id===selectedIds[0]);
 if(matches.length!==1||matches[0].hidden||matches[0].locked)return null;
 const item=matches[0];
 if(request.kind==='entry'){
  if(!isSubjectBoard(item))return null;
  const tone=boardTone(item),entries=(item.subjectBoardEntries??[]).filter(entry=>entryBelongsToSubject(tone,entry)),entry=entries[request.position-1];
  if(item.graphFigureId!==`subject-board-${tone}`||!subjectToolsFor(subject).some(t=>t.id===`subject-task-${tone}`)||!entry||!entryBelongsToSubject(tone,entry)||entry.kind!==request.mode)return null;
  return {item,entryId:entry.id,mode:request.mode};
 }
 if(item.kind==='graph')return canOpenExistingGraphEntry(item,subject,realBoardUI)?{item}:null;
 if(item.kind==='fraction'&&!subjectToolsFor(subject).some(t=>t.id==='math-fractions'))return null;
 return ['text','frame','formula','fraction','table','checklist','quiz','flashcard','linkmedia','image'].includes(item.kind)?{item}:null;
}
/** Shared subject handler must select at most one matching existing worksheet.
 * Hidden/covered/locked matching selection is a refusal, never new creation. */
export function resolveSubjectWorksheetDestination(id:SubjectToolId,items:readonly Item[],visibleIds:ReadonlySet<string>,selectedIds:readonly string[]):{kind:'new'}|{kind:'existing';item:Item}|{kind:'blocked'}{
 const tone=id.startsWith('subject-task-')?id.slice('subject-task-'.length):id==='chem-formulas'||id==='chem-assignments'?'chemistry':null;
 if(!tone)return {kind:'new'};
 const matches=items.filter(item=>selectedIds.includes(item.id)&&item.graphFigureId===`subject-board-${tone}`);
 if(matches.length>1||matches.some(item=>item.hidden||item.locked||item.subjectBoardStandalone||!visibleIds.has(item.id)))return {kind:'blocked'};
 if(matches.length===1)return {kind:'existing',item:matches[0]};
 return {kind:'new'};
}
