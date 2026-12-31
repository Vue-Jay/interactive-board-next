import type { Item,Point } from './boardModel';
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
};
export type BoardAgentReady={
  status:'ready'; nextItems:Item[];selectedIds:string[];tool?:BoardAgentTool;camera?:BoardAgentCamera;
  changed:boolean;receipt:string[];baseline:string;expectedSnapshot:string;needsConfirmation:boolean;removedIds:string[];
};
export type BoardAgentExecutionResult=BoardAgentReady|{status:'blocked';message:string};

const mutationKinds=new Set<BoardAssistantCommand['kind']>(['rename','move','resize','delete','duplicate','rotate','reset-rotation','layer','lock','unlock','hide','show','group','ungroup','align','distribute','equalize']);
const creationKinds=new Set<BoardAssistantCommand['kind']>(['create-sticky','create-text','create-checklist','create-formula','create-table','create-chart','create-quiz','create-flashcard','create-fraction','create-frame','create-shape','create-graph','create-instrument','create-cover','create-connector','create-ink']);
const tools=new Set<BoardAgentTool>(['select','pen','marker','eraser','hand','lasso']);
const cameras=new Set<BoardAgentCamera>(['fit-all','fit-selected','zoom-in','zoom-out','reset']);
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
    let staged=context.items.slice();
    let selectedIds=context.selectedIds.slice();
    let tool:BoardAgentTool|undefined;
    let camera:BoardAgentCamera|undefined;
    let mutationCount=0;
    let hasDelete=false;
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
    for(const [index,action] of plan.actions.entries()){
      const step=`Шаг ${index+1}`;
      if(action.kind==='tool'){
        if(tool||!tools.has(action.tool)||!context.canUseTool(action.tool))return blocked(`${step}: инструмент недоступен.`);
        tool=action.tool;receipt.push(`${step}: выбран инструмент «${({select:'выделение',pen:'карандаш',marker:'маркер',eraser:'ластик',hand:'рука',lasso:'лассо'} as const)[tool]}».`);continue;
      }
      if(action.kind==='camera'){
        if(!cameras.has(action.action)||camera||index!==plan.actions.length-1)return blocked(`${step}: действие камеры должно быть единственным и последним в плане.`);
        const visible=projected();
        if(action.action==='fit-selected'&&(!selectedIds.length||!selectedIds.every(id=>visible.some(item=>item.id===id&&finiteGeometry(item)))))return blocked(`${step}: нет выделенных объектов для показа.`);
        if(action.action==='fit-all'&&(!visible.length||visible.some(item=>!finiteGeometry(item))))return blocked(`${step}: нет доступных объектов для показа.`);
        camera=action.action;receipt.push(`${step}: камера: ${({
          'fit-all':'показать все доступные объекты','fit-selected':'показать выделение','zoom-in':'приблизить','zoom-out':'отдалить',reset:'сбросить вид'} as const)[camera]}.`);continue;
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
      if(action.kind!=='board-command'||!action.command||!commandIsWellFormed(action.command))return blocked(`${step}: действие не поддерживается.`);
      const command=action.command;
      if(creationKinds.has(command.kind)){
        if(action.selectedTarget)return blocked(`${step}: создание не принимает выделенный объект как цель.`);
        const item=createBoardAssistantObject((command.kind==='create-sticky'?{kind:'create-text',text:command.text}:command) as CreationCommand,{x:nextCreateX,y:context.center.y},freshId);
        if(!item||!finiteGeometry(item)||!context.canCreateKind(item.kind))return blocked(`${step}: объект не удалось создать или этот тип недоступен.`);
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
      if(mutation.kind==='ungroup'||mutation.kind==='group'){
        const groups=new Set(targetItems.map(item=>item.groupId).filter(Boolean));
        if((mutation.kind==='ungroup'&&!groups.size)||staged.some(item=>item.groupId&&groups.has(item.groupId)&&!targetIds.has(item.id)))return blocked(`${step}: выделите все элементы каждой затронутой существующей группы.`);
      }
      const before=staged;
      // Delete is staged as data only, and independently marks mandatory confirmation.
      if(mutation.kind==='delete')hasDelete=true;
      const result=applyBoardAssistantMutation(before,mutation,{confirmed:mutation.kind==='delete',center:context.center,createId:freshId,targetIds:targets});
      if(result.status!=='changed'||result.matches.length!==targets.length||result.matches.some(item=>!targetIds.has(item.id)))return blocked(`${step}: действие неприменимо ко всем выбранным объектам.`);
      if(mutation.kind==='duplicate')for(const id of result.selectedIds)targetIds.add(id);
      const issue=stageUpdate(result.items,targetIds);
      if(issue)return blocked(`${step}: ${issue}`);
      const localChanges=actualChangeIds(before,staged).size;
      const reordered=before.some((item,i)=>staged[i]?.id!==item.id)&&before.length===staged.length;
      selectedIds=mutation.kind==='delete'||mutation.kind==='hide'?[]:result.selectedIds.slice();
      mutationCount++;
      const labels:Partial<Record<BoardAssistantMutationCommand['kind'],string>>={rename:'изменение текста',move:'перемещение',resize:'размер',delete:'удаление',duplicate:'копирование',rotate:'поворот','reset-rotation':'сброс поворота',layer:'слои',lock:'блокировка',unlock:'разблокировка',hide:'скрытие',show:'показ',group:'группировка',ungroup:'разгруппировка',align:'выравнивание',distribute:'распределение',equalize:'уравнивание размеров'};
      receipt.push(`${step}: ${labels[mutation.kind]} — ${!localChanges&&!reordered?'уже в запрошенном состоянии':`целей ${targets.length}, изменено объектов ${localChanges}${reordered?', порядок слоёв изменён':''}`}.`);
    }
    const finalIds=new Set(staged.map(item=>item.id));
    const removedIds=context.items.filter(item=>!finalIds.has(item.id)).map(item=>item.id);
    // Re-check the aggregate transition against the same central gates. In
    // particular, a plan may never bypass foreign-object author restrictions
    // by first copying/unlocking/renaming an object then deleting it.
    if(blockedBoardItemRemovals(context.items,staged,context.actorId,context.isStudent,context.isBoardOwner).length||blockedBoardImageCrops(context.items,staged,context.actorId,context.isStudent,context.isBoardOwner).length||context.isStudent&&!context.isBoardOwner&&blockedStudentObjectEdits(context.items,staged,context.actorId).length)return blocked('Итоговый переход нарушает доступные права. Ничего не изменено.');
    const changed=!same(context.items,staged);
    return {status:'ready',nextItems:staged,selectedIds,tool,camera,changed,receipt,baseline,expectedSnapshot:JSON.stringify(staged),needsConfirmation:plan.needsConfirmation||hasDelete||removedIds.length>0||(plan.actions.length>1&&mutationCount>0),removedIds};
  }catch{return blocked('Не удалось безопасно подготовить все действия. Ничего не изменено.');}
}

/** Revalidate exact board contents, order and selection after user confirmation
 * and immediately before the single actual board commit. */
export function validateBoardAgentBaseline(prepared:BoardAgentReady,items:readonly Item[],selectedIds:readonly string[],confirmed=false):boolean{
  try{return (!prepared.needsConfirmation||confirmed)&&snapshot(items,selectedIds)===prepared.baseline&&JSON.stringify(prepared.nextItems)===prepared.expectedSnapshot;}catch{return false;}
}
/** Local read-back receipt only; it is not evidence that a remote save was acknowledged. */
export function verifyBoardAgentReadback(prepared:BoardAgentReady,actualItems:readonly Item[]):boolean{
  try{return JSON.stringify(actualItems)===prepared.expectedSnapshot;}catch{return false;}
}
