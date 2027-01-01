import type {Item,Point} from './boardModel';
import {eraseInkAlongPath,inkTouchesEraser} from './inkEraser';
import {eraseStickerInk,eraserSweepBounds} from './stickerInk';
import {canRemoveBoardItem} from './lektrusBoardObjectAuth';
import {resolvePdfAction} from './boardPdfActions';
export type NativeCoreAction={kind:'erase-path';mode:'partial'|'stroke';path:Point[];radius:number}|{kind:'pdf-page';mode:'exact'|'next'|'previous'|'duplicate-next';page?:number};
export type NativeCoreRequest={kind:'action';action:NativeCoreAction}|{kind:'clarify';message:string}|null;
const world=(n:number)=>Number.isFinite(n)&&Math.abs(n)<=100000&&Math.abs(n*100-Math.round(n*100))<1e-6;
const num='([+-]?\\d{1,6}(?:[.,]\\d{1,2})?)',pair=`\\(\\s*${num}\\s*;\\s*${num}\\s*\\)`,asNum=(s:string)=>Number(s.replace(',','.'));
export function parseBoardNativeCoreRequest(raw:string):NativeCoreRequest{
 const s=raw.trim().replace(/[.!]$/u,'').trim();
 const erase=s.match(new RegExp(`^сотри\\s+(целые штрихи\\s+)?ластиком\\s+(?:от\\s+${pair}\\s+до\\s+${pair}|в точке\\s+${pair})\\s+радиусом\\s+${num}(?:\\s+единиц доски)?$`,'iu'));
 if(erase){const path=erase[2]!==undefined?[{x:asNum(erase[2]),y:asNum(erase[3])},{x:asNum(erase[4]),y:asNum(erase[5])}]:[{x:asNum(erase[6]),y:asNum(erase[7])}],radius=asNum(erase[8]);if(path.every(p=>world(p.x)&&world(p.y))&&world(radius)&&radius>=.5&&radius<=100)return {kind:'action',action:{kind:'erase-path',mode:erase[1]?'stroke':'partial',path,radius}};}
 if(/^(?:сотри|стереть|стирай|пройдись|выполни по шагам|сделай по шагам)/iu.test(s)&&/ластик/iu.test(s))return {kind:'clarify',message:'Укажите точную видимую траекторию в координатах доски: «Сотри ластиком от (100; 100) до (200; 100) радиусом 10» (радиус 0,5–100). Ничего не изменено.'};
 const exact=s.match(/^открой страницу\s+(\d{1,6})\s+выделенного\s+pdf$/iu);if(exact)return {kind:'action',action:{kind:'pdf-page',mode:'exact',page:Number(exact[1])}};
 if(/^следующая страница выделенного pdf$/iu.test(s))return {kind:'action',action:{kind:'pdf-page',mode:'next'}};
 if(/^предыдущая страница выделенного pdf$/iu.test(s))return {kind:'action',action:{kind:'pdf-page',mode:'previous'}};
 if(/^добавь следующую страницу выделенного pdf рядом$/iu.test(s))return {kind:'action',action:{kind:'pdf-page',mode:'duplicate-next'}};
 if(/pdf/iu.test(s)&&/страниц/iu.test(s)&&/^(?:открой|покажи|добавь|переключ|листай|следующ|предыдущ|перейди|выполни по шагам|сделай по шагам)/iu.test(s))return {kind:'clarify',message:'Выделите один PDF и укажите точную страницу, следующую/предыдущую страницу или «Добавь следующую страницу выделенного PDF рядом». Ничего не изменено.'};
 return null;
}
export type NativeCoreContext={stamp:string;visibleIds:ReadonlySet<string>;canTransform:(item:Item)=>boolean;pdf?:{id:string;assetId:string;count:number};textTarget?:{id:string};selectedRenderedIds?:ReadonlySet<string>;imageTarget?:{id:string;assetId:string};viewport:{left:number;top:number;right:number;bottom:number}};
export type NativeCoreStage={next:Item[];selectedIds:string[];affected:Set<string>;receipt:string;confirm:boolean};
export function stageNativeCoreAction(action:NativeCoreAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,actorId:string,isStudent:boolean,isBoardOwner:boolean,canCreateKind:(kind:Item['kind'])=>boolean,freshId:()=>string):NativeCoreStage|string{
 if(!ctx.stamp||!actorId)return 'Состояние редактора недоступно.';
 if(action.kind==='erase-path'){
  const {path,radius,mode}=action;if(!Array.isArray(path)||path.length<1||path.length>2||!path.every(p=>p&&world(p.x)&&world(p.y))||!world(radius)||radius<.5||radius>100||!['partial','stroke'].includes(mode))return 'Недопустимая траектория или радиус.';
  if(path.some(p=>p.x-radius<ctx.viewport.left||p.x+radius>ctx.viewport.right||p.y-radius<ctx.viewport.top||p.y+radius>ctx.viewport.bottom))return 'Вся траектория и радиус должны быть видны на холсте.';
  const visible=items.filter(i=>ctx.visibleIds.has(i.id)&&!i.hidden&&!i.locked),pointCount=visible.reduce((n,i)=>n+(i.kind==='pen'||i.kind==='marker'?(i.points?.length??0):i.kind==='sticky'?(i.stickerInk??[]).reduce((a,s)=>a+s.points.length,0):0),0);if(pointCount>250000)return 'Слишком много штрихов для одного точного действия.';
  const affected=new Set<string>(),next:Item[]=[],lines:string[]=[];let fragments=0,stickerCount=0;const sweep=eraserSweepBounds(path);
  for(const item of items){
   if(!ctx.visibleIds.has(item.id)||item.hidden||item.locked){next.push(item);continue;}
   if((item.kind==='pen'||item.kind==='marker')&&canRemoveBoardItem(item,actorId,isStudent,isBoardOwner)&&inkTouchesEraser(item,path,radius)){
    if(item.inkMasks?.length)return 'На траектории есть ранее маскированный штрих; безопасное стирание этой области пока недоступно.';
    const result=eraseInkAlongPath([item],path,radius,()=>true,mode);if(result.length===1&&result[0]===item){next.push(item);continue;}
    affected.add(item.id);const roots=result.map(x=>x.inkRoot??x.id);if(roots.some(root=>root!==(item.inkRoot??item.id)))return 'Нарушена линия происхождения штриха.';
    for(const f of result){affected.add(f.id);next.push(f);fragments++;}lines.push(`${item.id} → ${result.length?result.map(x=>x.id).join(', '):'стёрт полностью'} (корень ${item.inkRoot??item.id})`);
   }else if(item.kind==='sticky'&&ctx.canTransform(item)){
    const changed=eraseStickerInk(item,path,radius,mode,sweep);if(changed!==item){affected.add(item.id);stickerCount++;lines.push(`заметка ${item.id}: ${item.stickerInk?.length??0} → ${changed.stickerInk?.length??0} штрихов`);}next.push(changed);
   }else next.push(item);
   if(affected.size>250||lines.length>50)return 'Слишком много затронутых штрихов; разделите траекторию.';
  }
  if(!affected.size)return 'В указанной видимой области нет доступных штрихов для стирания.';
  return {next,selectedIds:selectedIds.filter(id=>!affected.has(id)),affected,receipt:`Ластик (${mode==='partial'?'частичный':'целые штрихи'}), радиус ${radius} ед. доски. Фрагментов ${fragments}; заметок ${stickerCount}.\n${lines.join('\n')}`,confirm:true};
 }
 if(action.kind==='pdf-page'){
  const meta=ctx.pdf,id=selectedIds.length===1?selectedIds[0]:undefined,rendered=items.find(i=>i.id===id);if(!meta||!rendered||meta.id!==id||meta.assetId!==rendered.assetId||!ctx.visibleIds.has(rendered.id)||rendered.hidden||rendered.locked||!ctx.canTransform(rendered))return 'Выберите один видимый разблокированный PDF и дождитесь определения числа страниц.';
  const angle=(rendered.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(angle))*rendered.width+Math.abs(Math.sin(angle))*rendered.height,h=Math.abs(Math.sin(angle))*rendered.width+Math.abs(Math.cos(angle))*rendered.height,x=rendered.x+(rendered.width-w)/2,y=rendered.y+(rendered.height-h)/2;
  if(x+w<=ctx.viewport.left||x>=ctx.viewport.right||y+h<=ctx.viewport.top||y>=ctx.viewport.bottom)return 'Выбранный PDF находится вне видимой области холста.';
  const item=resolvePdfAction(items,rendered,true,meta.count);if(!item||!Number.isSafeInteger(meta.count))return 'Число страниц PDF неизвестно.';const page=item.pdfPage??1;if(!Number.isSafeInteger(page)||page<1||page>meta.count)return 'Текущая страница PDF недоступна.';
  const target=action.mode==='exact'?action.page:action.mode==='previous'?page-1:page+1;
  if(!['exact','next','previous','duplicate-next'].includes(action.mode)||!Number.isSafeInteger(target)||target!<1||target!>meta.count)return 'Указанной страницы PDF нет. Ничего не изменено.';
  if(action.mode==='duplicate-next'){
   if(!canCreateKind('pdf')||item.groupId)return 'Копирование этой страницы сейчас недоступно.';
   const copy={...structuredClone(item),id:freshId(),x:item.x+item.width+28,pdfPage:target,groupId:undefined,locked:false,createdBy:actorId};
   return {next:[...items,copy],selectedIds:[copy.id],affected:new Set([copy.id]),receipt:`PDF: рядом будет добавлена страница ${target} из ${meta.count}, оригинал останется на странице ${page}.`,confirm:true};
  }
  if(target===page)return 'PDF уже открыт на указанной странице.';
  return {next:items.map(i=>i.id===item.id?{...i,pdfPage:target}:i),selectedIds:[item.id],affected:new Set([item.id]),receipt:`PDF: страница ${page} → ${target} из ${meta.count}.`,confirm:false};
 }
 return 'Действие не поддерживается.';
}
