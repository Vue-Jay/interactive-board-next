import {parseDocument,type Item} from "./boardModel";
import {assistantContextItems} from "./aiBoardDraftFlow";
import {boardLiveContent} from './boardLiveObjectEdits';
import {blockedStudentObjectEdits} from "./lektrusBoardObjectAuth";
import {checklistAddresses,legacyStudyActionMatches} from "./lektrusLiveEditorMerge";
import {isCoordinatePlane,planeRange,graphPointSnapEnabled,resolveCoordinatePointIndex} from "./coordinatePlane";

/** Only explicit, structured requests. No generic field setter, inference, or
 * answer extraction. All positions are mathematical, not board-world pixels. */
export type ObjectResponseIntent =
 | {kind:"checklist-mark";entryId:string;done:boolean}
 | {kind:"quiz-select";option:number}
 | {kind:"quiz-reveal";revealed:boolean}
 | {kind:"quiz-reset"}
 | {kind:"flashcard-face";face:"front"|"back"}
 | {kind:"flashcard-mastery";mastery:"known"|"again"}
 | {kind:"cover-open";open:boolean}
 | {kind:"cover-opacity";percent:number}
 | {kind:"coordinate-add";x:number;y:number}
 | {kind:"coordinate-move";pointId:string;x:number;y:number};
export type ResponseContext={
 items:Item[];selectedIds:string[];boardId:string;membershipEpoch:number;
 canEdit:boolean;isStudent:boolean;isBoardOwner:boolean;actorId:string;
 /** Exact native role gate for interacting with the coordinate object. */
 canEditCoordinate:boolean;createId:()=>string;
 /** Current full rendered study item, not the redacted AI context projection. */
 renderedItem?:Item;
};
type Gate=Pick<ResponseContext,"boardId"|"membershipEpoch"|"canEdit"|"isStudent"|"isBoardOwner"|"actorId"|"canEditCoordinate">;
/** Privileged local result. Never serialize or send to an AI, logs, or chat. */
type Ready={status:"ready";nextItems:Item[];changed:boolean;receipt:string;needsConfirmation:boolean};
type Transition={status:"ready";nextItems:Item[];changed:boolean;receipt:string;needsConfirmation:boolean;generatedId?:string};
/** Identity-bound private state, not cryptographic security. The native commit
 * and server role checks remain the security boundary. */
