/** Local bounded authoring commands. Text after the first colon is literal,
 * never another instruction. No evaluation, network, or document mutation. */
export type NativeDraft =
 | {kind:"formula";text:string;fontSize:number;color:string}
 | {kind:"table";rows:number;cols:number;cells:string[];rowIds?:string[];colIds?:string[];header:boolean;fontSize:number;align:"left"|"center"|"right";stripe:boolean;compact:boolean}
 | {kind:"checklist";title:string;items:string[];done:boolean[];entryIds?:string[];fontSize:number;color:string}
 | {kind:"quiz";question:string;options:string[];correct:number;explanation:string;fontSize:number;color:string}
 | {kind:"flashcard";front:string;back:string;fontSize:number;color:string};

export const nativeDraftExamples:Record<NativeDraft["kind"],string> = {
 formula:"Замени формулу: x^2 + 2x + 1",
 table:"Заполни ячейку 2 3: Значение",
 checklist:"Замени пункт 1: Новое условие",
 quiz:"Замени вопрос: Сколько будет 2+2?",
 flashcard:"Замени лицевую сторону: Термин"
};
export const nativeDraftHelp:Record<NativeDraft["kind"],string> = {
 formula:"Замени формулу: текст",
 table:"Заполни ячейку 2 3: текст · Добавь строку · Добавь столбец",
 checklist:"Замени название: текст · Замени пункт 1: текст · Добавь пункт: текст",
 quiz:"Замени вопрос: текст · Замени вариант 2: текст · Добавь вариант: текст · Установи правильный вариант 2 · Замени объяснение: текст",
 flashcard:"Замени лицевую сторону: текст · Замени обратную сторону: текст"
};
type Result = {ok:true;draft:NativeDraft}|{ok:false;message:string};
export function applyNativeDraftCommand(d:NativeDraft,prompt:string,id:()=>string):Result {
 const fail=(message="Команда не поддерживается в этом редакторе. Укажите точное поле.")=>({ok:false as const,message});
 const ok=(draft:NativeDraft)=>({ok:true as const,draft});
 const validIds=(ids:string[]|undefined,length:number)=>!ids||(ids.length===length&&new Set(ids).size===length&&ids.every(x=>typeof x==="string"&&/^[a-zA-Z0-9:_-]{1,80}$/.test(x)));
 if(d.kind==="table"&&(!Number.isInteger(d.rows)||!Number.isInteger(d.cols)||d.rows<1||d.rows>20||d.cols<1||d.cols>12||d.cells.length!==d.rows*d.cols||!validIds(d.rowIds,d.rows)||!validIds(d.colIds,d.cols)))
   return fail("Таблица имеет несовместимую структуру. Откройте актуальный редактор.");
 if(d.kind==="checklist"&&(d.items.length<1||d.items.length>40||d.done.length!==d.items.length||!validIds(d.entryIds,d.items.length)))
   return fail("Чек-лист имеет несовместимую структуру. Откройте актуальный редактор.");
 if(d.kind==="quiz"&&(d.options.length<2||d.options.length>8||!Number.isInteger(d.correct)||d.correct<0||d.correct>=d.options.length))
   return fail("Мини-тест имеет несовместимую структуру. Откройте актуальный редактор.");
 const colon=prompt.indexOf(":");
 const command=(colon<0?prompt:prompt.slice(0,colon)).trim().toLowerCase().replace(/ё/g,"е");
 const value=colon<0?null:prompt.slice(colon+1).replace(/^ /,"");
 const valid=(max:number)=>value!==null&&value.length<=max&&value.trim().length>0;
 const newIdentity=(existing:string[])=>{const next=id();return typeof next==="string"&&/^[a-zA-Z0-9:_-]{1,80}$/.test(next)&&!existing.includes(next)?next:null;};
 const setAt=(xs:string[],i:number)=>xs.map((x,j)=>i===j?value!:x);
 if(d.kind==="formula"&&command==="замени формулу")return valid(10000)?ok({...d,text:value!}):fail("Формула должна содержать 1–10000 символов.");
 if(d.kind==="table"){
   const m=command.match(/^заполни ячейку (\d{1,2})[ ,]+(\d{1,2})$/);
   if(m){const r=Number(m[1])-1,c=Number(m[2])-1;return r>=0&&r<d.rows&&c>=0&&c<d.cols&&value!==null&&value.length<=2000?ok({...d,cells:setAt(d.cells,r*d.cols+c)}):fail("Ячейка вне таблицы или текст длиннее 2000 символов.");}
   if(value===null&&command==="добавь строку"){if(d.rows>=20)return fail("Максимум 20 строк.");const next=d.rowIds?newIdentity(d.rowIds):null;if(d.rowIds&&!next)return fail("Не удалось выделить новый адрес строки.");return ok({...d,rows:d.rows+1,cells:[...d.cells,...Array(d.cols).fill("")],rowIds:d.rowIds?[...d.rowIds,next!]:undefined});}
   if(value===null&&command==="добавь столбец"){if(d.cols>=12)return fail("Максимум 12 столбцов.");const next=d.colIds?newIdentity(d.colIds):null;if(d.colIds&&!next)return fail("Не удалось выделить новый адрес столбца.");return ok({...d,cols:d.cols+1,cells:Array.from({length:d.rows},(_,r)=>[...d.cells.slice(r*d.cols,(r+1)*d.cols),""]).flat(),colIds:d.colIds?[...d.colIds,next!]:undefined});}
 }
 if(d.kind==="checklist"){
   if(command==="замени название")return valid(200)?ok({...d,title:value!}):fail("Название: 1–200 символов.");
   if(command==="добавь пункт"){if(!valid(2000)||d.items.length>=40)return fail("Максимум 40 непустых пунктов по 2000 символов.");const next=d.entryIds?newIdentity(d.entryIds):null;if(d.entryIds&&!next)return fail("Не удалось выделить новый адрес пункта.");return ok({...d,items:[...d.items,value!],done:[...d.done,false],entryIds:d.entryIds?[...d.entryIds,next!]:undefined});}
   const m=command.match(/^замени пункт (\d{1,2})$/);
   if(m){const i=Number(m[1])-1;if(i<0||i>=d.items.length||!valid(2000))return fail("Пункт недоступен или текст слишком длинный.");if(d.items[i]===value)return ok(d);const next=d.entryIds?newIdentity(d.entryIds):null;if(d.entryIds&&!next)return fail("Не удалось выделить новый адрес пункта.");return ok({...d,items:setAt(d.items,i),done:d.done.map((x,j)=>i===j?false:x),entryIds:d.entryIds?.map((x,j)=>i===j?next!:x)});}
 }
 if(d.kind==="quiz"){
   if(command==="замени вопрос")return valid(2000)?ok({...d,question:value!}):fail("Вопрос: 1–2000 символов.");
   if(command==="замени объяснение")return value!==null&&value.length<=5000?ok({...d,explanation:value}):fail("Объяснение: до 5000 символов.");
   if(command==="добавь вариант")return valid(2000)&&d.options.length<8?ok({...d,options:[...d.options,value!]}):fail("Максимум 8 непустых вариантов.");
   const m=command.match(/^замени вариант (\d)$/);
   if(m){const i=Number(m[1])-1;return i>=0&&i<d.options.length&&valid(2000)?ok({...d,options:setAt(d.options,i)}):fail("Вариант недоступен или текст слишком длинный.");}
   const correct=command.match(/^установи правильный вариант (\d)$/);
   if(correct&&value===null){const i=Number(correct[1])-1;return i>=0&&i<d.options.length?ok({...d,correct:i}):fail("Укажите номер существующего варианта.");}
 }
 if(d.kind==="flashcard"){
   if(command==="замени лицевую сторону")return valid(5000)?ok({...d,front:value!}):fail("Лицевая сторона: 1–5000 символов.");
   if(command==="замени обратную сторону")return valid(5000)?ok({...d,back:value!}):fail("Обратная сторона: 1–5000 символов.");
 }
 return fail();
}
