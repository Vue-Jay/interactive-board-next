import {parseDocument,validImageCrop,type Item,type ImageCropRect} from './boardModel';
import {placeImageCrop} from './imageCropGeometry';
import {canCropBoardImage} from './lektrusBoardObjectAuth';
import {assistantContextItems} from './aiBoardDraftFlow';
import {layoutVisualBounds} from './aiBoardLayoutNative';
import type {NativeCoreContext,NativeCoreStage} from './aiBoardNativeCore';
export type ImageCropAction={kind:'image-crop';crop:ImageCropRect};
export type ImageCropRequest={kind:'action';action:ImageCropAction}|{kind:'clarify';message:string}|null;
const full={x:0,y:0,width:1,height:1};
const keys=['x','y','width','height'] as const;
const exact=(v:unknown):v is ImageCropRect=>{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==4||!validImageCrop(v))return false;
 const scaled=keys.map(k=>Math.round(v[k]*10000));return keys.every((k,n)=>Math.abs(v[k]*10000-scaled[n])<1e-8)&&scaled[0]>=0&&scaled[1]>=0&&scaled[2]>=350&&scaled[3]>=350&&scaled[0]+scaled[2]<=10000&&scaled[1]+scaled[3]<=10000;
};
const clarify=():ImageCropRequest=>({kind:'clarify',message:'Выделите одно изображение. Укажите отдельную точную команду «Обрежь выделенное изображение по исходному прямоугольнику (0,25; 0,2; 0,5; 0,6)» (x; y; ширина; высота в долях оригинала, до 4 знаков после запятой), либо «Восстанови полное выделенное изображение». Ничего не изменено.'});
export function parseBoardImageCropRequest(raw:string):ImageCropRequest{
 const s=raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 if(/^восстанови полное выделенное изображение$/iu.test(s))return {kind:'action',action:{kind:'image-crop',crop:{...full}}};
 const d='(?:0|1)(?:[.,]\\d{1,4})?',m=s.match(new RegExp(`^обрежь выделенное изображение по исходному прямоугольнику \\(\\s*(${d})\\s*;\\s*(${d})\\s*;\\s*(${d})\\s*;\\s*(${d})\\s*\\)$`,'iu'));
 if(m){const [x,y,width,height]=m.slice(1).map(s=>Number(s.replace(',','.'))),crop={x,y,width,height};return exact(crop)?{kind:'action',action:{kind:'image-crop',crop}}:clarify();}
 if(/^(?:обрежь|кадрируй|восстанови полное|сбрось обрезку|убери края)(?:\s|$)/iu.test(s))return clarify();return null;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const sourceFields=new Set(['id','kind','x','y','width','height','text','assetId','name','mime','imageCrop','imageSourceAspect','createdBy','rotation','locked','hidden','groupId']);
const finite=(i:Item)=>[i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)&&i.width>0&&i.height>0&&[i.x,i.y,i.x+i.width,i.y+i.height].every(v=>Math.abs(v)<=100000);
const intersects=(a:{x:number;y:number;width:number;height:number},b:{x:number;y:number;width:number;height:number})=>a.x+a.width>b.x&&a.x<b.x+b.width&&a.y+a.height>b.y&&a.y<b.y+b.height;
const hasFrame=(item:Item,items:Item[])=>items.some(i=>i.kind==='frame'&&item.x+item.width/2>=i.x&&item.x+item.width/2<=i.x+i.width&&item.y+item.height/2>=i.y&&item.y+item.height/2<=i.y+i.height);
const canonical=(i:Item)=>{try{const p=parseDocument(JSON.stringify({version:1,title:'synthetic',view:{x:0,y:0,zoom:1},items:[i]})).items[0];return !!p&&Object.keys(i).every(k=>i[k as keyof Item]===undefined||(['locked','hidden'].includes(k)&&i[k as keyof Item]===false)||same(i[k as keyof Item],p[k as keyof Item]));}catch{return false;}};
export function stageBoardImageCrop(action:ImageCropAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,actorId:string,isStudent:boolean,isBoardOwner:boolean):NativeCoreStage|string{
 const v=ctx.viewport,id=selectedIds.length===1?selectedIds[0]:undefined,item=items.find(i=>i.id===id);
 if(isStudent||!actorId||!ctx.stamp||items.length>2000||items.some(i=>![i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)||i.width<=0||i.height<=0)||new Set(items.map(i=>i.id)).size!==items.length||!Object.values(v).every(Number.isFinite)||v.left>=v.right||v.top>=v.bottom||!item||!id||!/^[A-Za-z0-9:_-]{1,80}$/.test(id)||item.kind!=='image'||!item.assetId||item.assetId.length>200||ctx.imageTarget?.id!==id||ctx.imageTarget.assetId!==item.assetId||!ctx.selectedRenderedIds?.has(id)||!ctx.visibleIds.has(id)||item.hidden||item.locked||item.groupId||item.rotation||!ctx.canTransform(item)||!canCropBoardImage(item,actorId,isStudent,isBoardOwner)||!finite(item)||!intersects(item,{x:v.left,y:v.top,width:v.right-v.left,height:v.bottom-v.top})||typeof item.name!=='string'||item.name.length>1024||typeof item.mime!=='string'||!/^image\/[a-z0-9.+-]+$/iu.test(item.mime)||Object.keys(item).some(k=>item[k as keyof Item]!==undefined&&!sourceFields.has(k))||!canonical(item)||hasFrame(item,items)||items.some(i=>i.kind==='connector'&&(i.connectorStartBinding?.itemId===id||i.connectorEndBinding?.itemId===id)))return 'Выберите одно видимое, загруженное, разблокированное изображение преподавателя вне фрейма, группы и связанных объектов.';
 if(action.kind!=='image-crop'||!exact(action.crop))return 'Недопустимый исходный прямоугольник; ничего не изменено.';
 const previous=item.imageCrop??full,crop=action.crop;
 if(!validImageCrop(previous)||previous.x+previous.width>1||previous.y+previous.height>1||Object.keys(previous).length!==4)return 'Прежняя обрезка не имеет точного исходного прямоугольника. Откройте штатный редактор вручную.';
 if(keys.every(k=>previous[k]===crop[k]))return 'Изображение уже имеет указанный исходный прямоугольник. Без изменений.';
 const rawWidth=item.width*crop.width/previous.width,rawHeight=item.height*crop.height/previous.height;if(!Number.isFinite(rawWidth)||!Number.isFinite(rawHeight)||Math.max(rawWidth,rawHeight)<24)return 'Нативная обрезка потребовала бы автоматически изменить масштаб; запрос отклонён.';
 const next={...item,...placeImageCrop(item,crop)};
 if(!finite(next)||next.width!==rawWidth||next.height!==rawHeight||!keys.every(k=>next.imageCrop?.[k]===crop[k])||hasFrame(next,items)||!intersects(next,{x:v.left,y:v.top,width:v.right-v.left,height:v.bottom-v.top})||!canonical(next))return 'Новые границы не могут быть точно сохранены в текущей видимой области.';
 const expanded=crop.x<previous.x||crop.y<previous.y||crop.x+crop.width>previous.x+previous.width||crop.y+crop.height>previous.y+previous.height;
 const projected=items.map(i=>i.id===id?next:i);
 if(!assistantContextItems(projected,true).some(i=>i.id===id))return 'Новые границы пересекут скрытую шторкой область; ничего не изменено.';
 if(expanded&&items.some(i=>i.id!==id&&(()=>{const b=layoutVisualBounds(i);return i.kind==='instrument'&&(!['ruler','triangle','protractor'].includes(i.instrumentType??'')||!Number.isFinite(i.instrumentScale)||i.instrumentScale!<=0)||![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0||intersects(next,b);})()))return 'Расширение затронет область другого объекта; ничего не изменено.';
 const receipt=`Исходный прямоугольник (x; y; ширина; высота): (${crop.x}; ${crop.y}; ${crop.width}; ${crop.height}). Новая рамка в единицах доски: (${next.x}; ${next.y}), ${next.width} × ${next.height}.`+(expanded?' Ранее обрезанные части могут снова стать видимыми.':'')+' Ссылка на существующий источник остаётся прежней; байты изображения не проверяются и не меняются.';
 return {next:projected,selectedIds:[id],affected:new Set([id]),receipt,confirm:true};
}
