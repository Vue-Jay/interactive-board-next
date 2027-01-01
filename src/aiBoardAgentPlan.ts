import {parseBoardPresentationRequest} from './aiBoardPresentation';
import {parseBoardGroupTransformRequest,type GroupTransformAction} from './aiBoardGroupTransform';
import {parseBoardImageCropRequest,type ImageCropAction} from './aiBoardImageCrop';
import {parseBoardLayoutNativeRequest,type LayoutNativeAction} from './aiBoardLayoutNative';
import {parseContextualBoardAction} from './aiBoardActionContext';
import {parseBoardSelectionRequest,parseBoardCapabilityRequest} from './aiBoardSelection';
import {parseBoardStyleBackgroundRequest,type RichTextAction,type BackgroundAction} from './aiBoardStyleBackground';
import type {FrameAction} from './aiBoardFrameActions';
import type {BoundConnectorAction} from './aiBoardBoundConnectors';
import type { NativeCoreAction } from './aiBoardNativeCore';
import type { BoardAssistantCommand } from './aiBoardAssistant';
import { parseBoardAssistantCommand } from './aiBoardAssistant';
import { compileGraphExpression } from './lektrusGraphExpression';
import { parseObjectResponseRequest } from './aiBoardObjectResponseRequest';
import type { Point, ShapeType } from './boardModel';

export type BoardAgentAction =
  | NativeCoreAction
  | LayoutNativeAction
  | ImageCropAction
  | GroupTransformAction
  | BoundConnectorAction
  | FrameAction
  | RichTextAction
  | BackgroundAction
  | {kind:'clipboard-paste'}
  | {kind:'board-command'; command:BoardAssistantCommand; selectedTarget?:boolean}
  | {kind:'select'; target:'all'|'none'|{query:string}}
  | {kind:'tool'; tool:'select'|'pen'|'marker'|'eraser'|'hand'|'lasso'|'sticky'|'text'|'shape'|'connector'|'frame'|'table'|'formula'|'graph'|'checklist'|'quiz'|'flashcard'|'cover'|'media'|'linkmedia'}
  | {kind:'camera'; action:'fit-all'|'fit-selected'|'zoom-in'|'zoom-out'|'reset'|'pan'|'zoom-exact'; dx?:number;dy?:number;zoom?:number}
  | {kind:'geometry'; shape:ShapeType;x?:number;y?:number;width:number;height:number;text?:string}
  | {kind:'ink-path';tool:'pen'|'marker';points:Point[];color?:string;weight?:number}
  | {kind:'style';target:'selected'|'selected-text';patch:{color?:string;fontSize?:number;fontWeight?:'normal'|'bold';fontStyle?:'normal'|'italic';textAlign?:'left'|'center'|'right';weight?:number}}
  | {kind:'ink-setting';tool:'pen'|'marker'|'eraser';color?:string;size?:number}
  | {kind:'position';x:number;y:number}
  | {kind:'size';width:number;height:number};
export type BoardAgentPlan={actions:BoardAgentAction[];summary:string[];needsConfirmation:boolean;nativeCompound?:'text'};
export type BoardAgentPlanResult={kind:'plan';plan:BoardAgentPlan}|{kind:'clarify';message:string}|null;