const preparedState=new WeakMap<Ready,{intent:ObjectResponseIntent;baseline:string;expected:string;generatedId?:string}>();
type Blocked={status:"blocked";message:string};
export type ResponsePrepared=Ready|Blocked;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const blocked=(message:string):Blocked=>({status:"blocked",message});
const finite=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n);
const textId=(id:unknown):id is string=>typeof id==="string"&&id.length>0&&id.length<=160;
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const exact=(v:Record<string,unknown>,...keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function validIntent(v:unknown):v is ObjectResponseIntent {
 if(!plain(v))return false;
 switch(v.kind){
  case "checklist-mark":return exact(v,"kind","entryId","done")&&textId(v.entryId)&&typeof v.done==="boolean";
  case "quiz-select":return exact(v,"kind","option")&&finite(v.option)&&Number.isInteger(v.option)&&v.option>=0&&v.option<8;
  case "quiz-reveal":return exact(v,"kind","revealed")&&typeof v.revealed==="boolean";
  case "quiz-reset":return exact(v,"kind");
  case "flashcard-face":return exact(v,"kind","face")&&(v.face==="front"||v.face==="back");
  case "flashcard-mastery":return exact(v,"kind","mastery")&&(v.mastery==="known"||v.mastery==="again");
  case "cover-open":return exact(v,"kind","open")&&typeof v.open==="boolean";
  case "cover-opacity":return exact(v,"kind","percent")&&finite(v.percent)&&Number.isInteger(v.percent)&&v.percent>=0&&v.percent<=100;
  case "coordinate-add":case "coordinate-move":return exact(v,"kind","x","y",...(v.kind==="coordinate-move"?["pointId"]:[]))&&finite(v.x)&&finite(v.y)&&(v.kind==="coordinate-add"||textId(v.pointId));
  default:return false;
 }
}
const gate=(c:Gate):Gate=>({boardId:c.boardId,membershipEpoch:c.membershipEpoch,canEdit:c.canEdit,isStudent:c.isStudent,isBoardOwner:c.isBoardOwner,actorId:c.actorId,canEditCoordinate:c.canEditCoordinate});
const snapshot=(c:ResponseContext)=>JSON.stringify({gate:gate(c),selectedIds:c.selectedIds,items:c.items,renderedItem:c.renderedItem});
const parseItem=(item:Item)=>parseDocument(JSON.stringify({version:1,title:"response",view:{x:0,y:0,zoom:1},items:[item]})).items[0];
function changedFields(a:Item,b:Item):string[]{
 const ar=a as unknown as Record<string,unknown>,br=b as unknown as Record<string,unknown>;
 return [...new Set([...Object.keys(ar),...Object.keys(br)])].filter(k=>!same(ar[k],br[k]));
}
/** The assistant follows the same committed display layer and live content
 * projection as the visible renderer, including peer shroud changes. A moving
 * target or shroud is conservatively unavailable until its pose settles. */
export function renderedObjectResponseTarget(displayed:readonly Item[],live:Readonly<Record<string,Item|undefined>>,poses:Readonly<Record<string,unknown>>,id:string|undefined):Item|undefined{
 if(!id||poses[id]||displayed.some(item=>item.kind==='cover'&&poses[item.id]))return undefined;
 const full=displayed.map(item=>boardLiveContent(item,live[item.id]));
 if(!assistantContextItems(full,true).some(item=>item.id===id))return undefined;
 const matches=full.filter(item=>item.id===id);return matches.length===1?matches[0]:undefined;
}
function target(c:ResponseContext):Item|undefined{
 if(c.selectedIds.length!==1)return;
 const id=c.selectedIds[0], matches=c.items.filter(i=>i.id===id);
 if(matches.length!==1||matches[0].locked||matches[0].hidden)return;
 if(!assistantContextItems(c.items,true).some(i=>i.id===id))return;
 return matches[0];
}
function exactGraphCoordinates(i:Item,x:number,y:number):boolean{
 const r=planeRange(i);
 if(![r.xMin,r.xMax,r.yMin,r.yMax].every(Number.isFinite)||r.xMin>=r.xMax||r.yMin>=r.yMax||
 Math.abs(x)>1e6||Math.abs(y)>1e6||x<r.xMin||x>r.xMax||y<r.yMin||y>r.yMax||
 Number(x.toFixed(4))!==x||Number(y.toFixed(4))!==y)return false;
 // Never silently snap the requested value to a different position.
 if(graphPointSnapEnabled(i)){
  const s=Math.max(.1,i.graphGridStep??1);
  if(!Number.isFinite(s)||Number((Math.round(x/s)*s).toFixed(4))!==x||Number((Math.round(y/s)*s).toFixed(4))!==y)return false;
 }
 return true;
}
function transition(intent:unknown,c:ResponseContext):Transition|Blocked {
 if(!validIntent(intent))return blocked("Неподдерживаемая или неоднозначная команда.");
 if(!c.canEdit||!textId(c.boardId)||!textId(c.actorId)||!Number.isSafeInteger(c.membershipEpoch)||c.membershipEpoch<0)return blocked("Редактирование недоступно.");
 const item=target(c);
 if(!item)return blocked("Выберите один доступный незаблокированный объект.");
 // No response data is advertised before the native definition/answer fence.
 if(!c.renderedItem||c.renderedItem.id!==item.id||c.renderedItem.kind!==item.kind||c.renderedItem.hidden||c.renderedItem.locked)return blocked("Объект изменился или ещё не отображён.");
 if(["quiz","checklist","flashcard"].includes(item.kind)){
  if(!legacyStudyActionMatches(item,c.renderedItem))return blocked("Задание изменилось или ещё не отображено.");
 }else if(changedFields(item,c.renderedItem).length)return blocked("Видимая версия объекта ещё не совпадает с текущей моделью.");
 try{if(changedFields(parseItem(item),item).length)return blocked("Исходный объект не соответствует сохранённому формату.");}
 catch{return blocked("Объект не прошёл проверку формата доски.");}
 let next:Item={...item},allowed:string[]=[],receipt="",needsConfirmation=false,generatedId:string|undefined;
 switch(intent.kind){
 case "checklist-mark":{
  if(item.kind!=="checklist"||!item.checklistItems?.length||item.checklistDone?.length!==item.checklistItems.length)return blocked("Выберите чек-лист.");
  const ids=checklistAddresses(item.checklistItems,item.checklistEntryIds);
  if(new Set(ids).size!==ids.length||!ids.includes(intent.entryId))return blocked("Пункт не найден однозначно.");
  next.checklistDone=item.checklistDone.map((v,index)=>index===ids.indexOf(intent.entryId)?intent.done:v);
  allowed=["checklistDone"];receipt=intent.done?"Пункт отмечен":"Отметка снята";break;
 }
 case "quiz-select":{
  if(item.kind!=="quiz"||!item.quizOptions||intent.option>=item.quizOptions.length)return blocked("Вариант не существует.");
  next.quizSelected=intent.option;next.quizRevealed=false;
  allowed=["quizSelected","quizRevealed"];receipt="Выбран вариант "+String.fromCharCode(65+intent.option);break;
 }
 case "quiz-reveal":case "quiz-reset":{
  if(item.kind!=="quiz"||c.isStudent)return blocked("Это действие доступно преподавателю.");
  next.quizRevealed=intent.kind==="quiz-reveal"&&intent.revealed;
  if(intent.kind==="quiz-reset")delete next.quizSelected;
  allowed=["quizSelected","quizRevealed"];receipt=intent.kind==="quiz-reset"?"Ответ сброшен":intent.revealed?"Ответ показан на доске":"Ответ скрыт";
  needsConfirmation=intent.kind==="quiz-reset"||intent.revealed;break;
 }
 case "flashcard-face":{
  if(item.kind!=="flashcard")return blocked("Выберите карточку.");
  next.flashcardFlipped=intent.face==="back";
  allowed=["flashcardFlipped"];receipt=intent.face==="back"?"Карточка перевёрнута на обратную сторону":"Показана лицевая сторона";break;
 }
 case "flashcard-mastery":{
  if(item.kind!=="flashcard")return blocked("Выберите карточку.");
  next.flashcardMastery=intent.mastery;next.flashcardFlipped=false;
  allowed=["flashcardMastery","flashcardFlipped"];receipt=intent.mastery==="known"?"Карточка отмечена: знаю":"Карточка отмечена: повторить";break;
 }
 case "cover-open":case "cover-opacity":{
  if(item.kind!=="cover"||c.isStudent)return blocked("Шторку может изменять преподаватель.");
  if(intent.kind==="cover-open"){
   next.coverOpen=intent.open;
   if(!intent.open&&item.coverOpacity===0)next.coverOpacity=1;
  }else{
   next.coverOpacity=intent.percent/100;next.coverOpen=intent.percent===0;
  }
  allowed=["coverOpen","coverOpacity"];receipt=intent.kind==="cover-opacity"?"Непрозрачность: "+intent.percent+"%":intent.open?"Шторка открыта":"Шторка закрыта";
  needsConfirmation=next.coverOpen===true||(next.coverOpacity??1)<(item.coverOpacity??1);break;
 }
 case "coordinate-add":case "coordinate-move":{
  if(!c.canEditCoordinate||!isCoordinatePlane(item)||item.schoolDiagram||item.subjectBoardEntries||item.scienceCircuit||item.scienceMechanics||item.scienceOptics||item.scienceLabBench||item.scienceAtomModel||!exactGraphCoordinates(item,intent.x,intent.y))
   return blocked("Координата недоступна на выбранной плоскости. Проверьте диапазон и привязку.");
  const points=item.graphPoints??[];
  const ids=points.flatMap(p=>p.id?[p.id]:[]);
  if(new Set(ids).size!==ids.length)return blocked("Идентификаторы точек неоднозначны.");
  if(item.graphConstraints?.length||item.graphSegments?.length||item.graphPolygons?.length||item.graphCircles?.length||item.graphAngles?.length||item.graphMidpoints?.length)return blocked("Связанные точки требуют редактора геометрии.");
  if(intent.kind==="coordinate-add"){
   if(points.length>=40||points.some(p=>p.x===intent.x&&p.y===intent.y))return blocked("Точка уже существует или достигнут предел.");
   const id=c.createId();if(!textId(id)||points.some(p=>p.id===id))return blocked("Не удалось создать уникальную точку.");
   generatedId=id;next.graphPoints=[...points,{id,x:intent.x,y:intent.y,label:"",color:"#111111"}];
  }else{
   const matches=points.flatMap((p,index)=>p.id===intent.pointId?[index]:[]);
   if(matches.length!==1)return blocked("Точка не найдена однозначно.");
   const index=resolveCoordinatePointIndex(points,points,matches[0]);
   // Complex point collections use geometry-specific transition adapters.
   if(index<0||points.some((p,j)=>j!==index&&p.x===intent.x&&p.y===intent.y))return blocked("Изменение не поддерживается для связанных точек.");
   next.graphPoints=points.map((p,j)=>j===index?{...p,x:intent.x,y:intent.y}:p);
  }
  allowed=["graphPoints"];receipt="Точка ("+intent.x+"; "+intent.y+")";break;
 }
 }
 if(changedFields(item,next).some(k=>!allowed.includes(k)))return blocked("Непредусмотренное изменение объекта.");
 if(c.isStudent&&!c.isBoardOwner&&blockedStudentObjectEdits([item],[next],c.actorId).length)return blocked("Действие защищено преподавателем.");
 try{
  const a=parseItem(item),b=parseItem(next);
  // No metadata loss nor clamped/rewritten requested fields.
  if(changedFields(a,b).some(k=>!allowed.includes(k))||changedFields(b,next).length)return blocked("Изменение не совпадает с форматом доски.");
 }catch{return blocked("Объект не прошёл проверку формата доски.");}
 const resultItems=c.items.map(i=>i.id===item.id?next:i);
 const changed=!same(next,item);
 return {status:"ready",nextItems:resultItems,changed,receipt,needsConfirmation,generatedId};
}
export function prepareObjectResponse(intent:unknown,c:ResponseContext):ResponsePrepared{
 if(!validIntent(intent))return blocked("Неподдерживаемая или неоднозначная команда.");
 const captured={...intent} as ObjectResponseIntent;
 const result=transition(captured,c);
 if(result.status==="blocked")return result;
 const {generatedId,...ready}=result;
 preparedState.set(ready,{intent:captured,baseline:snapshot(c),expected:JSON.stringify(ready.nextItems),generatedId});
 return ready;
}
/** Call with the CURRENT membership, rendered study item, selection and
 * durable board snapshot immediately before the single native commit.
 * Cancellation is no commit. The original READY identity and intent are
 * private; a caller cannot substitute an altered receipt/confirmation or
 * predicted result by rebuilding public fields. */
export function validateObjectResponse(prepared:Ready,c:ResponseContext,confirmed=false):boolean{
 const state=preparedState.get(prepared);if(!state||!c.canEdit||state.baseline!==snapshot(c))return false;
 const result=transition(state.intent,{...c,createId:()=>state.generatedId??""});
 if(result.status!=="ready"||result.needsConfirmation&&!confirmed)return false;
 return result.changed===prepared.changed&&result.receipt===prepared.receipt&&
 result.needsConfirmation===prepared.needsConfirmation&&state.expected===JSON.stringify(result.nextItems)&&
 state.expected===JSON.stringify(prepared.nextItems);
}
/** Local acceptance only; server receipt/persisted/reload is an independent gate. */
export function verifyObjectResponseReadback(prepared:Ready,items:Item[]):boolean{
 const state=preparedState.get(prepared);
 return !!state&&state.expected===JSON.stringify(prepared.nextItems)&&state.expected===JSON.stringify(items);
}
