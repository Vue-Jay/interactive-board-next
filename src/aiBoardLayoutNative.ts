import {cachedStickerVisualBounds} from './stickerInk';
import {inkRasterBounds} from './inkSpatialIndex';
import {parseDocument,expandDocumentInk,type Item} from './boardModel';
import {resolvePdfAction} from './boardPdfActions';
import {syncBoundConnectors} from './boardConnectorProjection';
import type {NativeCoreContext,NativeCoreStage} from './aiBoardNativeCore';
export type LayoutNativeAction={kind:'frame-around';title:string}|{kind:'pdf-spread';count:3|5};
export type LayoutNativeRequest={kind:'action';action:LayoutNativeAction}|{kind:'clarify';message:string}|null;
const titleOk=(s:unknown):s is string=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=120&&!/[\x00-\x1f\x7f«»]/u.test(s);
export function parseBoardLayoutNativeRequest(raw:string):LayoutNativeRequest{
 const s=raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 const frame=s.match(/^создай фрейм вокруг выделенного:\s*«([^«»]+)»$/iu);if(frame&&titleOk(frame[1]))return {kind:'action',action:{kind:'frame-around',title:frame[1]}};
 const pdf=s.match(/^разложи\s+(3|5)\s+страниц(?:ы)?\s+выделенного\s+pdf$/iu);if(pdf)return {kind:'action',action:{kind:'pdf-spread',count:Number(pdf[1]) as 3|5}};
 if(/^(?:создай фрейм вокруг|разложи(?:\s+[\s\S]*)?\s+pdf)/iu.test(s))return {kind:'clarify',message:'Отдельная команда: «Создай фрейм вокруг выделенного: «Название»» или «Разложи 3 страницы выделенного PDF» (или 5, включая текущую). Ничего не изменено.'};return null;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const idOk=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9:_-]{1,80}$/.test(id);
