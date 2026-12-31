import type { BoardAssistantCommand } from './aiBoardAssistant';
import { parseBoardAssistantCommand } from './aiBoardAssistant';
import { compileGraphExpression } from './lektrusGraphExpression';

export type BoardAgentAction =
  | {kind:'board-command'; command:BoardAssistantCommand; selectedTarget?:boolean}
  | {kind:'select'; target:'all'|'none'|{query:string}}
  | {kind:'tool'; tool:'select'|'pen'|'marker'|'eraser'|'hand'|'lasso'}
  | {kind:'camera'; action:'fit-all'|'fit-selected'|'zoom-in'|'zoom-out'|'reset'};
export type BoardAgentPlan={actions:BoardAgentAction[];summary:string[];needsConfirmation:boolean};
export type BoardAgentPlanResult={kind:'plan';plan:BoardAgentPlan}|{kind:'clarify';message:string}|null;

const clarify=(message:string):NonNullable<BoardAgentPlanResult>=>({kind:'clarify',message});
const supportedCommands=new Set<BoardAssistantCommand['kind']>([
  'rename','delete','duplicate','move','resize','rotate','reset-rotation','layer','lock','unlock','hide','show',
  'group','ungroup','align','distribute','equalize',
  'create-sticky','create-text','create-checklist','create-formula','create-table','create-chart','create-quiz',
  'create-flashcard','create-fraction','create-frame','create-shape','create-graph','create-instrument',
  'create-cover','create-connector','create-ink'
]);
const tools:Record<string,Extract<BoardAgentAction,{kind:'tool'}>['tool']>={
  'выделение':'select','курсор':'select','карандаш':'pen','перо':'pen','маркер':'marker',
  'ластик':'eraser','рука':'hand','руку':'hand','лассо':'lasso','петля':'lasso','петлю':'lasso'
};
const quotePairs:Record<string,string>={'«':'»','"':'"','“':'”','‘':'’',"'":"'"};
/** Mask literal quoted regions without changing UTF-16 offsets. Never execute instructions inside them. */
function maskQuotes(text:string):{mask:string;balanced:boolean}{
  let mask='',closing='',escape=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(closing){
      mask+=' ';
      if(escape)escape=false;
      else if(c==='\\')escape=true;
      else if(c===closing)closing='';
    }else if(quotePairs[c]){closing=quotePairs[c];mask+=' ';}
    else mask+=c;
  }
  return {mask,balanced:!closing};
}
const startsAction=/^(?:выдели|выбери|сними|снять|переключи|переключись|включи|приблизь|отдали|умести|сбрось|покажи|создай|добавь|размести|нарисуй|напиши|вставь|найди|отыщи|переименуй|измени|удали|убери|скопируй|дублируй|перемести|сдвинь|увеличь|уменьши|расширь|сузь|сделай|поверни|подними|опусти|заблокируй|разблокируй|скрой|спрячь|восстанови|сгруппируй|разгруппируй|объедини|разъедини|выровняй|распредели|отмени|повтори|очисти|загрузи|прикрепи)(?=$|[\s:,.!?])/iu;
const cannotScope=/\b(?:or|except)\b|(?:^|[\s,])(?:кроме|за исключением|или|либо|не трогай|не изменяй|не надо|не нужно|не удаляй|если|при условии)(?=$|[\s,.!?])/iu;
const deictic=/^(?:(?:его|её|ее|их|это|этот|эту|эти|ему|ей|данный|новый|новую|последний|последнюю)(?:\s+(?:объект|элемент|фигуру|текст))?|(?:только что )?созданн[а-яё]*(?:\s+(?:объект[а-яё]*|фигур[а-яё]*|элемент[а-яё]*))?)$/iu;
const selected=/^(?:выделенн(?:ое|ый|ые)|выбранн(?:ое|ый|ые))(?:\s+(?:объект(?:ы)?|элемент(?:ы)?))?$/iu;
const typedSelected=/^(?:выделенн|выбранн)[а-яё]*\s+(?:фигур|график|формул|заметк|текст)/iu;
const unquote=(value:string)=>{const s=value.trim();return s.length>=2&&quotePairs[s[0]]===s.at(-1)&&maskQuotes(s).mask.trim()===''?s.slice(1,-1):s;};
const bareAll=/^(?:вс[её](?:\s+(?:объекты|элементы))?|вся доска|всю доску)$/iu;
const sequence=/[,;]?\s+(?:и\s+затем|и\s+потом|а\s+затем|а\s+потом|после\s+этого|затем|потом)\s+/giu;
const sequenceAfterMark=/[,;]\s*(?:и\s+затем|и\s+потом|а\s+затем|а\s+потом|после\s+этого|затем|потом)\s+/giu;
function splitPlan(text:string,mask:string):{parts:string[];explicit:boolean} {
  const separators:[number,number][]=[];
  for(const rx of [sequence,sequenceAfterMark]){
    for(const match of mask.matchAll(rx)){
      const start=match.index??0,end=start+match[0].length;
      // Preserve unsupported trailing step for a clarification, not a partial run.
      if(start>0&&!separators.some(([a,b])=>start<b&&end>a))separators.push([start,end]);
    }
  }
  separators.sort((a,b)=>a[0]-b[0]);
  // Explicit semicolons are accepted only before an action, outside a quoted
  // payload, and never split an ordinary colon-delimited table/chart/quiz.
  for(const match of mask.matchAll(/;\s*/g)){
    const start=match.index??0,end=start+match[0].length;
    if(separators.some(([a,b])=>start<b&&end>a)||!startsAction.test(text.slice(end)))continue;
    const previous=separators.filter(([,b])=>b<=start).at(-1)?.[1]??0;
    const otherColon=mask.slice(previous,start).indexOf(':');
    if(otherColon>=0&&!payloadQuoted(text.slice(previous,start)))continue;
    separators.push([start,end]); separators.sort((a,b)=>a[0]-b[0]);
  }
  const parts:string[]=[];let cursor=0;
  for(const [a,b] of separators){parts.push(text.slice(cursor,a).trim().replace(/[,;]\s*$/,''));cursor=b;}
  parts.push(text.slice(cursor).trim());
  return {parts,explicit:separators.length>0};
}
function payloadQuoted(value:string):boolean{
  const colon=value.indexOf(':');if(colon<0)return false;
  const payload=value.slice(colon+1).trim();
  return payload.length>=2&&quotePairs[payload[0]]===payload.at(-1)&&maskQuotes(payload).mask.trim()==='';
}
function normalizeQuotedPayload(value:string):string{
  if(!payloadQuoted(value))return value;
  const idx=value.indexOf(':'),payload=value.slice(idx+1).trim();
  // Object data is subsequently parsed only by the existing literal-payload
  // factory; wrapping a graph expression or fraction in quotes is safe.
  return value.slice(0,idx+1)+' '+payload.slice(1,-1);
}
// Unsupported viewport/shape dimension language must never fall back to
// legacy fuzzy move/resize or a default-sized figure.
function unsupportedSpatialIntent(raw:string):string|null{
  const text=maskQuotes(raw).mask.trim();
  if(/^(?:перемести|сдвинь|подними|опусти|поверни|измени|установи|поставь)\s+(?:камеру|вид доски|масштаб(?: доски)?)(?=$|[\s:,.!?])/iu.test(text)||
    /^(?:увеличь|уменьши|сбрось|поставь|установи|измени)\s+масштаб(?: доски)?\s+(?:до|на|в|ровно|\d)/iu.test(text))
    return 'Такое управление камерой пока не поддерживается. Используйте «приблизь доску», «отдали доску» или «сбрось масштаб». Ничего не изменено.';
  if(/^(?:нарисуй|создай|добавь)\s+(?:круг|окружность|квадрат|прямоугольник|треугольник|овал|эллипс)\s+(?:[^:]*?)(?:радиус|диаметр|сторон|ширин|высот|размер|\d+\s*(?:на|[×xх]))/iu.test(text))
    return 'Точные размеры фигуры этой командой пока не поддерживаются. Укажите обычную фигуру или воспользуйтесь редактором размеров после создания; ничего не изменено.';
  return null;
}
function makeAction(raw:string,allowLegacy:boolean):BoardAgentAction|string|null{
  const value=raw.trim().replace(/[.!?]$/,'').trim();
  if(!value)return 'Пустой шаг плана.';
  const unsupported=unsupportedSpatialIntent(value);if(unsupported)return unsupported;
  const scope=maskQuotes(value);
  if(!scope.balanced)return 'Закройте кавычки вокруг названия или содержимого.';
  if(/^(?:не(?:\s+надо|\s+нужно|\s+хочу)?|давай\s+не)\s+/iu.test(scope.mask)||cannotScope.test(scope.mask))return 'Условия, исключения и отрицания нельзя надёжно выполнить как план. Уточните конкретное действие.';
  if(/^(?:выдели|выбери)\s+(?:все|всё)(?:\s+(?:объекты|элементы))?$/iu.test(value))return {kind:'select',target:'all'};
  if(/^(?:сними|снять|сбрось)\s+выделение$|^ничего не выделяй$/iu.test(value))return {kind:'select',target:'none'};
  const toolMatch=value.match(/^(?:выбери|включи|переключись на|переключи(?:сь)?\s+на)\s+(?:инструмент\s+)?(выделение|курсор|карандаш|перо|маркер|ластик|рука|руку|лассо|петля|петлю)$/iu);
  if(toolMatch)return {kind:'tool',tool:tools[toolMatch[1].toLowerCase()]};
  if(/^(?:покажи|умести|вмести)\s+(?:всю доску|все объекты)(?:\s+на экране)?$/iu.test(value))return {kind:'camera',action:'fit-all'};
  if(/^(?:покажи|приблизь|умести)\s+(?:выделенное|выделенные объекты)(?:\s+на экране)?$/iu.test(value))return {kind:'camera',action:'fit-selected'};
  if(/^(?:приблизь доску|увеличь масштаб доски)$/iu.test(value))return {kind:'camera',action:'zoom-in'};
  if(/^(?:отдали доску|уменьши масштаб доски)$/iu.test(value))return {kind:'camera',action:'zoom-out'};
  if(/^(?:сбрось|восстанови)\s+(?:масштаб|вид)\s*(?:доски)?$/iu.test(value))return {kind:'camera',action:'reset'};
  const select=value.match(/^(?:выдели|выбери)\s+(.+)$/iu);
  if(select){
    const query=select[1].trim();
    if(deictic.test(query)||selected.test(query)||bareAll.test(query)||/(?:^|\s)(?:затем|потом|и|все кроме)(?:$|\s)/iu.test(maskQuotes(query).mask))return 'Назовите конкретное содержимое объекта для выделения.';
    if(/^(?:все|всё|всех)\s+/iu.test(query))return 'Массовый выбор по типу пока не поддерживается; выберите всё или укажите точное название.';
    return {kind:'select',target:{query:unquote(query)}};
  }
  let command=parseBoardAssistantCommand(normalizeQuotedPayload(value));
  const selectedTarget='query' in command&&selected.test(command.query);
  if('query' in command&&typedSelected.test(command.query))return 'Указание на тип внутри выделения неоднозначно. Выберите нужные объекты и укажите «выделенное».';
  if(selectedTarget&&(command.kind==='find'||!supportedCommands.has(command.kind)))return 'Для этого действия указание на выделенное не поддерживается.';
  if(!allowLegacy&&!selectedTarget)return null;
  if(command.kind==='find'){
    if(!/(?:на доске|на этой доске|^найди\s+объект(?:ы)?\s+|^найди\s+[«"'“‘])/iu.test(value))return 'Уточните, что нужно найти объект доски, или используйте «выдели название». Учебный вопрос не является выбором объекта.';
    if(deictic.test(command.query)||bareAll.test(command.query))return 'Укажите конкретный объект или выберите всё отдельной командой.';
    return {kind:'select',target:{query:unquote(command.query)}};
  }
  if(!supportedCommands.has(command.kind)){
    return command.kind==='unknown'&&command.reason?command.reason:'Этот шаг нельзя выполнить внутри единого плана. Используйте поддерживаемую команду доски.';
  }
  if('query' in command&&!selectedTarget){
    if(!command.query.trim()||deictic.test(command.query)||bareAll.test(command.query))return 'Укажите конкретный объект или явно напишите «выделенное».';
    if(/(?:^|[\s,])(?:и|а также|затем|потом)(?:$|[\s,])/iu.test(maskQuotes(command.query).mask))return 'Укажите один критерий, а не несколько неразобранных целей.';
    command={...command,query:unquote(command.query)};
  }
  if(command.kind==='create-shape'&&command.text&&!/[:—–]/.test(scope.mask))return 'Укажите подпись фигуры после двоеточия. Размеры и координаты не буду угадывать.';
  if(command.kind==='create-graph'&&!compileGraphExpression(command.expression))return 'Не удалось надёжно разобрать выражение графика.';
  if(command.kind==='create-fraction'&&(command.denominator<=0||command.denominator>1000||command.numerator>command.denominator))return 'Дробная модель требует знаменателя до 1000 и числителя не больше знаменателя.';
  if(command.kind==='resize'){
    const explicit=value.match(/\s+на\s+(\d{1,3})\s*%?$/u);
    if(explicit&&Number(explicit[1])!==command.percent)return 'Процент изменения выходит за пределы поддерживаемого диапазона 5–300%.';
  }
  if(command.kind==='rotate'){
    const explicit=value.match(/(?:\s+на\s+|\s+)(\d{1,3})\s*(?:градус(?:а|ов)?|°)/u);
    if(explicit&&Number(explicit[1])!==Math.abs(command.degrees))return 'Укажите угол поворота от 1 до 360°.';
  }
  return {kind:'board-command',command,...(selectedTarget?{selectedTarget:true}:{})};
}
/** Plan only explicit, bounded actions from the user's current utterance.
 * A plan never executes anything or resolves references against board content. */
export function parseBoardAgentPlan(prompt:string):BoardAgentPlanResult{
  const raw=prompt.trim().replace(/^пожалуйста,\s*/iu,'');
  const prefixed=raw.match(/^(?:выполни по шагам|выполни план|сделай по шагам)\s*:\s*([\s\S]+)$/iu);
  const text=prefixed?.[1]??raw;
  const scope=maskQuotes(text);
  // Don't intercept educational prompts, e.g. «реши систему уравнений ...».
  if(!prefixed&&!startsAction.test(text)&&!/^ничего не выделяй$/iu.test(text)){const unsupported=unsupportedSpatialIntent(text);return unsupported?clarify(unsupported):null;}
  const {parts,explicit}=splitPlan(text,scope.mask),multi=explicit||Boolean(prefixed);
  if(!multi){const unsupported=unsupportedSpatialIntent(text);if(unsupported)return clarify(unsupported);}
  if(!scope.balanced)return multi?clarify('Закройте кавычки, чтобы границы шагов были однозначны.'):null;
  if(text.length>1800||parts.length>8||parts.some(part=>part.length>700))return multi?clarify('План ограничен восемью короткими шагами. Разделите запрос.'):null;
  if(multi){
    // A previous unquoted literal creation argument is data, not a source of
    // instructions. Require quote boundaries even with "затем".
    for(const part of parts.slice(0,-1)){
      if(/^(?:создай|добавь|размести|нарисуй|напиши|вставь)\s+[^:]+:/iu.test(part)&&!payloadQuoted(part))
        return prefixed?clarify('Возьмите содержимое первого объекта в кавычки, затем укажите следующий шаг.'):null;
    }
  }
  const actions:BoardAgentAction[]=[];
  for(const part of parts){
    const action=makeAction(part,multi);
    if(!action)return multi?clarify('Не распознал один из шагов. Ничего не изменю.'):null;
    if(typeof action==='string')return multi||/(?:^|\s)(?:выделенн|выбранн)[а-яё]*(?=\s|$)/iu.test(maskQuotes(part).mask)||/^(?:выдели|выбери|включи|переключи|приблизь|отдали|умести|сбрось выделение|сними выделение)/iu.test(part)?clarify(action):null;
    actions.push(action);
  }
  if(actions.some((action,index)=>action.kind==='camera'&&index!==actions.length-1))return clarify('Изменение масштаба или показ области должны быть последним шагом.');
  if(actions.some(a=>a.kind==='board-command'&&a.command.kind==='delete')&&actions.some(a=>a.kind==='select'&&a.target==='all'))return clarify('Не объединяю выбор всей доски с удалением. Выделите только конкретные объекты.');
  return {kind:'plan',plan:{actions,summary:parts,needsConfirmation:actions.some(a=>a.kind==='board-command'&&(a.command.kind==='delete'||multi))}};
}