const clarify=(message:string):NonNullable<BoardAgentPlanResult>=>({kind:'clarify',message});
const supportedCommands=new Set<BoardAssistantCommand['kind']>([
  'rename','delete','duplicate','move','resize','rotate','reset-rotation','layer','lock','unlock','hide','show',
  'group','ungroup','align','distribute','equalize',
  'create-sticky','create-text','create-checklist','create-formula','create-table','create-chart','create-quiz',
  'create-flashcard','create-fraction','create-frame','create-shape','create-graph',
  'create-cover','create-connector','create-ink'
]);
const tools:Record<string,Extract<BoardAgentAction,{kind:'tool'}>['tool']>={
  'выделение':'select','курсор':'select','карандаш':'pen','перо':'pen','маркер':'marker',
  'ластик':'eraser','рука':'hand','руку':'hand','лассо':'lasso','петля':'lasso','петлю':'lasso',
  'стикер':'sticky','заметка':'sticky','заметку':'sticky','текст':'text','фигура':'shape','фигуру':'shape','фигуры':'shape',
  'связь':'connector','соединитель':'connector','фрейм':'frame','рамка':'frame','таблица':'table','таблицу':'table',
  'формула':'formula','формулу':'formula','график':'graph','чек-лист':'checklist','чеклист':'checklist','список':'checklist',
  'мини-тест':'quiz','викторина':'quiz','карточка вопрос-ответ':'flashcard','карточка вопрос–ответ':'flashcard','карточку':'flashcard',
  'шторка':'cover','шторку':'cover','фото / pdf':'media','фото/pdf':'media','фото':'media','pdf':'media','медиа-ссылка':'linkmedia','мультимедиа':'linkmedia','видео':'linkmedia'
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
const startsAction=/^(?:следующий|предыдущий|начни|заверши|останови|запусти|масштабируй|что\s+(?:я\s+могу|можно)\s+сделать\s+с\s+выделенным|какие\s+действия\s+доступны\s+для\s+выделенного|обрежь|кадрируй|разложи|подчеркни|зачеркни|опиши|выдели|выбери|сними|снять|переключи|переключись|включи|приблизь|отдали|умести|сбрось|покажи|создай|добавь|размести|нарисуй|напиши|вставь|найди|отыщи|переименуй|измени|удали|удалить|убери|скопируй|дублируй|дублировать|перемести|сдвинь|увеличь|уменьши|расширь|сузь|сделай|поверни|подними|опусти|заблокируй|разблокируй|скрой|спрячь|восстанови|сгруппируй|разгруппируй|объедини|разъедини|выровняй|распредели|отмени|повтори|очисти|загрузи|прикрепи|покрась|перекрась|установи|поставь|прокрути)(?=$|[\s:,.!?])/iu;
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

const scalar='-?\\d{1,6}(?:[.,]\\d{1,3})?';
const coordPattern='\\(\\s*(?:'+scalar+'\\s*;\\s*'+scalar+'|-?\\d{1,6}(?:\\.\\d{1,3})?\\s*,\\s*-?\\d{1,6}(?:\\.\\d{1,3})?)\\s*\\)';
const reading=(s:string)=>Number(s.replace(',','.'));
const validNum=(n:number,min:number,max:number)=>Number.isFinite(n)&&n>=min&&n<=max;
const pointOf=(s:string):Point=>{
  const parts=s.slice(1,-1).split(s.includes(';')?';':',');
  return {x:reading(parts[0].trim()),y:reading(parts[1].trim())};
};
const validPoint=(p:Point)=>validNum(p.x,-1e5,1e5)&&validNum(p.y,-1e5,1e5);
const dimensionError='Размер должен быть от 24 до 4000 единиц, а координаты и края фигуры — в пределах ±100000.';
const colorWords:Record<string,string>={};
for(const [color,names] of [
  ['#ff0000','красный красным красная красную красного'],
  ['#0000ff','синий синим синяя синюю синего'],
  ['#008000','зелёный зелёным зелёная зелёную зелёного зеленый зеленым зеленая зеленую зеленого'],
  ['#000000','чёрный чёрным чёрная чёрную чёрного черный черным черная черную черного'],
  ['#ffffff','белый белым белая белую белого'],
  ['#ffff00','жёлтый жёлтым жёлтая жёлтую жёлтого желтый желтым желтая желтую желтого'],
  ['#ffa500','оранжевый оранжевым оранжевая оранжевую оранжевого'],
  ['#800080','фиолетовый фиолетовым фиолетовая фиолетовую фиолетового'],
  ['#00bfff','голубой голубым голубая голубую голубого'],
  ['#808080','серый серым серая серую серого'],
  ['#ffc0cb','розовый розовым розовая розовую розового'],
  ['#a52a2a','коричневый коричневым коричневая коричневую коричневого'],
] as const)for(const name of names.split(' '))colorWords[name]=color;
const colorOf=(s:string)=>/^#[0-9a-f]{6}$/iu.test(s)?s.toLowerCase():colorWords[s.toLowerCase()];
const colorToken='(?:#[0-9a-fA-F]{6}|[а-яёА-ЯЁ]+)';
const exactGeometry=(shape:ShapeType,width:number,height:number,anchor?:Point,center=false):BoardAgentAction|string=>{
  if(!validNum(width,24,4000)||!validNum(height,24,4000))return dimensionError;
  if(!anchor)return {kind:'geometry',shape,width,height};
  if(!validPoint(anchor))return dimensionError;
  const x=center?anchor.x-width/2:anchor.x,y=center?anchor.y-height/2:anchor.y;
  if(!validPoint({x,y})||!validPoint({x:x+width,y:y+height}))return dimensionError;
  return {kind:'geometry',shape,x,y,width,height};
};
const strokeValid=(tool:'pen'|'marker'|'eraser',size:number)=>tool==='eraser'
  ?validNum(size,6,92)&&Number.isInteger(size)
  :validNum(size,tool==='pen'?.5:1,tool==='pen'?22:48)&&Number.isInteger(size*2);
const brushOf=(s:string):'pen'|'marker'|'eraser'=>s.toLowerCase().startsWith('карандаш')||s.toLowerCase().startsWith('пер')?'pen':s.toLowerCase().startsWith('маркер')?'marker':'eraser';
const selectedGrammar='(выделенн(?:ое|ый|ые|ого|ых)(?:\\s+(?:объект(?:ы|а|ов)?|элемент(?:ы|а|ов)?|текст(?:а)?))?|выбранн(?:ое|ый|ые|ого|ых)(?:\\s+(?:объект(?:ы|а|ов)?|элемент(?:ы|а|ов)?|текст(?:а)?))?)';
const styleTarget=(s:string):'selected'|'selected-text'=>/текст/iu.test(s)?'selected-text':'selected';
function directAction(value:string):BoardAgentAction|string|null{
  let m=value.match(new RegExp('^(?:(?:установи|поставь|измени)\\s+масштаб(?: доски)?\\s+(?:до\\s+)?|(?:увеличь|уменьши)\\s+масштаб(?: доски)?\\s+до\\s+)('+scalar+')\\s*%$','iu'));
  if(m){
    const percent=reading(m[1]);if(!validNum(percent,10,800))return 'Масштаб должен быть от 10 до 800%.';
    return {kind:'camera',action:'zoom-exact',zoom:percent/100};
  }
  m=value.match(new RegExp('^(?:сдвинь|перемести|прокрути)\\s+(камеру|вид доски|доску)\\s+(влево|вправо|вверх|вниз)\\s+на\\s+('+scalar+')(?:\\s+(?:пиксел(?:ь|я|ей)|px))?$','iu'));
  if(m){
    const delta=reading(m[3]);if(!validNum(delta,1,3000))return 'Сдвиг должен быть от 1 до 3000 экранных пикселей.';
    const dir=m[2].toLowerCase(),n=m[1].toLowerCase()==='камеру'?-delta:delta;
    return {kind:'camera',action:'pan',dx:dir==='вправо'?n:dir==='влево'?-n:0,dy:dir==='вниз'?n:dir==='вверх'?-n:0};
  }
  m=value.match(new RegExp('^(?:перемести|сдвинь)\\s+(?:(?:левый верхний угол\\s+)?(?:выделенного|выбранного)|(?:выделенное|выбранное)(?:\\s+(?:объект|элемент))?)\\s+в\\s+(?:точку\\s+)?('+coordPattern+')$','iu'));
  if(m){
    const p=pointOf(m[1]);if(!validPoint(p))return dimensionError;
    return {kind:'position',...p};
  }
  m=value.match(new RegExp('^(?:установи|измени)\\s+ширину\\s+(?:выделенного|выбранного)(?:\\s+объекта)?\\s+('+scalar+')\\s+и\\s+высоту\\s+('+scalar+')$','iu'))
    ??value.match(new RegExp('^(?:установи|измени)\\s+размер\\s+(?:выделенного|выбранного)(?:\\s+объекта)?\\s+(?:на\\s+)?('+scalar+')\\s*(?:×|x|х|на)\\s*('+scalar+')$','iu'));
  if(m){
    const width=reading(m[1]),height=reading(m[2]);
    return validNum(width,24,4000)&&validNum(height,24,4000)?{kind:'size',width,height}:dimensionError;
  }
  // Coordinates use semicolons when decimal comma is needed; (20, 30) is accepted as a pair.
  m=value.match(new RegExp('^(?:нарисуй|создай|добавь)\\s+(?:линию|отрезок)(?:\\s+(карандашом|маркером))?\\s+от\\s+('+coordPattern+')\\s+до\\s+('+coordPattern+')(?:\\s+цветом\\s+('+colorToken+'))?(?:\\s+толщиной\\s+('+scalar+'))?$','iu'));
  if(m){
    const tool=m[1]?.toLowerCase()==='маркером'?'marker':'pen',points=[pointOf(m[2]),pointOf(m[3])];
    if(!points.every(validPoint)||points[0].x===points[1].x&&points[0].y===points[1].y)return 'Укажите две различные точки в пределах ±100000.';
    const color=m[4]?colorOf(m[4]):undefined,weight=m[5]?reading(m[5]):undefined;
    if(m[4]&&!color)return 'Неизвестный цвет; используйте #RRGGBB или название основного цвета.';
    if(weight!==undefined&&!strokeValid(tool,weight))return 'Толщина выходит за пределы инструмента (карандаш 0,5–22; маркер 1–48; шаг 0,5).';
    return {kind:'ink-path',tool,points,...(color?{color}:{}),...(weight!==undefined?{weight}:{})};
  }
  m=value.match(/^(?:нарисуй|создай|добавь)\s+(прямоугольник|круг|окружность|квадрат|стрелку)\s+(.+)$/iu);
  if(m){
    const shape=({прямоугольник:'rectangle',круг:'circle',окружность:'circle',квадрат:'square',стрелку:'arrow'} as const)[m[1].toLowerCase() as 'прямоугольник'|'круг'|'окружность'|'квадрат'|'стрелку'];
    let rest=m[2],anchor:Point|undefined,center=false;
    const prefix=new RegExp('^(?:с\\s+левым верхним углом\\s+|с центром(?: в точке)?\\s+)('+coordPattern+')\\s+','iu');
    const suffix=new RegExp('\\s+(?:с\\s+левым верхним углом\\s+|с центром(?: в точке)?\\s+)('+coordPattern+')$','iu');
    let position=rest.match(prefix);
    if(position){anchor=pointOf(position[1]);center=/центром/iu.test(position[0]);rest=rest.slice(position[0].length);}
    else if((position=rest.match(suffix))){anchor=pointOf(position[1]);center=/центром/iu.test(position[0]);rest=rest.slice(0,position.index).trim();}
    if(shape==='circle'){
      const d=rest.match(new RegExp('^(радиусом|диаметром)\\s+('+scalar+')$','iu'));
      if(d){const diameter=reading(d[2])*(d[1].toLowerCase()==='радиусом'?2:1);return exactGeometry(shape,diameter,diameter,anchor,center);}
    }
    if(shape==='square'){
      const side=rest.match(new RegExp('^со стороной\\s+('+scalar+')$','iu'));
      if(side){const n=reading(side[1]);return exactGeometry(shape,n,n,anchor,center);}
    }
    const size=rest.match(new RegExp('^шириной\\s+('+scalar+')\\s+и\\s+высотой\\s+('+scalar+')$','iu'))
      ??rest.match(new RegExp('^размером\\s+('+scalar+')\\s*(?:×|x|х|на)\\s*('+scalar+')$','iu'));
    if(size){
      const width=reading(size[1]),height=reading(size[2]);
      if((shape==='circle'||shape==='square')&&width!==height)return 'Круг и квадрат должны иметь равные ширину и высоту.';
      return exactGeometry(shape,width,height,anchor,center);
    }
    if(anchor)return 'Укажите точные размеры фигуры; положение без размеров неоднозначно.';
  }
  m=value.match(new RegExp('^(?:покрась|перекрась)\\s+'+selectedGrammar+'\\s+в\\s+('+colorToken+')(?:\\s+цвет)?$','iu'))
    ??value.match(new RegExp('^(?:установи|измени)\\s+цвет\\s+'+selectedGrammar+'\\s+(?:на\\s+)?('+colorToken+')$','iu'))
    ??value.match(new RegExp('^сделай\\s+'+selectedGrammar+'\\s+('+colorToken+')$','iu'));
  if(m){
    const color=colorOf(m[2]);if(color)return {kind:'style',target:styleTarget(m[1]),patch:{color}};
  }
  m=value.match(new RegExp('^(?:установи|измени)\\s+размер шрифта\\s+'+selectedGrammar+'\\s+(?:(?:на|до)\\s+)?('+scalar+')$','iu'));
  if(m){
    const n=reading(m[2]);if(!validNum(n,8,128)||!Number.isInteger(n))return 'Укажите целый размер шрифта от 8 до 128; для отдельных виджетов действуют их собственные пределы.';
    return {kind:'style',target:styleTarget(m[1]),patch:{fontSize:n}};
  }
  m=value.match(new RegExp('^сделай\\s+'+selectedGrammar+'\\s+(жирным|полужирным|обычным шрифтом|курсивом|прямым шрифтом)$','iu'));
  if(m){
    const kind=m[2].toLowerCase();
    const patch:Extract<BoardAgentAction,{kind:'style'}>['patch']=kind==='курсивом'?{fontStyle:'italic'}:kind==='прямым шрифтом'?{fontStyle:'normal'}:{fontWeight:kind==='обычным шрифтом'?'normal':'bold'};
    return {kind:'style',target:styleTarget(m[1]),patch};
  }
  m=value.match(new RegExp('^выровняй\\s+текст\\s+'+selectedGrammar+'\\s+по\\s+(левому краю|центру|правому краю)$','iu'));
  if(m)return {kind:'style',target:styleTarget(m[1]),patch:{textAlign:/левому/iu.test(m[2])?'left':/правому/iu.test(m[2])?'right':'center'}};
  m=value.match(new RegExp('^(?:установи|измени)\\s+толщину\\s+'+selectedGrammar+'\\s+(?:на\\s+)?('+scalar+')$','iu'));
  if(m){
    const n=reading(m[2]);if(!validNum(n,.5,48)||!Number.isInteger(n*2))return 'Толщина должна быть 0,5–48 с шагом 0,5; точный предел зависит от инструмента.';
    return {kind:'style',target:styleTarget(m[1]),patch:{weight:n}};
  }
  m=value.match(new RegExp('^(?:установи|измени)\\s+цвет\\s+(карандаша|пера|маркера|ластика)\\s+(?:на\\s+)?('+colorToken+')$','iu'));
  if(m){
    const tool=brushOf(m[1]),color=colorOf(m[2]);
    if(tool==='eraser'||!color)return 'Цвет можно задать карандашу или маркеру: название основного цвета или #RRGGBB.';
    return {kind:'ink-setting',tool,color};
  }
  m=value.match(new RegExp('^(?:установи|измени)\\s+(?:толщину|размер)\\s+(карандаша|пера|маркера|ластика)\\s+(?:на\\s+)?('+scalar+')(?:\\s*(?:px|пиксел(?:ь|я|ей)))?$','iu'));
  if(m){
    const tool=brushOf(m[1]),size=reading(m[2]);if(!strokeValid(tool,size))return 'Размер вне диапазона инструмента: карандаш 0,5–22; маркер 1–48; ластик 6–92 пикселя.';
    return {kind:'ink-setting',tool,size};
  }
  return null;
}

// Unsupported viewport/shape dimension language must never fall back to
// legacy fuzzy move/resize or a default-sized figure.
function unsupportedSpatialIntent(raw:string):string|null{
  const text=maskQuotes(raw).mask.trim();
  if(/^(?:перемести|сдвинь|подними|опусти|поверни|измени|установи|поставь)\s+(?:камеру|вид доски|доску|масштаб(?: доски)?)(?=$|[\s:,.!?])/iu.test(text)||
    /^(?:увеличь|уменьши|сбрось|поставь|установи|измени)\s+масштаб(?: доски)?\s+(?:до|на|в|ровно|\d)/iu.test(text))
    return 'Такое управление камерой пока не поддерживается. Используйте «приблизь доску», «отдали доску» или «сбрось масштаб». Ничего не изменено.';
  if(/^(?:нарисуй|создай|добавь)\s+(?:круг|окружность|квадрат|прямоугольник|треугольник|овал|эллипс|стрелку|линию|отрезок)\s+(?:[^:]*?)(?:радиус|диаметр|сторон|ширин|высот|размер|координат|центр|угол|угл|от\s*\(|до\s*\(|толщин|цветом|\d+\s*(?:на|[×xх]))/iu.test(text))
    return 'Укажите точные размеры и положение в поддерживаемом формате, например «нарисуй круг радиусом 40 с центром (100; 200)». Линия — от (x; y) до (x; y). Ничего не изменено.';
  if(/^(?:покрась|перекрась)\s+|^(?:установи|измени)\s+(?:цвет|толщину|размер шрифта|ширину|высоту|размер|масштаб)(?=$|\s)/iu.test(text)||/^(?:перемести|сдвинь)\s+(?:левый верхний угол\s+)?(?:выделенн|выбранн)[а-яё]*.*\s+в\s+(?:точку|\()/iu.test(text))
    return 'Уточните точное значение и выбранный объект; ничего не изменено.';
  return null;
}
function isNamedMutation(value:string):boolean{const command=parseBoardAssistantCommand(value);return 'query' in command&&supportedCommands.has(command.kind);}
function makeAction(raw:string,allowLegacy:boolean):BoardAgentAction|string|null{
  const value=raw.trim().replace(/[.!?]$/,'').trim();
  if(!value)return 'Пустой шаг плана.';
  if(parseObjectResponseRequest(value))return 'Действия внутри учебных объектов выполняются отдельной командой, не внутри составного плана.';
  const scope=maskQuotes(value);
  if(!scope.balanced)return 'Закройте кавычки вокруг названия или содержимого.';
  if(/^(?:не(?:\s+надо|\s+нужно|\s+хочу)?|давай\s+не)\s+/iu.test(scope.mask)||cannotScope.test(scope.mask))return 'Условия, исключения и отрицания нельзя надёжно выполнить как план. Уточните конкретное действие.';
  const precise=directAction(value);if(precise)return precise;
  const unsupported=unsupportedSpatialIntent(value);if(unsupported)return unsupported;
  if(/^(?:выдели|выбери)\s+(?:все|всё)(?:\s+(?:объекты|элементы))?$/iu.test(value))return {kind:'select',target:'all'};
  if(/^(?:сними|снять|сбрось)\s+выделение$|^ничего не выделяй$/iu.test(value))return {kind:'select',target:'none'};
  const toolMatch=value.match(/^(выбери|включи|переключись на|переключи(?:сь)?\s+на)\s+(инструмент\s+)?(.+)$/iu);
  if(toolMatch){
    const tool=tools[toolMatch[3].toLowerCase()];
    const explicitTool=Boolean(toolMatch[2])||/^(?:включи|переключ)/iu.test(toolMatch[1]);
    if(tool&&(explicitTool||['select','pen','marker','eraser','hand','lasso'].includes(tool)))return {kind:'tool',tool};
    if(explicitTool)return 'Неизвестный или недоступный инструмент. Ничего не изменено.';
  }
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
  const standaloneMutation='query' in command&&supportedCommands.has(command.kind);
  if(!allowLegacy&&command.kind==='resize'&&/^(?:увеличь|уменьши|сделай)\s+(?:число\s+)?[+−-]?\d+(?:[.,]\d+)?(?=$|[\s.!?])/iu.test(value))return null;
  if(!allowLegacy&&!selectedTarget&&!standaloneMutation)return null;
  // The legacy parser strips an initial type word from resize/find targets.
  // Exact execution cannot silently ignore that kind constraint and mutate a
  // same-named object of another type. Ask for the exact quoted title or select it.
  const strippedKind=/^(?:увеличь|уменьши|расширь|сузь|сделай|найди|найти|отыщи)\s+(?:заметк[а-яё]*|стикер[а-яё]*|записк[а-яё]*|формул[а-яё]*|таблиц[а-яё]*|диаграмм[а-яё]*|график[а-яё]*|текст[а-яё]*|надпис[а-яё]*|фигур[а-яё]*|спис[а-яё]*|чек.?лист[а-яё]*|карточ[а-яё]*|тест[а-яё]*|вопрос[а-яё]*|задан[а-яё]*|упражнен[а-яё]*|материал[а-яё]*)\s+\S/iu;
  if((command.kind==='resize'||command.kind==='find')&&!selectedTarget&&strippedKind.test(value))return 'Укажите точное название объекта в кавычках или предварительно выделите его. Тип объекта нельзя безопасно отбросить.';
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
    if(parseBoardPresentationRequest(part))return clarify('Навигацию показа выполняйте отдельной командой только в штатном режиме показа. Ничего не изменено.');
    if(parseBoardGroupTransformRequest(part))return clarify('Точную группу изменяйте отдельной командой. Ничего не изменено.');
    if(parseBoardImageCropRequest(part))return clarify('Обрезку изображения выполняйте отдельной точной командой. Ничего не изменено.');
    if(parseBoardLayoutNativeRequest(part))return clarify('Фрейм вокруг объектов и раскладку PDF выполняйте отдельной командой. Ничего не изменено.');
    if(parseContextualBoardAction(part))return clarify('Контекстную команду выполняйте отдельно после проверенного точного выделения. Ничего не изменено.');
    if(parseBoardCapabilityRequest(part))return clarify('Вопрос о доступных командах задайте отдельно. Ничего не изменено.');
    if(parseBoardSelectionRequest(part))return clarify('Точное выделение по типу, области, ID или описание геометрии выполняйте отдельной командой. Ничего не изменено.');
    if(multi){const rich=parseBoardStyleBackgroundRequest(part);if(rich){if(rich.kind==='clarify'||rich.action.kind!=='rich-text'||!prefixed)return clarify('В составном оформлении допустимы только точные команды одного текста. Ничего не изменено.');actions.push(rich.action);continue;}}
    const action=makeAction(part,multi);
    if(!action)return multi?clarify('Не распознал один из шагов. Ничего не изменю.'):null;
    if(typeof action==='string')return multi||Boolean(unsupportedSpatialIntent(part))||isNamedMutation(part)||/(?:^|\s)(?:выделенн|выбранн)[а-яё]*(?=\s|$)/iu.test(maskQuotes(part).mask)||/^(?:выдели|выбери|включи|переключи|приблизь|отдали|умести|сбрось выделение|сними выделение)/iu.test(part)?clarify(action):null;
    actions.push(action);
  }
  if(actions.some(action=>action.kind==='rich-text')){
    const eligible=(action:BoardAgentAction)=>action.kind==='rich-text'||action.kind==='style'&&action.target==='selected-text'&&Object.keys(action.patch).length===1&&Object.keys(action.patch).every(key=>['color','fontSize','fontWeight','fontStyle','textAlign'].includes(key));
    if(!prefixed||actions.length<2||actions.length>5||!actions.every(eligible))return clarify('Составное оформление: 2–5 точных шагов только одного выбранного текста, без других действий. Ничего не изменено.');
    return {kind:'plan',plan:{actions,summary:parts,needsConfirmation:true,nativeCompound:'text'}};
  }
  if(actions.some((action,index)=>action.kind==='camera'&&index!==actions.length-1))return clarify('Изменение масштаба или показ области должны быть последним шагом.');
  if(actions.some(a=>a.kind==='board-command'&&a.command.kind==='delete')&&actions.some(a=>a.kind==='select'&&a.target==='all'))return clarify('Не объединяю выбор всей доски с удалением. Выделите только конкретные объекты.');
  return {kind:'plan',plan:{actions,summary:parts,needsConfirmation:actions.some(a=>a.kind==='board-command'&&(a.command.kind==='delete'||multi)||multi&&['geometry','ink-path','style','ink-setting','position','size'].includes(a.kind))}};
}
