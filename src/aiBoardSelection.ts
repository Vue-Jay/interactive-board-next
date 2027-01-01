import type {Item} from './boardModel';
import type {NativeCoreContext} from './aiBoardNativeCore';

const types:Record<string,Item['kind']>={
 'текстовые объекты':'text','тексты':'text','заметки':'sticky','стикеры':'sticky','фигуры':'shape','штрихи карандаша':'pen','штрихи маркера':'marker','изображения':'image','pdf':'pdf','фреймы':'frame','соединители':'connector','таблицы':'table','формулы':'formula','графики':'graph','дроби':'fraction','чек-листы':'checklist','тесты':'quiz','карточки':'flashcard','шторки':'cover','медиа-ссылки':'linkmedia'
};
const names:Partial<Record<Item['kind'],string>>={text:'текст',sticky:'заметка',shape:'фигура',pen:'штрих карандаша',marker:'штрих маркера',image:'изображение',pdf:'PDF',frame:'фрейм',connector:'соединитель',table:'таблица',formula:'формула',graph:'график',fraction:'дробь',checklist:'чек-лист',quiz:'тест',flashcard:'карточка',cover:'шторка',linkmedia:'медиа-ссылка'};
const idPattern=/^[A-Za-z0-9:_-]{1,80}$/;
const number='[+-]?\\d{1,6}(?:[.,]\\d{1,2})?';
const point=`\\(\\s*(${number})\\s*;\\s*(${number})\\s*\\)`;
const world=(n:number)=>Number.isFinite(n)&&Math.abs(n)<=100000;
/** Read-only help question. Literal object-creation strings are not commands. */
export function parseBoardCapabilityRequest(raw:string):'query'|'clarify'|null{
 const s=raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 if(/^(?:что (?:я могу|можно) сделать с выделенным объектом|какие действия доступны для выделенного|покажи доступные команды для выделенного)$/iu.test(s))return 'query';
 if(/^(?:что (?:я могу|можно) сделать с выделенн|какие действия доступны для выделенн|покажи доступные команды для выделенн)/iu.test(s))return 'clarify';
 return null;
}
export type SelectionRequest={kind:'type';itemKind:Item['kind']}|{kind:'region';left:number;top:number;right:number;bottom:number}|{kind:'ids';ids:string[]}|{kind:'describe'};
export type SelectionParse={kind:'request';request:SelectionRequest}|{kind:'clarify';message:string}|null;
const clarify=():SelectionParse=>({kind:'clarify',message:'Укажите отдельную точную команду: «Выдели все видимые текстовые объекты», «Выдели объекты с центрами в прямоугольнике (10; 20)–(300; 400)», «Выдели объекты с ID «a», «b»» или «Опиши геометрию выделенного». Ничего не изменено.'});
export function parseBoardSelectionRequest(prompt:string):SelectionParse{
 const s=prompt.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 const request=(request:SelectionRequest):SelectionParse=>({kind:'request',request});
 const type=s.match(/^выдели все видимые\s+(.+)$/iu);if(type){const key=type[1].toLocaleLowerCase('ru'),kind=Object.prototype.hasOwnProperty.call(types,key)?types[key]:undefined;return kind?request({kind:'type',itemKind:kind}):clarify();}
 const region=s.match(new RegExp(`^выдели объекты с центрами в прямоугольнике ${point}\\s*[-–—]\\s*${point}$`,'iu'));
 if(region){const [left,top,right,bottom]=region.slice(1).map(x=>Number(x.replace(',','.')));return [left,top,right,bottom].every(world)&&left<right&&top<bottom?request({kind:'region',left,top,right,bottom}):clarify();}
 const ids=s.match(/^выдели (?:объект|объекты) с ID\s+(.+)$/iu);
 if(ids){const parts=ids[1].split(/\s*[,]\s*/u),list=parts.map(p=>p.match(/^«([A-Za-z0-9:_-]{1,80})»$/u)?.[1]);return list.length<=250&&list.every((x):x is string=>!!x)&&new Set(list).size===list.length?request({kind:'ids',ids:list}):clarify();}
 if(/^опиши геометрию выделенного$/iu.test(s))return request({kind:'describe'});
 // New specialized intents are standalone. Do not let a malformed one fall into generic fuzzy matching.
 if(/^(?:выдели\s+все\s+видим|выдели\s+объект[ы]?\s+с\s+(?:центрами|id)|опиши\s+геометри|(?:выполни|сделай)\s+по\s+шагам:[\s\S]*(?:выдели\s+все\s+видим|выдели\s+объект[ы]?\s+с\s+(?:центрами|id)|опиши\s+геометри))/iu.test(s))return clarify();
 return null;
}
export type SelectionContext={native:NativeCoreContext;renderedIds:ReadonlySet<string>;canSelect:boolean};
export type SelectionResult={selectedIds:string[];receipt:string;describe:boolean};
const safeGeometry=(item:Item)=>[item.x,item.y,item.width,item.height,item.rotation??0].every(Number.isFinite)&&item.width>0&&item.height>0;
function onScreen(item:Item,viewport:NativeCoreContext['viewport']){
 const a=(item.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(a))*item.width+Math.abs(Math.sin(a))*item.height,h=Math.abs(Math.cos(a))*item.height+Math.abs(Math.sin(a))*item.width;
 const x=item.x+(item.width-w)/2,y=item.y+(item.height-h)/2;return x+w>viewport.left&&x<viewport.right&&y+h>viewport.top&&y<viewport.bottom;
}
export function prepareBoardSelection(action:SelectionRequest,items:readonly Item[],selectedIds:readonly string[],ctx:SelectionContext):SelectionResult|string{
 const {native,renderedIds}=ctx,v=native.viewport;
 if(!ctx.canSelect||!native.stamp||!Object.values(v).every(Number.isFinite)||v.left>=v.right||v.top>=v.bottom||new Set(items.map(i=>i.id)).size!==items.length)return 'Точное выделение пока недоступно.';
 const visible=items.filter(i=>!i.hidden&&native.visibleIds.has(i.id)&&renderedIds.has(i.id)&&safeGeometry(i)&&onScreen(i,v)&&!!names[i.kind]);
 let targets:Item[];
 if(action.kind==='type'){
  if(!Object.values(types).includes(action.itemKind))return 'Этот тип объектов не поддерживается.';
  targets=visible.filter(i=>i.kind===action.itemKind);
 }else if(action.kind==='region'){
  const {left,top,right,bottom}=action;if(![left,top,right,bottom].every(world)||left>=right||top>=bottom||left<v.left||top<v.top||right>v.right||bottom>v.bottom)return 'Покажите весь указанный прямоугольник на холсте.';
  targets=visible.filter(i=>i.x+i.width/2>=left&&i.x+i.width/2<=right&&i.y+i.height/2>=top&&i.y+i.height/2<=bottom);
 }else if(action.kind==='ids'||action.kind==='describe'){
  const ids=action.kind==='ids'?action.ids:selectedIds;
  if(!ids.length||ids.length>250||ids.some(i=>!idPattern.test(i))||new Set(ids).size!==ids.length)return 'Укажите непустой однозначный набор объектов.';
  const wanted=new Set(ids);targets=visible.filter(i=>wanted.has(i.id));if(targets.length!==wanted.size)return 'Не все указанные объекты доступны в видимой области.';
 }else return 'Действие не поддерживается.';
 if(!targets.length)return 'В видимой области нет подходящих объектов. Выделение оставлено без изменения.';
 if(targets.length>250)return 'Слишком много объектов для точного выделения; ограничьте область.';
 const wanted=new Set(targets.map(i=>i.id));
 if(action.kind==='describe'){
  if(targets.length>25)return 'Для подробного описания выберите не более 25 объектов.';
  return {selectedIds:[...selectedIds],describe:true,receipt:'Геометрия выбранных объектов (единицы доски; исходные прямоугольники модели до поворота, не пиксели экрана):\n'+targets.map(i=>`${names[i.kind]} · ID ${i.id}: (${i.x}; ${i.y}), ${i.width} × ${i.height}, поворот ${i.rotation??0}°, ${i.locked?'заблокирован':'не заблокирован'}`).join('\n')};
 }
 if(targets.some(i=>i.locked||!idPattern.test(i.id)||i.groupId&&items.some(other=>other.groupId===i.groupId&&!wanted.has(other.id))))return 'Набор включает заблокированный объект или неполную группу; уточните выбор. Ничего не изменено.';
 return {selectedIds:targets.map(i=>i.id),describe:false,receipt:`Выбрано ${targets.length} объектов${action.kind==='region'?' по центрам внутри указанного прямоугольника':''}.`};
}
