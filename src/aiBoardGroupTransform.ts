import {parseDocument,type Item} from './boardModel';
import {groupAffineRects} from './boardGroupAffine';
import {groupRotationBounds} from './boardGroupRotationCompositor';
import {assistantContextItems} from './aiBoardDraftFlow';
import {layoutVisualBounds} from './aiBoardLayoutNative';
import type {NativeCoreContext,NativeCoreStage} from './aiBoardNativeCore';
export type GroupTransformAction={kind:'group-transform';mode:'scale';percent:number}|{kind:'group-transform';mode:'reset-rotation'};
export type GroupTransformRequest={kind:'action';action:GroupTransformAction}|{kind:'clarify';message:string}|null;
const clarification=():GroupTransformRequest=>({kind:'clarify',message:'Выделите одну полную видимую группу. Отдельная команда: «Масштабируй выделенную группу до 150% от текущего» или «Сбрось поворот элементов выделенной группы» (координаты и размеры сохраняются). Ничего не изменено.'});
export function parseBoardGroupTransformRequest(raw:string):GroupTransformRequest{
 const s=raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 if(/^сбрось поворот элементов выделенной группы(?: без перемещения)?$/iu.test(s))return {kind:'action',action:{kind:'group-transform',mode:'reset-rotation'}};
 const scale=s.match(/^масштабируй выделенную группу до (\d{1,3})\s*% от текущего$/iu);if(scale){const percent=Number(scale[1]);return percent>=10&&percent<=400?{kind:'action',action:{kind:'group-transform',mode:'scale',percent}}:clarification();}
 const relative=s.match(/^(увеличь|уменьши) выделенную группу пропорционально на (\d{1,3})\s*%$/iu);if(relative){const value=Number(relative[2]),percent=relative[1].toLowerCase()==='увеличь'?100+value:100-value;return value>=5&&percent>=10&&percent<=400?{kind:'action',action:{kind:'group-transform',mode:'scale',percent}}:clarification();}
 if(/^(?:масштабируй|увеличь|уменьши) выделенную групп|^сбрось поворот (?:элементов )?выделенной групп/iu.test(s))return clarification();return null;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const idOk=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9:_-]{1,80}$/.test(id);
