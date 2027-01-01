import type {Item} from './boardModel';
import type {BoardAgentAction,BoardAgentPlan} from './aiBoardAgentPlan';
import {parseBoardAgentPlan} from './aiBoardAgentPlan';
import {prepareBoardAgentPlan,type BoardAgentExecutionContext} from './aiBoardAgentExecution';
import {parseBoardStyleBackgroundRequest} from './aiBoardStyleBackground';
import {parseBoardNativeCoreRequest} from './aiBoardNativeCore';
import {parseBoardFrameRequest} from './aiBoardFrameActions';
import {parseBoardImageCropRequest} from './aiBoardImageCrop';
import {layoutVisualBounds} from './aiBoardLayoutNative';
export type CapabilityRole={isGuest:boolean;teacherActual:boolean};
export type CapabilityResult={message:string;examples:readonly string[]};
const labels:Partial<Record<Item['kind'],string>>={text:'текста',sticky:'заметки',shape:'фигуры',connector:'соединителя',pdf:'PDF',frame:'фрейма',image:'изображения'};
const defaults:Record<string,unknown>={color:'#202124',fontSize:20,fontWeight:'normal',fontStyle:'normal',textAlign:'left',textDecoration:'none',textList:'none',lineHeight:1.45};
const simpleStyle=(a:BoardAgentAction)=>a.kind==='style'&&Object.keys(a.patch).length===1&&Object.keys(a.patch).every(k=>['color','fontSize','fontWeight','fontStyle','textAlign'].includes(k));
function parseExample(example:string):BoardAgentPlan|null{
 // A closed allowlist, not the general parse→execute route. Dry-run never
 // prepares anything that can allocate an ID or open a UI/storage/network path.
 const rich=parseBoardStyleBackgroundRequest(example);if(rich?.kind==='action'&&rich.action.kind==='rich-text')return {actions:[rich.action],summary:[example],needsConfirmation:false};
 const native=parseBoardNativeCoreRequest(example);if(native?.kind==='action'&&native.action.kind==='pdf-page'&&['next','previous'].includes(native.action.mode))return {actions:[native.action],summary:[example],needsConfirmation:false};
 const frame=parseBoardFrameRequest(example);if(frame?.kind==='action'&&['fit','aspect','order'].includes(frame.action.mode))return {actions:[frame.action],summary:[example],needsConfirmation:false};
 const crop=parseBoardImageCropRequest(example);if(crop?.kind==='action'&&example==='Восстанови полное выделенное изображение')return {actions:[crop.action],summary:[example],needsConfirmation:true};
 const parsed=parseBoardAgentPlan(example);return parsed?.kind==='plan'&&parsed.plan.actions.length===1&&simpleStyle(parsed.plan.actions[0])?parsed.plan:null;
}
function candidates(item:Item,role:CapabilityRole,isStudent:boolean):string[]{
 switch(item.kind){
  case 'text':return ['Подчеркни выделенный текст','Убери подчёркивание выделенного текста','Сделай выделенный текст маркированным списком','Сделай выделенный текст нумерованным списком','Убери оформление списка выделенного текста','Установи межстрочный интервал выделенного текста 1,75','Установи межстрочный интервал выделенного текста 1,45','Сделай выделенный текст жирным','Сделай выделенный текст обычным шрифтом','Покрась выделенный текст в #008000','Покрась выделенный текст в #ff0000'];
  case 'shape':case 'connector':return ['Покрась выделенное в #008000','Покрась выделенное в #ff0000'];
  case 'sticky':return item.stickerInk?.length?[]:['Покрась выделенное в #008000','Покрась выделенное в #ff0000'];
  case 'pdf':return ['Следующая страница выделенного PDF','Предыдущая страница выделенного PDF'];
  case 'frame':return isStudent?[]:['Подгони выделенный фрейм по содержимому','Установи формат выделенного фрейма 16:9','Установи формат выделенного фрейма 4:3','Перемести выделенный фрейм раньше в показе','Перемести выделенный фрейм позже в показе'];
  case 'image':return role.teacherActual?['Восстанови полное выделенное изображение']:[];
  default:return [];
 }
}
export function buildSelectedBoardCapabilities(context:BoardAgentExecutionContext,role:CapabilityRole):CapabilityResult{
 const unavailable=(message:string):CapabilityResult=>({message,examples:[]});
 const ids=context.selectedIds,native=context.nativeCore;
 if(ids.length!==1)return unavailable('Выделите один объект: подскажу только команды для текущего однозначного выбора.');
 if(!native||!native.stamp||!native.selectedRenderedIds?.has(ids[0])||!native.visibleIds.has(ids[0])||new Set(context.items.map(i=>i.id)).size!==context.items.length||!Object.values(native.viewport).every(Number.isFinite)||native.viewport.left>=native.viewport.right||native.viewport.top>=native.viewport.bottom)return unavailable('Текущий видимый объект или редактор недоступен. Проверьте выделение.');
 const item=context.items.find(i=>i.id===ids[0]);if(!item||item.hidden||!context.visibleItems(context.items).some(i=>i.id===item.id))return unavailable('Текущий видимый объект недоступен.');
 const b=layoutVisualBounds(item),v=native.viewport;if(![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0||b.x+b.width<=v.left||b.x>=v.right||b.y+b.height<=v.top||b.y>=v.bottom)return unavailable('Текущий объект вне видимой области.');
 if(!context.canEdit||role.isGuest||item.locked||!native.canTransform(item)||context.isStudent&&item.createdBy!==context.actorId||item.groupId&&context.items.some(i=>i.id!==item.id&&i.groupId===item.groupId))return unavailable('Сейчас для этого выбора не предлагаю изменение: учитываю доступность, блокировки, группы и текущую роль. Можно отдельно запросить «Опиши геометрию выделенного».');
 // Keep this read-only hint cheap. A large/ink-heavy document can still use
 // global help; the real action performs its own full validation on demand.
 if(context.items.length>1000||context.items.reduce((n,i)=>n+(i.points?.length??0)+(i.stickerInk??[]).reduce((a,s)=>a+s.points.length,0),0)>60000)return unavailable('Доска слишком большая для быстрой проверки примеров. Напишите «Помощь» для общих команд.');
 const examples:string[]=[];
 for(const example of candidates(item,role,context.isStudent)){
  const plan=parseExample(example);if(!plan)continue;
  const a=plan.actions[0];if(a.kind==='style'&&Object.entries(a.patch).every(([key,value])=>(item[key as keyof Item]??defaults[key])===value))continue;
  const prepared=prepareBoardAgentPlan(plan,{...context,createId:()=>{throw Error('Capability hint cannot allocate an object');},clipboard:undefined,background:undefined});
  if(prepared.status==='ready'&&prepared.changed){examples.push(example);if(examples.length===6)break;}
 }
 if(!examples.length)return unavailable('Для выбранного объекта не нашёл безопасного примера прямого изменения в текущем состоянии. Можно отдельно запросить геометрию или воспользоваться обычным редактором.');
 return {examples,message:`Для выбранного ${labels[item.kind]??'объекта'} сейчас подходят примеры:\n${examples.map(s=>`• ${s}`).join('\n')}\nЭто не полный список редактора. Команды ещё не выполнялись; перед действием повторно проверю права и состояние. Для подготовленного плана требуется отдельное подтверждение.`};
}
export type BoardHelpContext={isStudent:boolean;isGuest:boolean;teacherActual:boolean;canUseTeacherTools:boolean;canManageBoard:boolean;backgroundShared:boolean};
export type BoardHelpSection={title:string;examples:string[];note?:string};
export function boardHelpSections(c:BoardHelpContext):BoardHelpSection[]{
 const sections:BoardHelpSection[]=[
  {title:'Выбор и обзор',examples:['Выдели все видимые текстовые объекты','Выдели объекты с центрами в прямоугольнике (10; 20)–(300; 400)','Опиши геометрию выделенного','Что можно сделать с выделенным объектом?'],note:'Сначала покажите нужный объект/область на холсте.'},
  {title:'Основные действия',examples:['Создай текст: «Пример»','Выбери инструмент карандаш','Перемести выделенное в точку (120; 80)','Установи масштаб доски 150%'],note:'Координаты/размеры в единицах доски; доступны только инструменты и объекты текущей роли.'},
  {title:'Точные команды',examples:['Сотри ластиком от (100; 100) до (200; 100) радиусом 10','Открой страницу 3 выделенного PDF','Добавь следующую страницу выделенного PDF рядом'],note:'Ластик требует видимой точной траектории; PDF — выбранный доступный документ с известным числом страниц.'},
  {title:'Буфер доски',examples:['Скопируй выделенное в буфер доски','Вставь из буфера доски','Очисти буфер доски'],note:'Только поддерживаемые объекты этой доски, не системный буфер; вставка с подтверждением.'},
  {title:'Оформление и контекст',examples:['Подчеркни выделенный текст','Установи межстрочный интервал выделенного текста 1,75','Сделай его красным','Выполни по шагам: Подчеркни выделенный текст; затем Сделай выделенный текст жирным'],note:'Контекст — только после проверенного одиночного точного выделения; после обычного создания сначала выделите объект точной командой. С подтверждением. Составное нативное оформление — 2–5 шагов одного текста.'},
 ];
 if(c.canUseTeacherTools&&!c.isStudent&&!c.isGuest){
  sections.push({title:'Учительские инструменты',examples:['Соедини объект «A» (справа) с объектом «B» (слева) стрелкой','Подгони выделенный фрейм по содержимому','Открой предметный инструмент Координатная плоскость'],note:'Точный видимый набор, текущий предмет и права; открытие редактора не означает его сохранение. Скрытие/блокировка требуют явной цели и учительской роли.'});
  if(c.teacherActual)sections.push({title:'Макет и вложения',examples:['Масштабируй выделенную группу до 150% от текущего','Сбрось поворот элементов выделенной группы','Создай фрейм вокруг выделенного: «Название»','Разложи 3 страницы выделенного PDF','Обрежь выделенное изображение по исходному прямоугольнику (0,25; 0,2; 0,5; 0,6)','Восстанови полное выделенное изображение'],note:'Только точные поддерживаемые видимые объекты; PDF включает текущую страницу, обрезка — доли оригинала и без изменения файла. Отдельное подтверждение.'});
 }
 if(!c.backgroundShared)sections.push({title:'Личный фон',examples:['Установи личный фон доски в клетку'],note:'Только личный режим, не общий документ.'});
 else if(c.canManageBoard&&c.teacherActual)sections.push({title:'Общий фон',examples:['Установи общий фон доски в точки'],note:'Только текущий общий режим, владелец, подтверждение; переключение режима вручную.'});
 if(c.teacherActual)sections.push({title:'Показ фреймов',examples:['Следующий слайд','Покажи слайд 3'],note:'Начните штатный показ вручную, откройте «Помощник показа»: следующий/предыдущий слайд, точный номер или название. В режиме показа обычные команды редактирования недоступны; завершение вручную.'});
 sections.push({title:'Файлы и задачи',examples:['Выбери инструмент Фото/PDF','Реши выделенное'],note:'Файл выбираете сами: автоматической загрузки нет. Решаю поддерживаемые виды учебных задач локально; фото только через отдельную ручную сверку, точность формул/рукописи не обещаю.'});
 return sections;
}
export function buildBoardHelp(context:BoardHelpContext):string{
 return 'Поддерживаемые примеры (локальная работа с доской, не универсальный ИИ):\n'+boardHelpSections(context).map(section=>`${section.title}: ${section.examples.map(s=>`«${s}»`).join('; ')}.${section.note?' '+section.note:''}`).join('\n\n')+'\n\nПрава и состояние проверяются для каждой команды. Подготовленный план выполняется только по «Выполни план»; «Отмени план» отменяет его. Локальная проверка не равна серверному сохранению.';
}