const finite=(i:Item)=>[i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)&&i.width>0&&i.height>0&&[i.x,i.y,i.x+i.width,i.y+i.height].every(v=>Math.abs(v)<=100000);
const vis=(i:Item,ctx:NativeCoreContext,full=true)=>ctx.visibleIds.has(i.id)&&ctx.selectedRenderedIds?.has(i.id)&&!i.hidden&&!i.locked&&ctx.canTransform(i)&&finite(i)&&!i.rotation&&(full?i.x>=ctx.viewport.left&&i.y>=ctx.viewport.top&&i.x+i.width<=ctx.viewport.right&&i.y+i.height<=ctx.viewport.bottom:i.x+i.width>ctx.viewport.left&&i.y+i.height>ctx.viewport.top&&i.x<ctx.viewport.right&&i.y<ctx.viewport.bottom);
const centerInside=(f:Item,i:Item)=>i.id!==f.id&&i.x+i.width/2>=f.x&&i.x+i.width/2<=f.x+f.width&&i.y+i.height/2>=f.y&&i.y+i.height/2<=f.y+f.height;
export const layoutVisualBounds=(i:Item)=>{
 if(i.kind==='sticky'&&i.stickerInk?.length)return cachedStickerVisualBounds(i);
 if(i.kind==='pen'||i.kind==='marker'){const b=inkRasterBounds(i);return {x:b.left,y:b.top,width:b.right-b.left,height:b.bottom-b.top};}
 // Same world-space center anchors and native SVG dimensions as the existing
 // measuring-tool overlay; not the ordinary top-left placeholder rectangle.
 const size=i.kind==='instrument'?({ruler:[410,88],triangle:[340,260],protractor:[360,205]} as const)[i.instrumentType??'ruler']:null;
 const w=size?size[0]*(i.instrumentScale??1):i.width,h=size?size[1]*(i.instrumentScale??1):i.height,a=(i.rotation??0)*Math.PI/180,width=Math.abs(Math.cos(a))*w+Math.abs(Math.sin(a))*h,height=Math.abs(Math.cos(a))*h+Math.abs(Math.sin(a))*w,pad=i.kind==='connector'?(i.weight??3)/2+(i.arrowHeadSize??8):0;
 return {x:i.x+(size?-width/2:(w-width)/2)-pad,y:i.y+(size?-height/2:(h-height)/2)-pad,width:width+2*pad,height:height+2*pad};
};
const overlap=(a:Item,b:Item)=>{const x=layoutVisualBounds(a),y=layoutVisualBounds(b);return x.x<y.x+y.width&&x.x+x.width>y.x&&x.y<y.y+y.height&&x.y+x.height>y.y;};
function canonical(i:Item):Item|undefined{try{const p=expandDocumentInk(parseDocument(JSON.stringify({version:1,title:'synthetic',view:{x:0,y:0,zoom:1},items:[i]})))[0];return p&&Object.keys(i).every(k=>i[k as keyof Item]===undefined||(['locked','hidden'].includes(k)&&i[k as keyof Item]===false)||same(i[k as keyof Item],p[k as keyof Item]))?p:undefined;}catch{return undefined;}}
const eligibleKinds=new Set<Item['kind']>(['text','sticky','shape','pen','marker','connector']);
const deck=(items:Item[])=>items.flatMap((f,index)=>f.kind==='frame'&&!f.hidden?[{id:f.id,key:f.presentationOrder??index}]:[]).sort((a,b)=>a.key-b.key);
const pdfFields=new Set(['id','kind','x','y','width','height','text','assetId','name','mime','pdfPage','createdBy','rotation','locked','hidden','groupId']);
export function stageBoardLayoutNative(action:LayoutNativeAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,actorId:string,isStudent:boolean,canCreateKind:(kind:Item['kind'])=>boolean,freshId:()=>string):NativeCoreStage|string{
 if(isStudent||!actorId||actorId.length>128||!ctx.stamp||!ctx.selectedRenderedIds||!Object.values(ctx.viewport).every(Number.isFinite)||ctx.viewport.left>=ctx.viewport.right||ctx.viewport.top>=ctx.viewport.bottom||items.length>2000||items.some(i=>![i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)||i.width<=0||i.height<=0)||new Set(items.map(i=>i.id)).size!==items.length||!selectedIds.length||selectedIds.length>249||new Set(selectedIds).size!==selectedIds.length||selectedIds.some(id=>!idOk(id)))return 'Требуется доступное преподавателю точное выделение.';
 const wanted=new Set(selectedIds),chosen=items.filter(i=>wanted.has(i.id));if(chosen.length!==wanted.size)return 'Выделение изменилось.';
 const reserved=new Set(items.map(i=>i.id)),allocate=()=>{try{const id=freshId();if(!idOk(id)||reserved.has(id))return;reserved.add(id);return id;}catch{return;}};
 if(action.kind==='frame-around'){
  if(!canCreateKind('frame')||!titleOk(action.title)||chosen.some(i=>!vis(i,ctx)||!eligibleKinds.has(i.kind)||i.stickerInk?.length||i.inkMasks?.length||i.inkRoot||i.inkTrace||!canonical(i)))return 'Выберите полностью видимые обычные объекты (текст, заметки без штрихов, фигуры, обычные штрихи или соединители).';
  for(const i of chosen)if(i.groupId&&items.some(other=>other.groupId===i.groupId&&!wanted.has(other.id)))return 'Выделите группу целиком; ничего не изменено.';
  for(const i of items)if(i.kind==='connector'){
   const bindings=[i.connectorStartBinding,i.connectorEndBinding].filter(Boolean);if(wanted.has(i.id)&&bindings.some(b=>!wanted.has(b!.itemId))||!wanted.has(i.id)&&bindings.some(b=>wanted.has(b!.itemId)))return 'Нельзя отделить связанный соединитель от его целей.';
  }
  if(!same(syncBoundConnectors(items),items))return 'Геометрия связанных объектов пока не подтверждена.';
  const x=Math.min(...chosen.map(i=>i.x)),y=Math.min(...chosen.map(i=>i.y)),right=Math.max(...chosen.map(i=>i.x+i.width)),bottom=Math.max(...chosen.map(i=>i.y+i.height));
  const existing=items.filter(i=>i.kind==='frame'),orderKeys=existing.map((i,k)=>i.presentationOrder??k);if(orderKeys.some(k=>!Number.isSafeInteger(k)||k<0))return 'Порядок фреймов неоднозначен.';
  const order=Math.max(-1,...orderKeys)+1;if(!Number.isSafeInteger(order))return 'Порядок фреймов недоступен.';
  const id=allocate();if(!id)return 'Не удалось получить уникальный ID фрейма.';
  const frame:Item={id,kind:'frame',x:x-52,y:y-76,width:right-x+104,height:bottom-y+128,text:action.title,color:'#8b8f9a',presentationOrder:order,createdBy:actorId};
  if(!finite(frame)||frame.width>100000||frame.height>100000||items.some(i=>i.kind==='frame'&&overlap(frame,i)||i.kind!=='frame'&&centerInside(frame,i)!==wanted.has(i.id)))return 'Фрейм захватит посторонний объект, пересечёт другой фрейм или выйдет за допустимые границы.';
  const parsed=canonical(frame);if(!parsed)return 'Фрейм не прошёл точную проверку формата.';const next=[parsed,...items],oldDeck=deck(items),newDeck=deck(next);
  if(new Set(oldDeck.map(x=>x.key)).size!==oldDeck.length||new Set(newDeck.map(x=>x.key)).size!==newDeck.length||!same(newDeck.map(v=>v.id),[...oldDeck.map(v=>v.id),frame.id]))return 'Нельзя добавить фрейм последним в показ без изменения прежнего порядка.';
  return {next,selectedIds:[frame.id],affected:new Set([frame.id]),receipt:`Будет создан фрейм «${action.title}» позади всех объектов: (${frame.x}; ${frame.y}), ${frame.width} × ${frame.height}, внутри ровно ${chosen.length}. Последний в порядке показа; редактор названия не открывается.`,confirm:true};
 }
 if(action.kind==='pdf-spread'){
  const meta=ctx.pdf,source=chosen.length===1?chosen[0]:undefined;if(!source||source.kind!=='pdf'||!meta||meta.id!==source.id||meta.assetId!==source.assetId||!source.assetId||source.assetId.length>200||typeof source.name!=='string'||source.name.length>1024||source.mime?.toLowerCase()!=='application/pdf'||!vis(source,ctx,false)||source.groupId||!canCreateKind('pdf')||Object.keys(source).some(k=>source[k as keyof Item]!==undefined&&!pdfFields.has(k))||!canonical(source)||!Number.isSafeInteger(meta.count)||meta.count<1||meta.count>10000||!resolvePdfAction(items,source,true,meta.count)||items.some(i=>i.kind==='connector'&&(i.connectorStartBinding?.itemId===source.id||i.connectorEndBinding?.itemId===source.id)))return 'Выберите один видимый разблокированный PDF с известным авторизованным файлом и числом страниц.';
  const first=source.pdfPage??1,count=action.count;if(!Number.isSafeInteger(first)||first<1||first>meta.count||![3,5].includes(count))return 'Недопустимый диапазон страниц PDF.';
  if(first+count-1>meta.count)return `Осталось ${meta.count-first+1} страниц с текущей; запрошенный полный набор не помещается. Ничего не добавлено.`;
  if(items.some(i=>{const b=layoutVisualBounds(i);return ![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0||i.kind==='instrument'&&(!['ruler','triangle','protractor'].includes(i.instrumentType??'')||!Number.isFinite(i.instrumentScale)||i.instrumentScale!<=0);} ))return 'Не удалось однозначно определить границы других объектов.';
  const copies:Item[]=[];
  for(let n=1;n<count;n++){
   const id=allocate();if(!id)return 'Не удалось получить уникальный ID страницы.';
   const copy:Item={...structuredClone(source),id,x:source.x+(n%3)*(source.width+28),y:source.y+Math.floor(n/3)*(source.height+28),pdfPage:first+n,createdBy:actorId,groupId:undefined,locked:false};
   if(!finite(copy)||items.some(i=>i.id!==source.id&&overlap(copy,i))||copies.some(i=>overlap(copy,i)))return 'Страницы пересекут другой объект или допустимые границы; набор не создан.';
   const parsed=canonical(copy);if(!parsed||parsed.assetId!==source.assetId||parsed.pdfPage!==first+n)return 'Страница не прошла точную проверку формата.';copies.push(parsed);
  }
  return {next:[...items,...copies],selectedIds:[source.id,...copies.map(i=>i.id)],affected:new Set(copies.map(i=>i.id)),receipt:`Будут разложены страницы PDF ${first}–${first+count-1} (${count}, включая текущую) в ${Math.min(3,count)} столбца с промежутком 28 ед. доски. Исходная страница и файл не изменяются; без загрузки новых файлов.`,confirm:true};
 }
 return 'Действие не поддерживается.';
}
