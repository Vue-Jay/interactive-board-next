import {parseDocument,type Item} from './boardModel';
import {syncBoundConnectors} from './boardConnectorProjection';
export type ClipboardRequest='copy'|'paste'|'clear'|'clarify'|null;
export function parseBoardClipboardRequest(raw:string):ClipboardRequest{
 const s=raw.trim().replace(/[.!]$/u,'').trim();
 if(/^скопируй выделенное в буфер доски$/iu.test(s))return 'copy';
 if(/^вставь из буфера доски$/iu.test(s))return 'paste';
 if(/^очисти буфер доски$/iu.test(s))return 'clear';
 return /^(?:скопируй|вставь|очисти|выполни по шагам|сделай по шагам)/iu.test(s)&&/буфер[а-яё]* доски/iu.test(s)?'clarify':null;
}
export type ClipboardSlot=Readonly<{token:string;count:number}>;
export type ClipboardContext={scope:string;items:Item[];selectedIds:string[];visibleIds:ReadonlySet<string>;canEdit:boolean;isStudent:boolean;actorId:string;canCreateKind:(kind:Item['kind'])=>boolean;viewport:{left:number;top:number;right:number;bottom:number};createId:()=>string};
export type ClipboardPaste={next:Item[];selectedIds:string[];affected:Set<string>;receipt:string;token:string;ordinal:number};
type PrivateSlot={scope:string;ids:string[];snapshot:string;source:Item[];ordinal:number};
const slots=new WeakMap<ClipboardSlot,PrivateSlot>();
const supported=new Set<Item['kind']>(['text','sticky','shape','frame','connector','pen','marker','formula','table','checklist']);
const general=new Set(['id','createdBy','kind','x','y','width','height','text','rotation','groupId','locked','hidden']);
const fields:Partial<Record<Item['kind'],string[]>>={text:['color','fontSize','textAlign','fontWeight','fontStyle','textDecoration','textList','lineHeight'],sticky:['color','fontSize','textAlign','fontWeight','fontStyle','textDecoration','textList','lineHeight'],shape:['shapeType','color'],frame:['color','presentationOrder'],connector:['connectorStart','connectorEnd','connectorStartBinding','connectorEndBinding','connectorStyle','connectorRouting','arrowHeadStyle','arrowHeadSize','color','weight'],pen:['points','color','weight'],marker:['points','color','weight'],formula:['color','fontSize'],table:['tableRows','tableCols','tableCells','tableRowIds','tableColIds','tableHeader','tableAlign','tableStripe','tableCompact','fontSize'],checklist:['checklistItems','checklistEntryIds','checklistDone','fontSize','color']};
const idValid=(id:string)=>typeof id==='string'&&id.length>0&&id.length<=128;
const unique=(ids:string[])=>ids.length===new Set(ids).size&&ids.every(idValid);
const finite=(i:Item)=>[i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)&&i.width>0&&i.height>0&&[i.x,i.y,i.x+i.width,i.y+i.height].every(n=>Math.abs(n)<=100000);
const frameOverlap=(a:Item,b:Item)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
const centerInside=(f:Item,i:Item)=>i.id!==f.id&&i.x+i.width/2>=f.x&&i.x+i.width/2<=f.x+f.width&&i.y+i.height/2>=f.y&&i.y+i.height/2<=f.y+f.height;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function canonical(item:Item):Item|null{try{return parseDocument(JSON.stringify({version:1,title:'clipboard',view:{x:0,y:0,zoom:1},items:[item]})).items[0]??null;}catch{return null;}}
function visible(item:Item,c:ClipboardContext){const a=(item.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(a))*item.width+Math.abs(Math.sin(a))*item.height,h=Math.abs(Math.sin(a))*item.width+Math.abs(Math.cos(a))*item.height,x=item.x+(item.width-w)/2,y=item.y+(item.height-h)/2;return c.visibleIds.has(item.id)&&x+w>c.viewport.left&&x<c.viewport.right&&y+h>c.viewport.top&&y<c.viewport.bottom;}
function sourceFor(ids:string[],c:ClipboardContext):Item[]|string{
 if(!c.canEdit||!c.scope||!c.actorId||!ids.length||ids.length>250||!unique(ids)||c.items.length>10000||!unique(c.items.map(i=>i.id)))return 'Выберите однозначный доступный набор объектов.';
 const wanted=new Set(ids),source=c.items.filter(i=>wanted.has(i.id));if(source.length!==ids.length)return 'Выделенный набор изменился.';
 for(const i of source){
  if(!supported.has(i.kind)||!c.canCreateKind(i.kind)||!visible(i,c)||i.hidden||i.locked||!finite(i)||c.isStudent&&i.createdBy!==c.actorId)return 'В выделении есть недоступный или неподдерживаемый объект.';
  if(Object.keys(i).some(k=>i[k as keyof Item]!==undefined&&!general.has(k)&&!fields[i.kind]?.includes(k)))return 'В выделении есть неподдерживаемые данные; копирование отменено.';
  // Refuse private/unmodeled fields even if a malformed record labels itself as a common object. Check source is losslessly canonical (except false optional flags/defaults).
  const parsed=canonical(i);if(!parsed||Object.keys(i).some(k=>i[k as keyof Item]!==undefined&&!(['hidden','locked'].includes(k)&&i[k as keyof Item]===false)&&!same(i[k as keyof Item],parsed[k as keyof Item])))return 'Объект не прошёл точную проверку формата.';
  if(i.groupId&&c.items.some(other=>other.groupId===i.groupId&&!wanted.has(other.id)))return 'Выберите полный разрешённый набор группы.';
  if(i.kind==='connector')for(const binding of [i.connectorStartBinding,i.connectorEndBinding])if(binding&&(Object.keys(binding).some(k=>!['itemId','nx','ny'].includes(k))||!wanted.has(binding.itemId)||binding.itemId===i.id||!source.some(target=>target.id===binding.itemId&&target.kind!=='connector')))return 'Соединитель с внешней или неоднозначной привязкой не копируется.';
  if(i.kind==='frame'){
   if(i.rotation||c.items.some(other=>other.kind==='frame'&&other.id!==i.id&&(frameOverlap(i,other)||centerInside(i,other)||centerInside(other,i))))return 'Вложенный или неоднозначный фрейм не копируется.';
   if(c.items.some(other=>other.kind!=='frame'&&centerInside(i,other)&&!wanted.has(other.id)))return 'Выделите фрейм и все его доступные объекты.';
  }
 }
 // An external frame containing part of the selected set is also an implicit dependency.
 if(c.items.some(f=>f.kind==='frame'&&!wanted.has(f.id)&&source.some(i=>centerInside(f,i))))return 'Выделение должно включать полный доступный фрейм.';
 try{if(JSON.stringify(source).length>1_000_000)return 'Слишком большой набор для приватного буфера.';}catch{return 'Не удалось прочитать выбранный набор.';}
 return source;
}
export function copyBoardClipboard(c:ClipboardContext):ClipboardSlot|string{
 const source=sourceFor(c.selectedIds,c);if(typeof source==='string')return source;
 const token=crypto.randomUUID(),slot=Object.freeze({token,count:source.length});const snapshot=JSON.stringify(source);slots.set(slot,{scope:c.scope,ids:source.map(i=>i.id),snapshot,source:JSON.parse(snapshot),ordinal:1});return slot;
}
/** Once source bytes/visibility changed, restoration of identical bytes cannot revive the slot. */
export function clipboardSourceStillCurrent(slot:ClipboardSlot|null,items:readonly Item[],visibleIds?:ReadonlySet<string>,liveTouched:ReadonlySet<string>=new Set()):boolean{
 if(!slot)return false;const record=slots.get(slot);if(!record)return false;const wanted=new Set(record.ids),current=items.filter(i=>wanted.has(i.id));
 if(JSON.stringify(current)!==record.snapshot||record.ids.some(id=>liveTouched.has(id)||visibleIds&&!visibleIds.has(id))){slots.delete(slot);return false;}return true;
}
export function validateBoardClipboardSlot(slot:ClipboardSlot|null,c:ClipboardContext,ordinal?:number):boolean{
 if(!slot)return false;const record=slots.get(slot);if(!record||ordinal!==undefined&&record.ordinal!==ordinal)return false;if(record.scope!==c.scope){slots.delete(slot);return false;}const current=sourceFor(record.ids,c);if(typeof current==='string'||JSON.stringify(current)!==record.snapshot){slots.delete(slot);return false;}return true;
}
export function prepareBoardClipboardPaste(slot:ClipboardSlot|null,c:ClipboardContext):ClipboardPaste|string{
 if(!slot||!validateBoardClipboardSlot(slot,c))return 'Буфер пуст или исходные объекты, права либо видимость изменились. Скопируйте заново.';
 const src=slots.get(slot)!;if(src.ordinal>100)return 'Лимит вставок: скопируйте заново.';const source=src.source,frames=source.filter(i=>i.kind==='frame');
 const span=frames.length?Math.max(Math.max(...source.map(i=>i.x+i.width))-Math.min(...source.map(i=>i.x)),Math.max(...source.map(i=>i.y+i.height))-Math.min(...source.map(i=>i.y))):0;
 const offset=(frames.length?Math.max(24,span+24):24)*src.ordinal;
 const reserved=new Set(c.items.flatMap(i=>[i.id,...(i.groupId?[i.groupId]:[])]));const fresh=()=>{const id=c.createId();if(!idValid(id)||reserved.has(id))throw Error();reserved.add(id);return id;};
 try{
 const ids=new Map(source.map(i=>[i.id,fresh()])),groups=new Map<string,string>();let order=Math.max(0,...c.items.filter(i=>i.kind==='frame').map(i=>i.presentationOrder??0));
 let copies:Item[]=source.map(i=>{const copy:Item={...structuredClone(i),id:ids.get(i.id)!,createdBy:c.actorId,x:i.x+offset,y:i.y+offset,locked:false,hidden:undefined};if(i.groupId){if(!groups.has(i.groupId))groups.set(i.groupId,fresh());copy.groupId=groups.get(i.groupId);}if(i.kind==='frame')copy.presentationOrder=++order;
  for(const key of ['connectorStartBinding','connectorEndBinding'] as const){const b=i[key];if(b)copy[key]={...b,itemId:ids.get(b.itemId)!};}
  if(!finite(copy))throw Error();const parsed=canonical(copy);if(!parsed||Object.keys(copy).some(k=>copy[k as keyof Item]!==undefined&&!(k==='locked'&&copy.locked===false)&&!same(copy[k as keyof Item],parsed[k as keyof Item])))throw Error();return parsed;});
 const all=[...c.items,...copies],projected=syncBoundConnectors(all);if(projected.slice(0,c.items.length).some((i,index)=>!same(i,c.items[index])))return 'Вставка затронула бы исходные или чужие объекты.';
 const resulting=projected.slice(c.items.length);if(resulting.some((i,index)=>!finite(i)||!canonical(i)||!same(i,copies[index])))return 'Не удалось сохранить точную геометрию привязок.';copies=resulting;
 const newIds=new Set(copies.map(i=>i.id));
 // The native frame association is based on centre. Do not accidentally
 // include originals/peer objects in a pasted frame or insert into an old one.
 if(c.items.some(f=>f.kind==='frame'&&copies.some(i=>centerInside(f,i)||i.kind==='frame'&&frameOverlap(f,i)))||copies.some(f=>f.kind==='frame'&&c.items.some(i=>centerInside(f,i))))return 'Вставка нарушила бы границы существующего фрейма.';
 for(const f of frames){const target=copies.find(i=>i.id===ids.get(f.id))!;const before=source.filter(i=>i.kind!=='frame'&&centerInside(f,i)).map(i=>ids.get(i.id));const after=copies.filter(i=>i.kind!=='frame'&&centerInside(target,i)).map(i=>i.id);if(!same(before,after))return 'Не удалось сохранить состав фрейма.';}
 const kinds=[...new Set(source.map(i=>i.kind))];return {next:projected,selectedIds:[...newIds],affected:newIds,receipt:`Вставка ${copies.length} объектов (${kinds.join(', ')}), общее смещение (${offset}; ${offset}) ед. доски. Исходники не изменятся.`,token:slot.token,ordinal:src.ordinal};
 }catch{return 'Не удалось создать точные копии или уникальные идентификаторы.';}
}
export function advanceBoardClipboard(slot:ClipboardSlot|null,token:string,ordinal:number):boolean{if(!slot||slot.token!==token)return false;const data=slots.get(slot);if(!data||data.ordinal!==ordinal)return false;data.ordinal++;return true;}
