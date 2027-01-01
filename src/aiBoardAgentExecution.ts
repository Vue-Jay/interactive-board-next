import {stageBoardGroupTransform} from './aiBoardGroupTransform';
import {stageBoardImageCrop} from './aiBoardImageCrop';
import {stageBoardLayoutNative} from './aiBoardLayoutNative';
import {stageRichText,prepareBoardBackgroundAction,type BackgroundContext,type BackgroundPrepared} from './aiBoardStyleBackground';
import {stageFrameAction} from './aiBoardFrameActions';
import {stageBoundConnector,validateBoundConnectorTranslation} from './aiBoardBoundConnectors';
import {prepareBoardClipboardPaste,type ClipboardSlot,type ClipboardContext} from './aiBoardClipboard';
import {stageNativeCoreAction,type NativeCoreContext} from './aiBoardNativeCore';
import { stroke,parseDocument,type Item,type Point } from './boardModel';
import { normalizeInkPreferences,withInkSetting,type InkPreferences } from './inkPreferences';
import { resizeStickerInk } from './stickerInk';
import type { BoardAgentAction, BoardAgentPlan } from './aiBoardAgentPlan';
import type { BoardAssistantCommand, BoardAssistantMutationCommand } from './aiBoardAssistant';
import { applyBoardAssistantMutation,createBoardAssistantObject } from './aiBoardAssistant';
import { blockedBoardItemRemovals,blockedStudentObjectEdits,blockedBoardImageCrops,stampNewBoardItemAuthors } from './lektrusBoardObjectAuth';
import { STUDENT_PROTECTED_OBJECT_KINDS } from './lektrusBoardRolePreview';
import { syncBoundConnectors } from './boardConnectorProjection';
import { compileGraphExpression } from './lektrusGraphExpression';

export type BoardAgentTool=Extract<BoardAgentAction,{kind:'tool'}>['tool'];
export type BoardAgentCamera=Extract<BoardAgentAction,{kind:'camera'}>['action'];
export type BoardAgentExecutionContext={
  items:Item[];
  /** The existing role-safe projection. Raw hidden fields never enter matching. */
  visibleItems:(items:Item[])=>Item[];
  selectedIds:string[];
  center:Point;
  createId:()=>string;
  canEdit:boolean;
  isStudent:boolean;
  canChangeObjectLocks:boolean;
  actorId:string;
  isBoardOwner:boolean;
  canCreateKind:(kind:Item['kind'])=>boolean;
  canUseTool:(tool:BoardAgentTool)=>boolean;
  inkPreferences?:InkPreferences;
  nativeCore?:NativeCoreContext;
  background?:BackgroundContext;
  clipboard?:{slot:ClipboardSlot|null;context:ClipboardContext};
};
export type BoardAgentInkSetting=Extract<BoardAgentAction,{kind:'ink-setting'}>;
export type BoardAgentCameraParameters={dx?:number;dy?:number;zoom?:number};
export type BoardAgentReady={
  status:'ready'; nextItems:Item[];selectedIds:string[];tool?:BoardAgentTool;camera?:BoardAgentCamera;
  changed:boolean;receipt:string[];baseline:string;expectedSnapshot:string;expectedEffectsSnapshot:string;needsConfirmation:boolean;removedIds:string[];
  cameraParameters?:BoardAgentCameraParameters;settings?:BoardAgentInkSetting[];nativeStamp?:string;nativeErase?:boolean;clipboardToken?:string;clipboardOrdinal?:number;background?:BackgroundPrepared;richText?:boolean;nativeCompound?:'text';nativeLayout?:boolean;nativeCrop?:boolean;nativeGroupTransform?:boolean;
};
export type BoardAgentExecutionResult=BoardAgentReady|{status:'blocked';message:string};

