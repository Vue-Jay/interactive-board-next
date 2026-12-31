import type {Item} from './boardModel';
import type {ObjectResponseIntent} from './aiBoardObjectResponse';
import {checklistAddresses} from './lektrusLiveEditorMerge';

export type ObjectResponseRequest=ObjectResponseIntent
 | {kind:'checklist-number';position:number;done:boolean}
 | {kind:'point-reference';point:string|number;x:number;y:number}
 | {kind:'clarify';message:string};
const clarification={kind:'clarify',message:'Укажите одну точную команду для одного выделенного учебного объекта. Эти действия выполняются отдельно, а не внутри составного плана.'} as const;
const scalar='[+−-]?\\d{1,7}(?:[.,]\\d{1,4})?';
const coordinate='\\(\\s*('+scalar+')\\s*;\\s*('+scalar+')\\s*\\)';
const scalarDot='[+−-]?\\d{1,7}(?:\\.\\d{1,4})?';
// A comma pair is accepted only with separating whitespace; a decimal comma
// belongs in the explicit semicolon-separated form.
const commaCoordinate='\\(\\s*('+scalarDot+')\\s*,\\s+('+scalarDot+')\\s*\\)';
const ordinals=['первый','второй','третий','четвертый','пятый','шестой','седьмой','восьмой','девятый','десятый'];
const normalizeOrdinal=(word:string)=>ordinals.indexOf(word.toLocaleLowerCase('ru-RU').replace(/ё/g,'е'))+1;
const coordNumber=(v:string)=>Number(v.replace('−','-').replace(',','.'));
const coordinates=(x:string,y:string)=>({x:coordNumber(x),y:coordNumber(y)});
const normalize=(raw:string)=>raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
const startsResponse=/^(?:(?:отметь|сними отметку(?: с)?|убери отметку(?: с)?|сними галочку(?: с)?)\s+пункт|отметь\s+(?:первый|второй|третий|четв[её]ртый|пятый|шестой|седьмой|восьмой|девятый|десятый)\s+пункт|выбери\s+(?:вариант|ответ)\s+|выбери\s+(?:первый|второй|третий|четв[её]ртый|пятый|шестой|седьмой|восьмой)\s+вариант|(?:покажи|скрой|сбрось)\s+ответ\s+(?:(?:выделенн|выбранн)[а-яё]*\s+)?(?:мини-теста|теста|викторины)|(?:покажи|переверни)\s+(?:обратную|лицевую|переднюю)\s+сторону\s+(?:(?:выделенн|выбранн)[а-яё]*\s+)?карточки|покажи\s+оборот\s+(?:(?:выделенн|выбранн)[а-яё]*\s+)?карточки|отметь\s+(?:(?:выделенн|выбранн)[а-яё]*\s+)?карточку|(?:открой|закрой)\s+(?:(?:выделенн|выбранн)[а-яё]*\s+)?шторку|установи\s+непрозрачность\s+(?:(?:выделенн|выбранн)[а-яё]*\s+)?шторки|добавь\s+точку\s*\(|перемести\s+точку\s+)/iu;
export function parseObjectResponseRequest(raw:string):ObjectResponseRequest|null{
 const s=normalize(raw);
 if(!startsResponse.test(s))return null;
 if(s.length>300||/(?:\s|^)(?:затем|потом|если|кроме|и удали|и создай|и измени)(?=$|\s)|[\n\r]/iu.test(s))return clarification;
 let m=s.match(/^(отметь|сними отметку(?: с)?|убери отметку(?: с)?|сними галочку(?: с)?)\s+пункт(?:а)?\s+№?\s*(\d{1,2})(?:\s+выделенного чек-листа)?$/iu);
 if(m){const position=Number(m[2]);return position>=1&&position<=40?{kind:'checklist-number',position,done:m[1].toLowerCase()==='отметь'}:clarification;}
 m=s.match(/^отметь\s+(первый|второй|третий|четв[её]ртый|пятый|шестой|седьмой|восьмой|девятый|десятый)\s+пункт(?:\s+(?:выделенного|выбранного)?\s*чек-листа)?$/iu);
 if(m)return {kind:'checklist-number',position:normalizeOrdinal(m[1]),done:true};
 m=s.match(/^выбери\s+(?:вариант|ответ)\s+([1-8A-HАаБб])(?:\s+(?:(?:выделенного|выбранного) )?(?:мини-теста|теста|викторины)|\s+в\s+(?:выделенном|выбранном)\s+(?:мини-тесте|тесте|викторине))?$/iu);
 if(m){const v=m[1].toUpperCase(),option=/^[1-8]$/.test(v)?Number(v)-1:v==='А'?0:v==='Б'?1:v.charCodeAt(0)-65;return option>=0&&option<8?{kind:'quiz-select',option}:clarification;}
 m=s.match(/^выбери\s+(первый|второй|третий|четв[её]ртый|пятый|шестой|седьмой|восьмой)\s+вариант(?:\s+в\s+(?:выделенном|выбранном)\s+(?:мини-тесте|тесте|викторине))?$/iu);
 if(m)return {kind:'quiz-select',option:normalizeOrdinal(m[1])-1};
 m=s.match(/^(покажи|скрой|сбрось)\s+ответ\s+(?:(?:выделенного|выбранного)\s+)?(?:мини-теста|теста|викторины)$/iu);
 if(m)return m[1].toLowerCase()==='сбрось'?{kind:'quiz-reset'}:{kind:'quiz-reveal',revealed:m[1].toLowerCase()==='покажи'};
 m=s.match(/^покажи\s+(обратную|лицевую|переднюю)\s+сторону\s+(?:(?:выделенной|выбранной)\s+)?карточки$/iu);
 if(m)return {kind:'flashcard-face',face:m[1].toLowerCase()==='обратную'?'back':'front'};
 if(/^покажи\s+оборот\s+(?:(?:выделенной|выбранной)\s+)?карточки$/iu.test(s))return {kind:'flashcard-face',face:'back'};
 m=s.match(/^отметь\s+(?:(?:выделенную|выбранную)\s+)?карточку\s+(?:как\s+)?(изученную|знаю|на повторение|повторить)$/iu);
 if(m)return {kind:'flashcard-mastery',mastery:/изученную|знаю/iu.test(m[1])?'known':'again'};
 m=s.match(/^(открой|закрой)\s+(?:(?:выделенную|выбранную)\s+)?шторку$/iu);
 if(m)return {kind:'cover-open',open:m[1].toLowerCase()==='открой'};
 m=s.match(/^установи\s+непрозрачность\s+(?:(?:выделенной|выбранной)\s+)?шторки\s+(?:до\s+)?(\d{1,3})\s*%$/iu);
 if(m){const percent=Number(m[1]);return percent<=100?{kind:'cover-opacity',percent}:clarification;}
 m=s.match(new RegExp('^добавь\\s+точку\\s*'+coordinate+'\\s+на\\s+(?:выделенной\\s+)?координатной плоскости$','iu'))??s.match(new RegExp('^добавь\\s+точку\\s*'+commaCoordinate+'\\s+на\\s+(?:выделенной\\s+)?координатной плоскости$','iu'));
 if(m)return {kind:'coordinate-add',...coordinates(m[1],m[2])};
 m=s.match(new RegExp('^перемести\\s+точку\\s+(?:№\\s*(\\d{1,2})|([A-Za-zА-Яа-яЁё]))\\s+в\\s+(?:точку\\s+)?'+coordinate+'(?:\\s+на\\s+(?:выделенной\\s+)?координатной плоскости)?$','iu'));
 if(m)return {kind:'point-reference',point:m[1]?Number(m[1]):m[2],...coordinates(m[3],m[4])};
 return clarification;
}
/** Resolve only the provided explicit row/point reference against the actual
 * rendered selected object. Do not select by semantic text or inspect answers. */
export function resolveObjectResponseRequest(request:ObjectResponseRequest,rendered:Item|null|undefined):ObjectResponseIntent|null{
 if(request.kind==='clarify')return null;
 if(request.kind==='checklist-number'){
  if(rendered?.kind!=='checklist'||!rendered.checklistItems||request.position<1||request.position>rendered.checklistItems.length)return null;
  const ids=checklistAddresses(rendered.checklistItems,rendered.checklistEntryIds);
  return new Set(ids).size===ids.length?{kind:'checklist-mark',entryId:ids[request.position-1],done:request.done}:null;
 }
 if(request.kind==='point-reference'){
  if(rendered?.kind!=='graph'||!rendered.graphPoints)return null;
  if(typeof request.point==='number'&&(!Number.isInteger(request.point)||request.point<1||request.point>rendered.graphPoints.length))return null;
  const matches=typeof request.point==='number'?rendered.graphPoints.slice(request.point-1,request.point):rendered.graphPoints.filter(p=>p.label===request.point);
  const id=matches.length===1?matches[0].id:undefined;
  if(!id||rendered.graphPoints.filter(p=>p.id===id).length!==1)return null;
  return {kind:'coordinate-move',pointId:id,x:request.x,y:request.y};
 }
 return request;
}