const kinds=new Set<Item['kind']>(['text','shape','sticky']);
const finite=(i:Item)=>[i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)&&i.width>0&&i.height>0&&[i.x,i.y,i.x+i.width,i.y+i.height].every(v=>Math.abs(v)<=100000);
const fullVisible=(i:Item,ctx:NativeCoreContext)=>{const b=layoutVisualBounds(i),v=ctx.viewport;return [b.x,b.y,b.width,b.height].every(Number.isFinite)&&b.width>0&&b.height>0&&b.x>=v.left&&b.y>=v.top&&b.x+b.width<=v.right&&b.y+b.height<=v.bottom;};
const overlap=(a:Item,b:Item)=>{const x=layoutVisualBounds(a),y=layoutVisualBounds(b);return x.x<y.x+y.width&&x.x+x.width>y.x&&x.y<y.y+y.height&&x.y+x.height>y.y;};
const hasFrame=(item:Item,all:Item[])=>all.some(i=>i.kind==='frame'&&item.x+item.width/2>=i.x&&item.x+item.width/2<=i.x+i.width&&item.y+item.height/2>=i.y&&item.y+item.height/2<=i.y+i.height);
const canonical=(i:Item)=>{try{const p=parseDocument(JSON.stringify({version:1,title:'synthetic',view:{x:0,y:0,zoom:1},items:[i]})).items[0];return !!p&&Object.keys(i).every(k=>i[k as keyof Item]===undefined||(['locked','hidden'].includes(k)&&i[k as keyof Item]===false)||same(i[k as keyof Item],p[k as keyof Item]));}catch{return false;}};
export function stageBoardGroupTransform(action:GroupTransformAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,isStudent:boolean):NativeCoreStage|string{
 const v=ctx.viewport;if(isStudent||!ctx.stamp||!ctx.selectedRenderedIds||items.length>2000||new Set(items.map(i=>i.id)).size!==items.length||selectedIds.length<2||selectedIds.length>64||new Set(selectedIds).size!==selectedIds.length||!selectedIds.every(idOk)||!Object.values(v).every(Number.isFinite)||v.left>=v.right||v.top>=v.bottom)return 'Выберите одну полную группу из 2–64 доступных объектов преподавателя.';
 const wanted=new Set(selectedIds),chosen=items.filter(i=>wanted.has(i.id)),group=chosen[0]?.groupId;
 if(!group||!idOk(group)||chosen.length!==wanted.size||chosen.some(i=>i.groupId!==group)||items.some(i=>i.groupId===group&&!wanted.has(i.id))||chosen.some(i=>!kinds.has(i.kind)||i.hidden||i.locked||i.points?.length||i.stickerInk?.length||i.inkMasks?.length||!finite(i)||!ctx.visibleIds.has(i.id)||!ctx.selectedRenderedIds?.has(i.id)||!ctx.canTransform(i)||!fullVisible(i,ctx)||!canonical(i)||hasFrame(i,items))||items.some(i=>i.kind==='connector'&&(i.connectorStartBinding&&wanted.has(i.connectorStartBinding.itemId)||i.connectorEndBinding&&wanted.has(i.connectorEndBinding.itemId))))return 'Нужна полная видимая группа из обычного текста, фигур или заметок без штрихов, вне фреймов и связанных объектов.';
 if(items.some(i=>{const b=layoutVisualBounds(i);return ![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0||i.kind==='instrument'&&(!['ruler','triangle','protractor'].includes(i.instrumentType??'')||!Number.isFinite(i.instrumentScale)||i.instrumentScale!<=0);}))return 'Границы объектов доски неоднозначны.';
 let changed:Item[],receipt:string;
 if(action.mode==='scale'){
  const percent=action.percent;if(!Number.isInteger(percent)||percent<10||percent>400||chosen.some(i=>!!i.rotation))return 'Масштабирование требует группу без поворота и итоговый размер 10–400%.';
  if(percent===100)return 'Размер группы уже соответствует запросу. Без изменений.';
  const b=groupRotationBounds(chosen),factor=percent/100,width=b.width*factor,height=b.height*factor;
  if(b.width<1||b.height<1||width<80||height<60||width>100000||height>100000)return 'Размер группы потребовал бы ограничение native resize; ничего не изменено.';
  const next={x:b.x+(b.width-width)/2,y:b.y+(b.height-height)/2,width,height},sx=next.width/Math.max(1,b.width),sy=next.height/Math.max(1,b.height);
  const mapped=groupAffineRects(chosen,b,next);if(Math.abs(sx-factor)>1e-10||Math.abs(sy-factor)>1e-10||mapped.some(({base,rect})=>rect.width!==base.width*sx||rect.height!==base.height*sy||rect.width>4000||rect.height>4000))return 'Размер хотя бы одного объекта потребовал бы ограничения; вся группа оставлена без изменений.';
  // Supported simple kinds take precisely the geometry rect from the native
  // fitItemToRect adapter (no special point/ink/coordinate-plane geometry).
  changed=mapped.map(({base,rect})=>({...base,...rect}));
  receipt=`Пропорциональный размер группы: ${percent}% от текущего; центр (${b.x+b.width/2}; ${b.y+b.height/2}) сохраняется. Общая рамка ${b.width} × ${b.height} → ${width} × ${height}; ${chosen.length} объектов. Текст, шрифт и состав группы не меняются.`;
 }else if(action.mode==='reset-rotation'){
  if(chosen.every(i=>!i.rotation))return 'Повороты элементов уже равны нулю. Без изменений.';
  changed=chosen.map(i=>({...i,rotation:0}));receipt=`Поворот ${chosen.length} элементов станет 0°. Положения, размеры, текст и состав группы сохраняются; общий рисунок расположения не разворачивается.`;
 }else return 'Действие не поддерживается.';
 if(changed.some(i=>!finite(i)||!fullVisible(i,ctx)||!canonical(i)||hasFrame(i,items)))return 'Новая геометрия выходит за видимую область/границы или попадает во фрейм. Ничего не изменено.';
 const byId=new Map(changed.map(i=>[i.id,i])),next=items.map(i=>byId.get(i.id)??i),visible=new Set(assistantContextItems(next,true).map(i=>i.id));if(changed.some(i=>!visible.has(i.id)))return 'После изменения часть группы станет недоступна.';
 for(const i of changed){const before=chosen.find(b=>b.id===i.id)!;if(items.some(other=>!wanted.has(other.id)&&overlap(i,other)&&(other.hidden||other.locked||other.kind==='cover'||other.kind==='instrument'||!overlap(before,other))))return 'Новая геометрия пересечёт посторонний объект либо недоступную область; ничего не изменено.';}
 return {next,selectedIds:[...selectedIds],affected:new Set(selectedIds),receipt,confirm:true};
}