const mutationKinds=new Set<BoardAssistantCommand['kind']>(['rename','move','resize','delete','duplicate','rotate','reset-rotation','layer','lock','unlock','hide','show','group','ungroup','align','distribute','equalize']);
const creationKinds=new Set<BoardAssistantCommand['kind']>(['create-sticky','create-text','create-checklist','create-formula','create-table','create-chart','create-quiz','create-flashcard','create-fraction','create-frame','create-shape','create-graph','create-instrument','create-cover','create-connector','create-ink']);
const tools=new Set<BoardAgentTool>(['select','pen','marker','eraser','hand','lasso','sticky','text','shape','connector','frame','table','formula','graph','checklist','quiz','flashcard','cover','media','linkmedia']);
const toolLabels:Record<BoardAgentTool,string>={select:'выделение',pen:'карандаш',marker:'маркер',eraser:'ластик',hand:'рука',lasso:'лассо',sticky:'заметка',text:'текст',shape:'фигура',connector:'соединитель',frame:'фрейм',table:'таблица',formula:'формула',graph:'график',checklist:'список',quiz:'тест',flashcard:'карточка',cover:'шторка',media:'вложения',linkmedia:'медиа-ссылка'};
const cameras=new Set<BoardAgentCamera>(['fit-all','fit-selected','zoom-in','zoom-out','reset','pan','zoom-exact']);
const shapeKinds=new Set(['rectangle','square','rounded','ellipse','circle','diamond','triangle','rightTriangle','parallelogram','trapezoid','pentagon','hexagon','star','arrow']);
const worldNumber=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=100000;
const dimension=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=24&&x<=4000;
const worldRect=(x:number,y:number,width:number,height:number)=>worldNumber(x)&&worldNumber(y)&&worldNumber(x+width)&&worldNumber(y+height);
const exactCent=(x:number)=>Math.abs(x-Math.round(x*100)/100)<=1e-8;
const hexColor=(x:unknown):x is string=>typeof x==='string'&&/^#[\da-f]{6}$/iu.test(x);
const inkWeight=(tool:'pen'|'marker',x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=(tool==='pen'?.5:1)&&x<=(tool==='pen'?22:48)&&Number.isInteger(x*2);
const isInk=(item:Item):item is Item&{kind:'pen'|'marker'}=>item.kind==='pen'||item.kind==='marker';
const sizeKinds=new Set<Item['kind']>(['shape','text','sticky','frame','formula','table','checklist','quiz','flashcard','cover','fraction','linkmedia']);
const colorKinds=new Set<Item['kind']>(['text','sticky','shape','frame','connector','formula','checklist','quiz','flashcard','cover','pen','marker']);
const fontRanges:Partial<Record<Item['kind'],[number,number]>>={text:[10,96],sticky:[10,96],formula:[12,96],table:[9,32],checklist:[10,32],quiz:[10,32],flashcard:[10,48],cover:[10,48]};
const textStyleKeys=new Set(['fontWeight','fontStyle','textAlign']);
const frameChildren=(frame:Item,items:readonly Item[])=>items.filter(item=>item.id!==frame.id&&item.kind!=='frame'&&!item.hidden&&item.x+item.width/2>=frame.x&&item.x+item.width/2<=frame.x+frame.width&&item.y+item.height/2>=frame.y&&item.y+item.height/2<=frame.y+frame.height);
const styleKeys=new Set(['color','fontSize','fontWeight','fontStyle','textAlign','weight']);
const textDefaults={textAlign:'left',fontWeight:'normal',fontStyle:'normal',textDecoration:'none',textList:'none',lineHeight:1.45} as const;
const effectsSnapshot=(result:Pick<BoardAgentReady,'selectedIds'|'tool'|'camera'|'cameraParameters'|'settings'|'changed'|'needsConfirmation'|'removedIds'|'receipt'|'nativeStamp'|'nativeErase'|'clipboardToken'|'clipboardOrdinal'|'background'|'richText'|'nativeCompound'|'nativeLayout'|'nativeCrop'|'nativeGroupTransform'>)=>JSON.stringify([result.selectedIds,result.tool??null,result.camera??null,result.cameraParameters??null,result.settings??[],result.changed,result.needsConfirmation,result.removedIds,result.receipt,result.nativeStamp??null,result.nativeErase??false,result.clipboardToken??null,result.clipboardOrdinal??null,result.background??null,result.richText??false,result.nativeCompound??null,result.nativeLayout??false,result.nativeCrop??false,result.nativeGroupTransform??false]);
function sameWorldPath(item:Item,path:readonly Point[]){return item.points?.length===path.length&&item.points.every((point,i)=>Math.abs(item.x+point.x-path[i].x)<=1e-8&&Math.abs(item.y+point.y-path[i].y)<=1e-8);}
function canonicalForNew(item:Item):Item|null {
  // New exact geometry must survive the real document parser unchanged in
  // meaning, not merely look right before the first reload.
  try {return parseDocument(JSON.stringify({version:1,title:'',view:{x:0,y:0,zoom:1},items:[item]})).items[0]??null;}catch{return null;}
}
type CreationCommand=Parameters<typeof createBoardAssistantObject>[0];
const blocked=(message:string):BoardAgentExecutionResult=>({status:'blocked',message});
const same=(a:unknown,b:unknown)=>a===b||JSON.stringify(a)===JSON.stringify(b);
const unique=(ids:readonly string[])=>ids.length===new Set(ids).size;
const finiteGeometry=(item:Item)=>[item.x,item.y,item.width,item.height].every(Number.isFinite)&&item.width>0&&item.height>0;
const normalizedText=(text:string)=>text.trim().replace(/\s+/gu,' ').toLocaleLowerCase('ru-RU');
function exactQuery(query:string):string {
  const text=query.trim();
  const quotes:Record<string,string>={'«':'»','"':'"',"'":"'",'“':'”','‘':'’'};
  return normalizedText(text.length>1&&quotes[text[0]]===text.at(-1)?text.slice(1,-1):text);
}
function exactMatches(items:readonly Item[],query:string):Item[] {
  const expected=exactQuery(query);
  if(!expected)return [];
  return items.filter(item=>[item.id,item.text,item.name,item.mediaTitle].some(value=>typeof value==='string'&&normalizedText(value)===expected));
}
function snapshot(items:readonly Item[],selectedIds:readonly string[]):string {
  return JSON.stringify([items,selectedIds]);
}
function actualChangeIds(before:readonly Item[],after:readonly Item[]):Set<string> {
  const first=new Map(before.map(item=>[item.id,item]));
  const last=new Map(after.map(item=>[item.id,item]));
  const ids=new Set<string>();
  for(const [id,item] of first)if(!last.has(id)||!same(item,last.get(id)))ids.add(id);
  for(const id of last.keys())if(!first.has(id))ids.add(id);
  return ids;
}
const protectedForStudent=(item:Item)=> (STUDENT_PROTECTED_OBJECT_KINDS as readonly string[]).includes(item.kind);
function commandIsWellFormed(command:BoardAssistantCommand):boolean {
  // Parser constructs these commands, but bound numerical work again before
  // staging any operation, rather than relying on a skipped/clamped mutation.
  if('text' in command&&(typeof command.text!=='string'||command.text.length>3000))return false;
  if('query' in command&&(typeof command.query!=='string'||command.query.length>3000))return false;
  if(command.kind==='move')return ['left','right','up','down','center'].includes(command.direction);
  if(command.kind==='layer')return ['front','back','forward','backward'].includes(command.direction);
  if(command.kind==='align')return ['left','center-x','right','top','center-y','bottom'].includes(command.direction);
  if(command.kind==='distribute')return ['x','y'].includes(command.axis);
  if(command.kind==='equalize')return ['width','height','both'].includes(command.axis);
  if(command.kind==='resize')return ['larger','smaller','wider','narrower','taller','shorter'].includes(command.direction)&&Number.isFinite(command.percent)&&command.percent>=5&&command.percent<=300;
  if(command.kind==='rotate')return Number.isFinite(command.degrees)&&Math.abs(command.degrees)<=360&&command.degrees!==0;
  if(command.kind==='create-fraction')return Number.isSafeInteger(command.numerator)&&Number.isSafeInteger(command.denominator)&&command.numerator>=0&&command.denominator>0&&command.numerator<=command.denominator&&command.denominator<=1000&&['circle','bar'].includes(command.mode);
  if(command.kind==='create-quiz')return typeof command.question==='string'&&command.question.length<=1500&&Array.isArray(command.options)&&command.options.length>=2&&command.options.length<=6&&command.options.every(s=>typeof s==='string'&&s.length<=500)&&Number.isSafeInteger(command.correct)&&command.correct>=0&&command.correct<command.options.length&&typeof command.explanation==='string'&&command.explanation.length<=1200;
  if(command.kind==='create-flashcard')return typeof command.front==='string'&&command.front.length<=1500&&typeof command.back==='string'&&command.back.length<=2000;
  if(command.kind==='create-graph')return typeof command.title==='string'&&command.title.length<=100&&typeof command.expression==='string'&&command.expression.length<=500&&!!compileGraphExpression(command.expression);
  if(command.kind==='create-chart')return typeof command.title==='string'&&command.title.length<=100&&['bar','line','pie'].includes(command.chartStyle)&&command.text.split(/[\n;]+/u).filter(s=>s.trim()).length<=12&&command.text.split(/[\n;]+/u).every(row=>row.split(/[|=:\-—–]/u)[0].trim().length<=80);
  if(command.kind==='create-shape')return ['rectangle','square','rounded','ellipse','circle','diamond','triangle','rightTriangle','parallelogram','trapezoid','pentagon','hexagon','star','arrow'].includes(command.shape);
  if(command.kind==='create-instrument')return ['ruler','triangle','protractor'].includes(command.instrumentType);
  if(command.kind==='create-ink')return ['pen','marker'].includes(command.tool)&&['horizontal','vertical','diagonal'].includes(command.direction);
  if(command.kind==='create-connector')return command.text.length<=120;
  if(command.kind==='create-checklist')return command.text.split(/[\n;]+/u).filter(s=>s.trim()).length<=30;
  if(command.kind==='create-table')return command.text.split(/[\n;]+/u).filter(s=>s.trim()).length<=20&&command.text.split(/[\n;]+/u).every(row=>row.split(/[\t|]/u).length<=12&&row.split(/[\t|]/u).every(cell=>cell.length<=2000));
  return true;
}

/**
 * Stage entirely in memory. No board setters, no commit, no network, no
 * asynchronous side effects. One rejected action invalidates the whole plan.
 * The caller commits nextItems exactly once only after the baseline and live
 * membership permission are revalidated (and confirmation if required).
 */
export function prepareBoardAgentPlan(plan:BoardAgentPlan,context:BoardAgentExecutionContext):BoardAgentExecutionResult {
  try {
    if(!context.canEdit||typeof context.actorId!=='string'||!context.actorId)return blocked('Доска недоступна для изменения.');
    if(!Array.isArray(plan.actions)||!plan.actions.length||plan.actions.length>8)return blocked('Слишком много действий или пустой план. Ничего не изменено.');
    if(plan.actions.some(action=>action.kind==='select'&&action.target==='all')&&plan.actions.some(action=>action.kind==='board-command'&&action.command.kind==='delete'))return blocked('Не объединяю выбор всей доски с удалением. Выделите только конкретные объекты.');
    if(![context.center.x,context.center.y].every(Number.isFinite)||context.items.length>10000||!unique(context.items.map(item=>item.id))||!unique(context.selectedIds))return blocked('Не удалось однозначно определить состояние доски.');
    const baseline=snapshot(context.items,context.selectedIds);
    if(baseline.length>8_000_000)return blocked('Состояние доски слишком велико для безопасного составного действия.');
    const nativeTextCompound=plan.nativeCompound==='text';
    const compoundFields=new Set(['color','fontSize','fontWeight','fontStyle','textAlign','textDecoration','textList','lineHeight']);
    const valueOf=(item:Item,key:string)=>item[key as keyof Item]??({...textDefaults,color:'#202124',fontSize:20} as Record<string,unknown>)[key];
    let compoundTarget:Item|undefined;
    if(nativeTextCompound){
      const native=context.nativeCore,v=native?.viewport,id=context.selectedIds.length===1?context.selectedIds[0]:undefined;
      compoundTarget=context.items.find(item=>item.id===id);
      if(!native||!native.stamp||!v||!Object.values(v).every(Number.isFinite)||!compoundTarget||compoundTarget.kind!=='text'||!/^[A-Za-z0-9:_-]{1,80}$/.test(compoundTarget.id)||native.textTarget?.id!==id||!native.visibleIds.has(id!)||!context.visibleItems(context.items).some(i=>i.id===id)||!native.canTransform(compoundTarget)||compoundTarget.hidden||compoundTarget.locked||compoundTarget.groupId||compoundTarget.rotation||!finiteGeometry(compoundTarget)||context.isStudent&&compoundTarget.createdBy!==context.actorId||compoundTarget.x<v.left||compoundTarget.y<v.top||compoundTarget.x+compoundTarget.width>v.right||compoundTarget.y+compoundTarget.height>v.bottom||context.items.some(i=>i.kind==='connector'&&(i.connectorStartBinding?.itemId===id||i.connectorEndBinding?.itemId===id)||i.kind==='frame'&&frameChildren(i,context.items).some(child=>child.id===id)))return blocked('Выберите один полностью видимый обычный текст вне группы, фрейма и связанных объектов.');
      if(plan.actions.length<2||plan.actions.length>5||!plan.actions.some(a=>a.kind==='rich-text')||!plan.actions.every(a=>a.kind==='rich-text'||a.kind==='style'&&a.target==='selected-text'&&Object.keys(a.patch??{}).length===1&&Object.keys(a.patch??{}).every(k=>['color','fontSize','fontWeight','fontStyle','textAlign'].includes(k))))return blocked('В таком плане допустимы только 2–5 команд оформления одного текста.');
    }else if(plan.nativeCompound!==undefined||plan.actions.length>1&&plan.actions.some(a=>a.kind==='rich-text'))return blocked('Составное нативное оформление требует отдельного точного плана.');
    let staged=context.items.slice();
    let selectedIds=context.selectedIds.slice();
    let tool:BoardAgentTool|undefined;
    let camera:BoardAgentCamera|undefined;
    let cameraParameters:BoardAgentCameraParameters|undefined;
    const settings:BoardAgentInkSetting[]=[];
    let effectiveInk=normalizeInkPreferences(context.inkPreferences);
    let mutationCount=0;
    let hasDelete=false;let nativeStamp:string|undefined;let nativeErase=false;let clipboardToken:string|undefined,clipboardOrdinal:number|undefined;let background:BackgroundPrepared|undefined;let richText=false;let nativeLayout=false;let nativeCrop=false;let nativeGroupTransform=false;
    let nextCreateX=context.center.x;
    const reserved=new Set(staged.map(item=>item.id));
    const receipt:string[]=[];
    const freshId=()=>{
      const id=context.createId();
      if(typeof id!=='string'||!id||id.length>200||reserved.has(id))throw Error('Не удалось выделить уникальный идентификатор нового объекта.');
      reserved.add(id);return id;
    };
    const projected=(includeHidden=false)=>{
      // For an explicit teacher-only show action, use precisely the existing
      // hidden-object semantics. Student projections never reveal hidden data.
      if(includeHidden&&!context.isStudent)return staged.filter(item=>item.hidden);
      const liveIds=new Set(staged.filter(item=>!item.hidden).map(item=>item.id));
      return context.visibleItems(staged).filter(item=>liveIds.has(item.id)&&!item.hidden);
    };
    const stageUpdate=(next:Item[],allowedIds:Set<string>):string|null=>{
      if(next.length>10000||!unique(next.map(item=>item.id)))return 'Получены неоднозначные идентификаторы объектов.';
      // Apply the exact same normalization/author stamping as BoardApp.commit.
      // Reject implicit writes to untargeted connectors or any third object;
      // never silently include a hidden/locked/dependent object in a plan.
      const normalized=stampNewBoardItemAuthors(staged,syncBoundConnectors(next),context.actorId);
      const changes=actualChangeIds(staged,normalized);
      if([...changes].some(id=>!allowedIds.has(id)))return 'Действие затронуло бы объект вне явно выбранного набора (например, связанную стрелку). Уточните набор.';
      if(normalized.some(item=>changes.has(item.id)&&!finiteGeometry(item)))return 'Получена некорректная геометрия объекта.';
      if(blockedBoardItemRemovals(staged,normalized,context.actorId,context.isStudent,context.isBoardOwner).length||blockedBoardImageCrops(staged,normalized,context.actorId,context.isStudent,context.isBoardOwner).length||
        context.isStudent&&!context.isBoardOwner&&blockedStudentObjectEdits(staged,normalized,context.actorId).length)return 'Одно из действий требует недоступных прав. Ничего не изменено.';
      staged=normalized;
      return null;
    };
    const exactSelection=(single=false):Item[]|null=>{
      if(!selectedIds.length||!unique(selectedIds)||selectedIds.length>250||single&&selectedIds.length!==1)return null;
      const available=new Set(projected().map(item=>item.id)),wanted=new Set(selectedIds);
      if(selectedIds.some(id=>!available.has(id)))return null;
      const items=staged.filter(item=>wanted.has(item.id));
      if(items.length!==wanted.size||items.some(item=>item.hidden||item.locked||!finiteGeometry(item)||context.isStudent&&protectedForStudent(item)))return null;
      return items;
    };
    for(const [index,action] of plan.actions.entries()){
      const step=`Шаг ${index+1}`;
      if(action.kind==='group-transform'){
        if(plan.actions.length!==1||!context.nativeCore||!context.canUseTool('select'))return blocked('Изменение группы требует отдельной команды доступного редактора.');
        const native=stageBoardGroupTransform(action,staged,selectedIds,context.nativeCore,context.isStudent);if(typeof native==='string')return blocked(native);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(native.receipt);nativeStamp=context.nativeCore.stamp;nativeGroupTransform=true;mutationCount++;hasDelete=true;continue;
      }
      if(action.kind==='image-crop'){
        if(plan.actions.length!==1||!context.nativeCore||!context.canUseTool('media'))return blocked('Обрезка требует отдельной команды доступного редактора.');
        const native=stageBoardImageCrop(action,staged,selectedIds,context.nativeCore,context.actorId,context.isStudent,context.isBoardOwner);if(typeof native==='string')return blocked(native);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(native.receipt);nativeStamp=context.nativeCore.stamp;nativeCrop=true;mutationCount++;hasDelete=true;continue;
      }
      if(action.kind==='frame-around'||action.kind==='pdf-spread'){
        if(plan.actions.length!==1||!context.nativeCore||!context.canUseTool(action.kind==='frame-around'?'frame':'media'))return blocked('Это действие требует отдельной команды доступного редактора.');
        const native=stageBoardLayoutNative(action,staged,selectedIds,context.nativeCore,context.actorId,context.isStudent,context.canCreateKind,freshId);if(typeof native==='string')return blocked(native);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(native.receipt);nativeStamp=context.nativeCore.stamp;nativeLayout=true;mutationCount++;hasDelete=true;continue;
      }
      if(action.kind==='rich-text'){
        if(plan.actions.length!==1&&!nativeTextCompound||!context.nativeCore)return blocked('Оформление текста требует отдельной команды доступного редактора.');
        const native=stageRichText(action,staged,selectedIds,context.nativeCore,context.isStudent,context.actorId);if(typeof native==='string')return blocked(native);
        if(nativeTextCompound&&!native.affected.size)return blocked(`${step}: текст уже имеет это оформление. Весь план оставлен без изменений.`);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(nativeTextCompound?`${step} (предпросмотр): ${{textDecoration:'подчёркивание',textList:'список',lineHeight:'межстрочный интервал'}[action.field]} → ${action.value}.`:native.receipt);nativeStamp=context.nativeCore.stamp;richText=true;mutationCount++;continue;
      }
      if(action.kind==='background-action'){
        if(plan.actions.length!==1||!context.nativeCore||!context.background)return blocked('Фон требует отдельной команды доступного редактора.');
        const proposed=prepareBoardBackgroundAction(action,context.background);if(typeof proposed==='string')return blocked(proposed);
        background=proposed;receipt.push(proposed.receipt);nativeStamp=context.nativeCore.stamp;hasDelete=proposed.confirm;continue;
      }
      if(action.kind==='frame-action'){
        if(plan.actions.length!==1||!context.nativeCore||!context.canUseTool('frame')||!context.canCreateKind('frame'))return blocked('Фрейм требует отдельной команды доступного редактора.');
        const native=stageFrameAction(action,staged,selectedIds,context.nativeCore,context.isStudent);if(typeof native==='string')return blocked(native);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(native.receipt);nativeStamp=context.nativeCore.stamp;mutationCount++;hasDelete=native.confirm;continue;
      }
      if(action.kind==='bound-connector'){
        if(plan.actions.length!==1||!context.nativeCore||!context.canUseTool('connector')||!context.canCreateKind('connector'))return blocked('Привязанный соединитель требует отдельной команды доступного редактора.');
        const native=stageBoundConnector(action,staged,selectedIds,context.nativeCore,context.isStudent,freshId);if(typeof native==='string')return blocked(native);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(native.receipt);nativeStamp=context.nativeCore.stamp;mutationCount++;hasDelete=true;continue;
      }
      if(action.kind==='clipboard-paste'){
        if(plan.actions.length!==1||!context.nativeCore||!context.clipboard)return blocked('Буфер доски недоступен.');
        const source=context.clipboard.context;if(source.items!==context.items||!same(source.selectedIds,context.selectedIds)||source.actorId!==context.actorId||source.isStudent!==context.isStudent||source.canEdit!==context.canEdit)return blocked('Состояние буфера изменилось.');
        const pasted=prepareBoardClipboardPaste(context.clipboard.slot,source);if(typeof pasted==='string')return blocked(pasted);
        const issue=stageUpdate(pasted.next,pasted.affected);if(issue)return blocked(issue);
        selectedIds=pasted.selectedIds;receipt.push(pasted.receipt);nativeStamp=context.nativeCore.stamp;clipboardToken=pasted.token;clipboardOrdinal=pasted.ordinal;mutationCount++;hasDelete=true;continue;
      }
      if(action.kind==='erase-path'||action.kind==='pdf-page'){
        if(plan.actions.length!==1||!context.nativeCore||action.kind==='erase-path'&&!context.canUseTool('eraser'))return blocked('Это действие требует отдельной точной команды и текущего видимого редактора.');
        const native=stageNativeCoreAction(action,staged,selectedIds,context.nativeCore,context.actorId,context.isStudent,context.isBoardOwner,context.canCreateKind,freshId);
        if(typeof native==='string')return blocked(native);
        const issue=stageUpdate(native.next,native.affected);if(issue)return blocked(issue);
        selectedIds=native.selectedIds;receipt.push(native.receipt);nativeStamp=context.nativeCore.stamp;nativeErase=action.kind==='erase-path';mutationCount++;hasDelete=native.confirm;continue;
      }
      if(action.kind==='tool'){
        if(tool||!tools.has(action.tool)||!context.canUseTool(action.tool))return blocked(`${step}: инструмент недоступен.`);
        tool=action.tool;
        // Native BoardApp clears object selection when switching away from
        // select/lasso. Stage that exact UI effect instead of expecting a
        // stale selection after the tool-change layout/effect cycle.
        if(tool!=='select'&&tool!=='lasso'){
          if(plan.actions.slice(index+1).some(later=>later.kind!=='camera'&&later.kind!=='ink-setting'))return blocked(`${step}: после выбора инструмента рисования или создания допустимы только настройки кисти и вид камеры. Выберите этот инструмент после изменения объектов.`);
          selectedIds=[];
        }
        receipt.push(`${step}: выбран инструмент «${toolLabels[tool]}»${tool!=='select'&&tool!=='lasso'?'; выделение снято':''}.`);continue;
      }
      if(action.kind==='camera'){
        if(!cameras.has(action.action)||camera||index!==plan.actions.length-1)return blocked(`${step}: действие камеры должно быть единственным и последним в плане.`);
        const visible=projected();
        if(action.action==='fit-selected'&&(!selectedIds.length||!selectedIds.every(id=>visible.some(item=>item.id===id&&finiteGeometry(item)))))return blocked(`${step}: нет выделенных объектов для показа.`);
        if(action.action==='fit-all'&&(!visible.length||visible.some(item=>!finiteGeometry(item))))return blocked(`${step}: нет доступных объектов для показа.`);
        camera=action.action;
        if(camera==='pan'){
          if(typeof action.dx!=='number'||typeof action.dy!=='number'||!Number.isFinite(action.dx)||!Number.isFinite(action.dy)||Math.abs(action.dx)>3000||Math.abs(action.dy)>3000||action.dx===0&&action.dy===0||action.zoom!==undefined)return blocked(`${step}: требуется точное допустимое смещение экрана.`);
          cameraParameters={dx:action.dx,dy:action.dy};receipt.push(`${step}: сдвиг изображения доски dx=${action.dx}, dy=${action.dy} экранных пикселей.`);
        }else if(camera==='zoom-exact'){
          if(typeof action.zoom!=='number'||!Number.isFinite(action.zoom)||action.zoom<.1||action.zoom>8||action.dx!==undefined||action.dy!==undefined)return blocked(`${step}: масштаб должен быть от 10 до 800 процентов.`);
          cameraParameters={zoom:action.zoom};receipt.push(`${step}: масштаб ${action.zoom*100}%.`);
        }else{
          if(action.dx!==undefined||action.dy!==undefined||action.zoom!==undefined)return blocked(`${step}: лишние параметры камеры.`);
          receipt.push(`${step}: камера: ${({'fit-all':'показать все доступные объекты','fit-selected':'показать выделение','zoom-in':'приблизить','zoom-out':'отдалить',reset:'сбросить вид'} as const)[camera]}.`);
        }continue;
      }
      if(action.kind==='select'){
        const visible=projected();
        if(action.target==='none')selectedIds=[];
        else if(action.target==='all')selectedIds=visible.map(item=>item.id);
        else if(action.target&&typeof action.target==='object'&&typeof action.target.query==='string'){
          const matches=exactMatches(visible,action.target.query);
          if(matches.length!==1)return blocked(`${step}: нужен один точный видимый объект. Найдено ${matches.length}.`);
          selectedIds=[matches[0].id];
        }else return blocked(`${step}: неизвестная область выделения.`);
        if(!unique(selectedIds)||selectedIds.length>250)return blocked(`${step}: выделение слишком велико или неоднозначно.`);
        receipt.push(`${step}: набор выделения — ${selectedIds.length} объектов.`);continue;
      }
      if(action.kind==='ink-setting'){
        if(!['pen','marker','eraser'].includes(action.tool)||!context.canUseTool(action.tool)||settings.some(s=>s.tool===action.tool&&(action.color!==undefined&&s.color!==undefined||action.size!==undefined&&s.size!==undefined)))return blocked(`${step}: настройка инструмента недоступна или повторяется.`);
        const hasColor=action.color!==undefined,hasSize=action.size!==undefined;
        if(!hasColor&&!hasSize||Object.keys(action).some(k=>!['kind','tool','color','size'].includes(k))||hasColor&&(!hexColor(action.color)||action.tool==='eraser'))return blocked(`${step}: укажите допустимый цвет или размер.`);
        if(hasSize&&(action.tool==='eraser'?(typeof action.size!=='number'||!Number.isInteger(action.size)||action.size<6||action.size>92):!inkWeight(action.tool,action.size)))return blocked(`${step}: размер кисти вне диапазона редактирования.`);
        const setting:BoardAgentInkSetting={kind:'ink-setting',tool:action.tool,...(hasColor?{color:action.color!.toLowerCase()}:{}),...(hasSize?{size:action.size}: {})};
        if(action.tool!=='eraser')effectiveInk=withInkSetting(effectiveInk,action.tool,{...(hasColor?{color:setting.color}:{}),...(hasSize?{size:setting.size}:{})});
        settings.push(setting);receipt.push(`${step}: ${toolLabels[action.tool]}${hasColor?`, цвет ${setting.color}`:''}${hasSize?`, размер ${setting.size}${action.tool==='eraser'?' экранных px':' px'}`:''}.`);continue;
      }
      if(action.kind==='geometry'){
        if(!shapeKinds.has(action.shape)||!dimension(action.width)||!dimension(action.height)||((action.shape==='square'||action.shape==='circle')&&action.width!==action.height)||typeof action.text!=='undefined'&&(typeof action.text!=='string'||action.text.length>3000)||!context.canCreateKind('shape'))return blocked(`${step}: недопустимая фигура, точный размер или права.`);
        if((action.x===undefined)!==(action.y===undefined)||action.x!==undefined&&(!worldNumber(action.x)||!worldNumber(action.y)))return blocked(`${step}: укажите обе координаты или ни одной.`);
        const x=action.x??(nextCreateX-action.width/2),y=action.y??(context.center.y-action.height/2);
        if(!worldRect(x,y,action.width,action.height))return blocked(`${step}: фигура выходит за допустимые мировые координаты.`);
        const item:Item={id:freshId(),kind:'shape',x,y,width:action.width,height:action.height,text:action.text??'',shapeType:action.shape,color:'#5355c9'};
        const canonical=canonicalForNew(item);if(!canonical||Object.keys(item).some(key=>!same(item[key as keyof Item],canonical[key as keyof Item])))return blocked(`${step}: фигура не сохраняется в исходном виде.`);
        const issue=stageUpdate([...staged,canonical],new Set([item.id]));if(issue)return blocked(`${step}: ${issue}`);
        selectedIds=[item.id];nextCreateX=Math.max(nextCreateX+120,item.x+item.width+360);mutationCount++;
        receipt.push(`${step}: создана фигура ${action.width}×${action.height}, левый верхний угол (${x}; ${y}).`);continue;
      }
      if(action.kind==='ink-path'){
        if(!['pen','marker'].includes(action.tool)||!context.canCreateKind(action.tool)||!context.canUseTool(action.tool)||!Array.isArray(action.points)||action.points.length<2||action.points.length>256||action.points.some((p,i)=>!p||!worldNumber(p.x)||!worldNumber(p.y)||!exactCent(p.x)||!exactCent(p.y)||i>0&&p.x===action.points[i-1].x&&p.y===action.points[i-1].y))return blocked(`${step}: укажите от 2 до 256 разных последовательных точек с точностью до 0,01.`);
        const color=action.color??effectiveInk[action.tool].color,weight=action.weight??effectiveInk[action.tool].size;
        if(!hexColor(color)||!inkWeight(action.tool,weight))return blocked(`${step}: недопустимый цвет или толщина штриха.`);
        const points=action.points.map(p=>({x:p.x,y:p.y})),item=stroke(freshId(),action.tool,points,color.toLowerCase(),weight,1,true);
        if(!finiteGeometry(item)||!worldRect(item.x,item.y,item.width,item.height)||!sameWorldPath(item,points))return blocked(`${step}: штрих выходит за координаты или теряет заданные точки.`);
        const canonical=canonicalForNew(item);if(!canonical||!sameWorldPath(canonical,points)||canonical.color!==item.color||canonical.weight!==weight)return blocked(`${step}: штрих не сохраняется с исходными точками.`);
        const issue=stageUpdate([...staged,canonical],new Set([item.id]));if(issue)return blocked(`${step}: ${issue}`);
        selectedIds=[item.id];mutationCount++;receipt.push(`${step}: проведён штрих по ${points.length} точкам, цвет ${item.color}, толщина ${weight}.`);continue;
      }
      if(action.kind==='position'||action.kind==='size'){
        const targets=exactSelection(true),item=targets?.[0];
        if(!item||isInk(item)||item.kind==='connector'||item.kind==='frame'&&frameChildren(item,staged).length>0||item.groupId&&staged.some(other=>other.id!==item.id&&other.groupId===item.groupId))return blocked(`${step}: нужно выбрать один доступный объект вне группы; штрихи, соединители и фреймы с содержимым не изменяю этим точным способом.`);
        let next:Item;
        if(action.kind==='position'){
          if(!worldRect(action.x,action.y,item.width,item.height))return blocked(`${step}: координаты вне допустимой области.`);
          next={...item,x:action.x,y:action.y};
          receipt.push(`${step}: левый верхний угол объекта (${action.x}; ${action.y}).`);
        }else{
          if(!sizeKinds.has(item.kind)||!dimension(action.width)||!dimension(action.height)||!worldRect(item.x,item.y,action.width,action.height)||item.kind==='shape'&&['circle','square'].includes(item.shapeType??'')&&action.width!==action.height)return blocked(`${step}: этот объект не поддерживает заданный точный размер.`);
          const resized={...item,width:action.width,height:action.height};next=item.kind==='sticky'?resizeStickerInk(item,resized,true):resized;
          receipt.push(`${step}: размер ${action.width}×${action.height}, левый верхний угол сохранён.`);
        }
        const nextItems=staged.map(other=>other.id===item.id?next:other),targetIds=new Set([item.id]);
        if(action.kind==='position'){
          const derived=validateBoundConnectorTranslation(staged,nextItems,targetIds,context.nativeCore,context.isStudent);if(typeof derived==='string')return blocked(`${step}: ${derived}`);
          if(derived.ids.length){if(plan.actions.length!==1||!context.nativeCore)return blocked('Перемещайте связанные цели отдельной точной командой.');for(const id of derived.ids)targetIds.add(id);nativeStamp=context.nativeCore.stamp;hasDelete=true;receipt[receipt.length-1]+=` Зависимых линий последует за целями: ${derived.ids.length}.`;}
        }
        const issue=stageUpdate(nextItems,targetIds);if(issue)return blocked(`${step}: ${issue}`);
        mutationCount++;continue;
      }
      if(action.kind==='style'){
        const targets=exactSelection(),patch=action.patch;
        if(!targets||!['selected','selected-text'].includes(action.target)||action.target==='selected-text'&&targets.some(item=>item.kind!=='text')||!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!styleKeys.has(k)||patch[k as keyof typeof patch]===undefined))return blocked(`${step}: нужно выбрать поддерживаемые объекты и точные параметры стиля.`);
        const updates=new Map<string,Item>();
        for(const item of targets){
          if(context.isStudent&&isInk(item)&&item.createdBy!==context.actorId)return blocked(`${step}: нельзя менять оформление чужого штриха.`);
          let next:Item={...item};
          if(item.kind==='text'||item.kind==='sticky')for(const [key,value] of Object.entries(textDefaults))if(next[key as keyof Item]===undefined)next={...next,[key]:value};
          if(patch.color!==undefined){if(!hexColor(patch.color)||!colorKinds.has(item.kind))return blocked(`${step}: цвет недоступен для одного из объектов.`);next.color=patch.color.toLowerCase();}
          if(patch.fontSize!==undefined){const range=fontRanges[item.kind];if(!range||!Number.isInteger(patch.fontSize)||patch.fontSize<range[0]||patch.fontSize>range[1])return blocked(`${step}: размер текста недопустим для одного из объектов.`);next.fontSize=patch.fontSize;}
          if(Object.keys(patch).some(k=>textStyleKeys.has(k))&&item.kind!=='text')return blocked(`${step}: насыщенность, начертание и выравнивание применяются только к тексту.`);
          if(patch.fontWeight!==undefined){if(!['normal','bold'].includes(patch.fontWeight))return blocked(`${step}: неизвестная насыщенность текста.`);next.fontWeight=patch.fontWeight;}
          if(patch.fontStyle!==undefined){if(!['normal','italic'].includes(patch.fontStyle))return blocked(`${step}: неизвестное начертание текста.`);next.fontStyle=patch.fontStyle;}
          if(patch.textAlign!==undefined){if(!['left','center','right'].includes(patch.textAlign))return blocked(`${step}: неизвестное выравнивание.`);next.textAlign=patch.textAlign;}
          if(patch.weight!==undefined){
            if(item.kind==='connector'){
              if(!Number.isInteger(patch.weight)||patch.weight<1||patch.weight>16)return blocked(`${step}: толщина соединителя должна быть 1–16.`);next.weight=patch.weight;
            }else if(isInk(item)){
              if(!inkWeight(item.kind,patch.weight)||item.rotation||item.inkRoot||item.inkTrace||item.inkMasks?.length||!item.points?.length||!hexColor(next.color))return blocked(`${step}: точная толщина доступна только для обычного неповёрнутого штриха без следов разрезания.`);
              const path=item.points.map(p=>({x:item.x+p.x,y:item.y+p.y}));
              if(path.some(p=>!worldNumber(p.x)||!worldNumber(p.y)||!exactCent(p.x)||!exactCent(p.y)))return blocked(`${step}: штрих нельзя переформировать без потери точности.`);
              const rebuilt=stroke(item.id,item.kind,path,next.color,patch.weight,1,true);
              if(!sameWorldPath(rebuilt,path)||!worldRect(rebuilt.x,rebuilt.y,rebuilt.width,rebuilt.height))return blocked(`${step}: штрих нельзя переформировать без потери точности.`);next={...next,...rebuilt,text:item.text};
            }else return blocked(`${step}: толщина линии недоступна для одного из объектов.`);
          }
          if(nativeTextCompound&&Object.keys(patch).every(k=>same(valueOf(item,k),valueOf(next,k))))return blocked(`${step}: текст уже имеет это оформление. Весь план оставлен без изменений.`);
          // Persisted data must retain each requested style field, not silently
          // drop or round it when the real document is reopened.
          const reloaded=canonicalForNew(next);
          if(!reloaded||Object.keys(patch).some(k=>!same(next[k as keyof Item],reloaded[k as keyof Item])))return blocked(`${step}: стиль не сохраняется в формате объекта доски.`);
          updates.set(item.id,next);
        }
        const issue=stageUpdate(staged.map(item=>updates.get(item.id)??item),new Set(updates.keys()));if(issue)return blocked(`${step}: ${issue}`);
        mutationCount++;receipt.push(nativeTextCompound?`${step} (предпросмотр): ${Object.entries(patch).map(([field,value])=>`${({color:'цвет',fontSize:'размер шрифта',fontWeight:'насыщенность',fontStyle:'начертание',textAlign:'выравнивание'} as Record<string,string>)[field]??field} → ${value}`).join(', ')}.`:`${step}: оформление применено к ${updates.size} выбранным объектам.`);continue;
      }
      if(action.kind!=='board-command'||!action.command||!commandIsWellFormed(action.command))return blocked(`${step}: действие не поддерживается.`);
      const command=action.command;
      if(creationKinds.has(command.kind)){
        if(action.selectedTarget)return blocked(`${step}: создание не принимает выделенный объект как цель.`);
        const item=createBoardAssistantObject((command.kind==='create-sticky'?{kind:'create-text',text:command.text}:command) as CreationCommand,{x:nextCreateX,y:context.center.y},freshId);
        if(!item||!finiteGeometry(item)||!context.canCreateKind(item.kind))return blocked(`${step}: объект не удалось создать или этот тип недоступен.`);
        if(item.kind==='shape')delete item.fontSize; // Shape labels use canonical renderer sizing, not a persisted font field.
        if(item.kind==='frame')item.presentationOrder=Math.max(-1,...staged.filter(x=>x.kind==='frame').map((x,i)=>x.presentationOrder??i))+1;
        const issue=stageUpdate([...staged,item],new Set([item.id]));
        if(issue)return blocked(`${step}: ${issue}`);
        selectedIds=[item.id];nextCreateX=Math.max(nextCreateX+120,item.x+item.width+360);mutationCount++;
        receipt.push(`${step}: создан один объект.`);continue;
      }
      if(!mutationKinds.has(command.kind))return blocked(`${step}: команда не входит в безопасный составной план.`);
      const mutation=command as BoardAssistantMutationCommand;
      if((mutation.kind==='show'||mutation.kind==='hide'||mutation.kind==='lock'||mutation.kind==='unlock')&&(context.isStudent||!context.canChangeObjectLocks))return blocked(`${step}: действие доступно преподавателю.`);
      const candidates=projected(mutation.kind==='show');
      const candidateIds=new Set(candidates.map(item=>item.id));
      let targets:string[];
      if(action.selectedTarget){
        if(!selectedIds.length||!selectedIds.every(id=>candidateIds.has(id)))return blocked(`${step}: выделение пустое, скрыто либо изменилось.`);
        targets=selectedIds.slice();
      }else{
        const matches=exactMatches(candidates,mutation.query);
        if(matches.length!==1)return blocked(`${step}: нужно точное название одного объекта или явное выделение. Найдено ${matches.length}.`);
        targets=[matches[0].id];
      }
      if(targets.length>250||!unique(targets))return blocked(`${step}: набор объектов слишком велик.`);
      const targetIds=new Set(targets),targetItems=staged.filter(item=>targetIds.has(item.id));
      if(targetItems.length!==targets.length||targetItems.some(item=>!finiteGeometry(item)||item.locked&&mutation.kind!=='unlock'||context.isStudent&&protectedForStudent(item)))return blocked(`${step}: хотя бы один объект недоступен для этого изменения.`);
      if((mutation.kind==='lock'||mutation.kind==='unlock')&&targetItems.some(item=>item.kind==='pen'||item.kind==='marker'))return blocked(`${step}: штрихи нельзя блокировать.`);
      if((mutation.kind==='rotate'||mutation.kind==='reset-rotation')&&targetItems.some(item=>item.kind==='connector'))return blocked(`${step}: связанную стрелку нельзя поворачивать этой командой.`);
      if(mutation.kind==='duplicate'&&targetItems.some(item=>!context.canCreateKind(item.kind)))return blocked(`${step}: копирование одного из типов объектов недоступно.`);
      // Match the native editor's group and frame semantics; the old primitive
      // only moves the explicit IDs and does not remap duplicate group/ink
      // lineage or connector references. Refuse rather than break relationships.
      const geometryMutation=['move','resize','rotate','reset-rotation','align','distribute','equalize','layer','duplicate'].includes(mutation.kind);
      if(geometryMutation){
        const groups=new Set(targetItems.map(item=>item.groupId).filter(Boolean));
        if(groups.size&&staged.some(item=>item.groupId&&groups.has(item.groupId)&&!targetIds.has(item.id)))return blocked(`${step}: для изменения группы выберите все её элементы.`);
        if(groups.size&&['align','distribute','equalize','duplicate','resize','reset-rotation'].includes(mutation.kind))return blocked(`${step}: эта операция может нарушить целостность группы; сначала разгруппируйте её.`);
        const childItems=targetItems.filter(item=>item.kind==='frame').flatMap(item=>frameChildren(item,staged));
        if(childItems.length&&(mutation.kind!=='move'||childItems.some(item=>!targetIds.has(item.id))))return blocked(`${step}: фрейм содержит объекты; перемещайте только полный явно выбранный набор.`);
      }
      if((mutation.kind==='rotate'||mutation.kind==='reset-rotation')&&targetItems.some(item=>isInk(item)&&(item.inkRoot||item.inkTrace||item.inkMasks?.length)))return blocked(`${step}: поворот разрезанных или замаскированных штрихов требует редактора жестов.`);
      if((mutation.kind==='move'||mutation.kind==='align'||mutation.kind==='distribute')&&targetItems.some(item=>item.kind==='connector'&&(item.connectorStartBinding||item.connectorEndBinding)))return blocked(`${step}: соединитель привязан к другим объектам; точное перемещение требует ручной работы с привязками.`);
      if(mutation.kind==='duplicate'&&targetItems.some(item=>item.kind==='connector'&&(item.connectorStartBinding||item.connectorEndBinding)||isInk(item)&&(item.inkRoot||item.inkTrace||item.inkMasks?.length)))return blocked(`${step}: копирование связанных объектов и разрезанных штрихов требует отдельной команды редактора.`);
      if(mutation.kind==='resize'||mutation.kind==='equalize'){
        if(targetItems.some(item=>!sizeKinds.has(item.kind)||item.kind==='sticky'&&item.stickerInk?.length))return blocked(`${step}: тип объекта требует специального изменения размера; обычное масштабирование недоступно.`);
        if(mutation.kind==='resize'){
          const growing=['larger','wider','taller'].includes(mutation.direction),factor=(growing?1+mutation.percent/100:Math.max(.1,1-mutation.percent/100));
          if(!growing&&mutation.percent>90||targetItems.some(item=>{const width=item.width*(['taller','shorter'].includes(mutation.direction)?1:factor),height=item.height*(['wider','narrower'].includes(mutation.direction)?1:factor);return !dimension(width)||!dimension(height)||item.kind==='shape'&&['circle','square'].includes(item.shapeType??'')&&width!==height;}))return blocked(`${step}: запрошенный процент нельзя применить без округления или изменения формы.`);
        }else{
          const ref=targetItems[0];if(targetItems.some(item=>{const width=mutation.axis==='height'?item.width:ref.width,height=mutation.axis==='width'?item.height:ref.height;return !dimension(width)||!dimension(height)||item.kind==='shape'&&['circle','square'].includes(item.shapeType??'')&&width!==height;}))return blocked(`${step}: уравнивание размеров нарушило бы форму или допустимые границы.`);
        }
      }

      if(mutation.kind==='ungroup'||mutation.kind==='group'){
        const groups=new Set(targetItems.map(item=>item.groupId).filter(Boolean));
        if((mutation.kind==='ungroup'&&!groups.size)||staged.some(item=>item.groupId&&groups.has(item.groupId)&&!targetIds.has(item.id)))return blocked(`${step}: выделите все элементы каждой затронутой существующей группы.`);
      }
      const before=staged;
      // Delete is staged as data only, and independently marks mandatory confirmation.
      if(mutation.kind==='delete')hasDelete=true;
      const result=applyBoardAssistantMutation(before,mutation,{confirmed:mutation.kind==='delete',center:context.center,createId:freshId,targetIds:targets});
      if(result.status!=='changed'||result.matches.length!==targets.length||result.matches.some(item=>!targetIds.has(item.id)))return blocked(`${step}: действие неприменимо ко всем выбранным объектам.`);
      let nextItems=result.items;
      if(mutation.kind==='duplicate'){
        if(result.selectedIds.length!==result.matches.length||!unique(result.selectedIds)||result.selectedIds.some(id=>before.some(item=>item.id===id)))return blocked(`${step}: не удалось сопоставить все копии исходным объектам.`);
        const sourceByCopy=new Map(result.selectedIds.map((id,i)=>[id,result.matches[i]]));
        let frameOrder=Math.max(-1,...before.filter(item=>item.kind==='frame').map((item,i)=>item.presentationOrder??i))+1;
        // The primitive offsets each copy differently; preserve the relative
        // arrangement of an ungrouped multi-selection using one common delta.
        nextItems=result.items.map(item=>{const original=sourceByCopy.get(item.id);return original?{...item,x:original.x+40,y:original.y+40,...(item.kind==='frame'?{presentationOrder:frameOrder++}:{})}:item;});
        for(const id of result.selectedIds)targetIds.add(id);
      }
      let dependentCount=0;
      if(mutation.kind==='move'){
        const derived=validateBoundConnectorTranslation(before,nextItems,targetIds,context.nativeCore,context.isStudent);if(typeof derived==='string')return blocked(`${step}: ${derived}`);
        if(derived.ids.length){if(plan.actions.length!==1||!context.nativeCore)return blocked('Перемещайте связанные цели отдельной точной командой.');dependentCount=derived.ids.length;for(const id of derived.ids)targetIds.add(id);nativeStamp=context.nativeCore.stamp;hasDelete=true;}
      }
      const issue=stageUpdate(nextItems,targetIds);
      if(issue)return blocked(`${step}: ${issue}`);
      const localChanges=actualChangeIds(before,staged).size;
      const reordered=before.some((item,i)=>staged[i]?.id!==item.id)&&before.length===staged.length;
      selectedIds=mutation.kind==='delete'||mutation.kind==='hide'?[]:result.selectedIds.slice();
      mutationCount++;
      const labels:Partial<Record<BoardAssistantMutationCommand['kind'],string>>={rename:'изменение текста',move:'перемещение',resize:'размер',delete:'удаление',duplicate:'копирование',rotate:'поворот','reset-rotation':'сброс поворота',layer:'слои',lock:'блокировка',unlock:'разблокировка',hide:'скрытие',show:'показ',group:'группировка',ungroup:'разгруппировка',align:'выравнивание',distribute:'распределение',equalize:'уравнивание размеров'};
      receipt.push(`${step}: ${labels[mutation.kind]} — ${!localChanges&&!reordered?'уже в запрошенном состоянии':`целей ${targets.length}, изменено объектов ${localChanges}${reordered?', порядок слоёв изменён':''}`}.${dependentCount?` Зависимых линий последует за целями: ${dependentCount}.`:''}`);
    }
    if(nativeTextCompound&&compoundTarget){
      const result=staged.find(i=>i.id===compoundTarget!.id),before=compoundTarget;
      if(!result||selectedIds.length!==1||selectedIds[0]!==before.id||staged.length!==context.items.length||staged.some((i,index)=>i.id!==context.items[index].id||i.id!==before.id&&!same(i,context.items[index]))||[...new Set([...Object.keys(before),...Object.keys(result)])].some(k=>!compoundFields.has(k)&&!same(before[k as keyof Item],result[k as keyof Item])))return blocked('План затронул бы данные вне оформления одного текста.');
      if([...compoundFields].every(k=>same(valueOf(before,k),valueOf(result,k))))return blocked('Итоговое оформление совпадает с исходным. Ничего не изменено.');
      receipt.unshift(`Все ${plan.actions.length} шагов подготовлены для одного текста (ID ${before.id}); будет применён только итоговый стиль, одним изменением доски.`);
    }
    const finalIds=new Set(staged.map(item=>item.id));
    const removedIds=context.items.filter(item=>!finalIds.has(item.id)).map(item=>item.id);
    // Re-check the aggregate transition against the same central gates. In
    // particular, a plan may never bypass foreign-object author restrictions
    // by first copying/unlocking/renaming an object then deleting it.
    if(blockedBoardItemRemovals(context.items,staged,context.actorId,context.isStudent,context.isBoardOwner).length||blockedBoardImageCrops(context.items,staged,context.actorId,context.isStudent,context.isBoardOwner).length||context.isStudent&&!context.isBoardOwner&&blockedStudentObjectEdits(context.items,staged,context.actorId).length)return blocked('Итоговый переход нарушает доступные права. Ничего не изменено.');
    const changed=!same(context.items,staged);
    const prepared:Omit<BoardAgentReady,'expectedEffectsSnapshot'>={status:'ready',nextItems:staged,selectedIds,tool,camera,cameraParameters,settings:settings.length?settings:undefined,nativeStamp,nativeErase,clipboardToken,clipboardOrdinal,background,richText,nativeCompound:nativeTextCompound?'text':undefined,nativeLayout,nativeCrop,nativeGroupTransform,changed,receipt,baseline,expectedSnapshot:JSON.stringify(staged),needsConfirmation:nativeTextCompound||plan.needsConfirmation||hasDelete||removedIds.length>0||(plan.actions.length>1&&(mutationCount>0||settings.length>0)),removedIds};
    return {...prepared,expectedEffectsSnapshot:effectsSnapshot(prepared)};
  }catch{return blocked('Не удалось безопасно подготовить все действия. Ничего не изменено.');}
}

/** Revalidate exact board contents, order and selection after user confirmation
 * and immediately before the single actual board commit. */
export function validateBoardAgentBaseline(prepared:BoardAgentReady,items:readonly Item[],selectedIds:readonly string[],confirmed=false):boolean{
  try{return (!prepared.needsConfirmation||confirmed)&&snapshot(items,selectedIds)===prepared.baseline&&JSON.stringify(prepared.nextItems)===prepared.expectedSnapshot&&effectsSnapshot(prepared)===prepared.expectedEffectsSnapshot;}catch{return false;}
}
/** Local read-back receipt only; it is not evidence that a remote save was acknowledged. */
export function verifyBoardAgentReadback(prepared:BoardAgentReady,actualItems:readonly Item[]):boolean{
  try{return JSON.stringify(actualItems)===prepared.expectedSnapshot;}catch{return false;}
}
