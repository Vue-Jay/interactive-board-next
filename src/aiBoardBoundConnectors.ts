import {assistantContextItems} from './aiBoardDraftFlow';
import {parseDocument,type Item,type Point,type ConnectorBinding,type ConnectorStyle,type ConnectorRouting} from './boardModel';
import {connectorItemFromPoints,rebuildBoardConnector,isNativeConnectorTarget,syncBoundConnectors} from './boardConnectorProjection';
import type {NativeCoreContext,NativeCoreStage} from './aiBoardNativeCore';
type Side='слева'|'справа'|'сверху'|'снизу';
type Target={by:'name'|'id';value:string;side:Side};
export type BoundConnectorAction={kind:'bound-connector';mode:'create';start:Target;end:Target;style:ConnectorStyle;routing:ConnectorRouting}|{kind:'bound-connector';mode:'detach'}|{kind:'bound-connector';mode:'retarget';endpoint:'start'|'end';target:Target};
export type BoundConnectorRequest={kind:'action';action:BoundConnectorAction}|{kind:'clarify';message:string}|null;
const side='(слева|справа|сверху|снизу)',quote='(?:«([^»]{1,160})»|"([^"]{1,160})"|„([^“]{1,160})“)';
const target=(s:string[],i:number):Target=>({by:s[i].toLocaleLowerCase()==='id'?'id':'name',value:(s[i+1]??s[i+2]??s[i+3]).trim(),side:s[i+4].toLocaleLowerCase() as Side});
export function parseBoardBoundConnectorRequest(raw:string):BoundConnectorRequest {
 const s=raw.trim().replace(/[.!]$/u,'').trim();
 const m=s.match(new RegExp(`^соедини (объект|id) ${quote}\\s*\\(${side}\\) с (объектом|id) ${quote}\\s*\\(${side}\\) (?:(прямой|ломаной) )?(линией|стрелкой|двусторонней стрелкой)$`,'iu'));
 if(m){const style=m[12].toLocaleLowerCase()==='линией'?'line':m[12].toLocaleLowerCase()==='стрелкой'?'arrow':'double';return {kind:'action',action:{kind:'bound-connector',mode:'create',start:target(m as unknown as string[],1),end:target(m as unknown as string[],6),routing:m[11]?.toLocaleLowerCase()==='ломаной'?'elbow':'straight',style}};}
 if(/^отсоедини выделенный соединитель$/iu.test(s))return {kind:'action',action:{kind:'bound-connector',mode:'detach'}};
 const r=s.match(new RegExp(`^перепривяжи (начало|конец) выделенного соединителя к (объекту|id) ${quote}\\s*\\(${side}\\)$`,'iu'));
 if(r)return {kind:'action',action:{kind:'bound-connector',mode:'retarget',endpoint:r[1].toLocaleLowerCase()==='начало'?'start':'end',target:target(r as unknown as string[],2)}};
 const masked=s.replace(/«[^»]*»|"[^"]*"|„[^“]*“/gu,' ');
 if(/^(?:соедини|перепривяжи|отсоедини)/iu.test(s)||/^(?:выполни по шагам|сделай по шагам|выполни план)/iu.test(s)&&/(?:^|[;:]|(?:затем|потом)\s+)\s*(?:соедини|перепривяжи|отсоедини)/iu.test(masked))return {kind:'clarify',message:'Укажите отдельную точную команду и обе стороны: «Соедини объект «A» (справа) с объектом «B» (слева) стрелкой». Ничего не изменено.'};
 return null;
}
const allowed=new Set<Item['kind']>(['text','shape','sticky','formula','table']);
const sides:Record<Side,[number,number]>={слева:[0,.5],справа:[1,.5],сверху:[.5,0],снизу:[.5,1]};
const finite=(i:Item)=>[i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)&&i.width>0&&i.height>0&&[i.x,i.y,i.x+i.width,i.y+i.height].every(n=>Math.abs(n)<=100000);
const norm=(s:string)=>s.trim().replace(/\s+/gu,' ').toLocaleLowerCase('ru-RU');
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const contains=(f:Item,i:Item)=>i.id!==f.id&&i.x+i.width/2>=f.x&&i.x+i.width/2<=f.x+f.width&&i.y+i.height/2>=f.y&&i.y+i.height/2<=f.y+f.height;
const inViewport=(i:Item,c:NativeCoreContext)=>i.x>=c.viewport.left&&i.y>=c.viewport.top&&i.x+i.width<=c.viewport.right&&i.y+i.height<=c.viewport.bottom;
const simple=(i:Item,items:Item[],c:NativeCoreContext)=>finite(i)&&!i.rotation&&!i.hidden&&!i.locked&&!i.groupId&&c.visibleIds.has(i.id)&&c.canTransform(i)&&inViewport(i,c)&&!items.some(f=>f.kind==='frame'&&contains(f,i));
function endpoint(i:Item|undefined,items:Item[],c:NativeCoreContext):i is Item{return !!i&&allowed.has(i.kind)&&isNativeConnectorTarget(i)&&simple(i,items,c);}
function find(t:Target,items:Item[],c:NativeCoreContext):Item|undefined{
 if(!t||!['name','id'].includes(t.by)||typeof t.value!=='string'||!t.value.trim()||t.value.length>160||!Object.hasOwn(sides,t.side))return;
 // Match all raw exact IDs/names without returning whether inaccessible duplicates exist.
 const matches=items.filter(i=>t.by==='id'?i.id===t.value:[i.text,i.name].some(v=>typeof v==='string'&&norm(v)===norm(t.value)));
 return matches.length===1&&endpoint(matches[0],items,c)?matches[0]:undefined;
}
function binding(i:Item,side:Side):ConnectorBinding{const [nx,ny]=sides[side];return {itemId:i.id,nx,ny};}
function anchor(i:Item,b:ConnectorBinding):Point{return {x:i.x+i.width*b.nx,y:i.y+i.height*b.ny};}
function bindingValid(b:ConnectorBinding|undefined):b is ConnectorBinding{return !!b&&typeof b.itemId==='string'&&Object.keys(b).every(k=>['itemId','nx','ny'].includes(k))&&Object.values(sides).some(([x,y])=>b.nx===x&&b.ny===y);}
function canonical(i:Item):Item|undefined{try{const p=parseDocument(JSON.stringify({version:1,title:'connector',view:{x:0,y:0,zoom:1},items:[i]})).items[0];return p&&Object.keys(i).every(k=>i[k as keyof Item]===undefined||same(i[k as keyof Item],p[k as keyof Item]))?p:undefined;}catch{return undefined;}}
const geometryFields=new Set(['x','y','width','height','connectorStart','connectorEnd']);
const bindingFields=new Set(['connectorStartBinding','connectorEndBinding']);
function onlyFields(a:Item,b:Item,fields:Set<string>){return [...new Set([...Object.keys(a),...Object.keys(b)])].every(k=>fields.has(k)||same(a[k as keyof Item],b[k as keyof Item]));}
function exactBound(i:Item,items:Item[],c:NativeCoreContext,projectionAlreadyChecked=false):{start:Item;end:Item;sb:ConnectorBinding;eb:ConnectorBinding}|undefined{
 if(i.kind!=='connector'||!simple(i,items,c)||!bindingValid(i.connectorStartBinding)||!bindingValid(i.connectorEndBinding)||i.connectorStartBinding.itemId===i.connectorEndBinding.itemId)return;
 const sb=i.connectorStartBinding,eb=i.connectorEndBinding,start=items.find(a=>a.id===sb.itemId),end=items.find(a=>a.id===eb.itemId);if(!endpoint(start,items,c)||!endpoint(end,items,c))return;
 const s=anchor(start,sb),e=anchor(end,eb);if(Math.hypot(s.x-e.x,s.y-e.y)<1)return;
 if(!projectionAlreadyChecked&&!same(syncBoundConnectors(items).find(a=>a.id===i.id),i))return;
 return {start,end,sb,eb};
}
export function stageBoundConnector(action:BoundConnectorAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,isStudent:boolean,freshId:()=>string):NativeCoreStage|string{
 if(isStudent)return 'Привязанные соединители помощника пока доступны преподавателю.';
 if(!ctx.stamp||new Set(items.map(i=>i.id)).size!==items.length)return 'Состояние доски неоднозначно.';
 if(action.mode==='create'){
  const start=find(action.start,items,ctx),end=find(action.end,items,ctx);if(!start||!end||start.id===end.id)return 'Обе цели должны однозначно соответствовать доступным видимым объектам, без поворота, группы или фрейма.';
  if(!['line','arrow','double'].includes(action.style)||!['straight','elbow'].includes(action.routing))return 'Недопустимый вид соединителя.';
  const sb=binding(start,action.start.side),eb=binding(end,action.end.side),s=anchor(start,sb),e=anchor(end,eb);if(Math.hypot(s.x-e.x,s.y-e.y)<1)return 'Точки привязки совпадают.';
  const item=connectorItemFromPoints(s,e,action.style,'#3158c9',3,freshId(),action.routing,sb,eb,'','triangle',8),parsed=canonical(item);if(!parsed||!finite(parsed)||!inViewport(parsed,ctx)||items.some(f=>f.kind==='frame'&&contains(f,parsed)))return 'Соединитель не прошёл точную проверку.';
  return {next:[...items,parsed],selectedIds:[parsed.id],affected:new Set([parsed.id]),receipt:`Привязанный соединитель: начало ${action.start.side}, конец ${action.end.side}; ${action.routing==='elbow'?'ломаный':'прямой'}, ${action.style==='line'?'линия':action.style==='double'?'двусторонняя стрелка':'стрелка'}. Цели не изменятся.`,confirm:true};
 }
 const item=selectedIds.length===1?items.find(i=>i.id===selectedIds[0]):undefined,old=item&&exactBound(item,items,ctx);if(!item||!old)return 'Выберите один доступный соединитель с двумя видимыми точными привязками.';
 let next:Item;
 if(action.mode==='detach')next=rebuildBoardConnector(item,anchor(old.start,old.sb),anchor(old.end,old.eb),undefined,undefined);
 else if(action.mode==='retarget'){
  const to=find(action.target,items,ctx);if(!to||!['start','end'].includes(action.endpoint))return 'Не удалось однозначно определить новую доступную цель.';
  const other=action.endpoint==='start'?old.end:old.start;if(other.id===to.id)return 'Обе привязки к одной цели не поддерживаются.';
  const b=binding(to,action.target.side),sb=action.endpoint==='start'?b:old.sb,eb=action.endpoint==='end'?b:old.eb,s=anchor(action.endpoint==='start'?to:old.start,sb),e=anchor(action.endpoint==='end'?to:old.end,eb);
  if(Math.hypot(s.x-e.x,s.y-e.y)<1)return 'Точки привязки совпадают.';next=rebuildBoardConnector(item,s,e,sb,eb);
 }else return 'Действие не поддерживается.';
 if(same(item,next))return 'Соединитель уже в указанном состоянии.';const updated=items.map(i=>i.id===item.id?next:i),updatedCtx={...ctx,visibleIds:new Set(assistantContextItems(updated,true).map(i=>i.id))};if(!simple(next,updated,updatedCtx)||!canonical(next)||!onlyFields(item,next,new Set([...geometryFields,...bindingFields])))return 'Не удалось точно сохранить свойства соединителя.';
 return {next:updated,selectedIds:[item.id],affected:new Set([item.id]),receipt:action.mode==='detach'?'Обе привязки будут сняты; текущие точки линии и её оформление останутся.':`Будет изменена только ${action.endpoint==='start'?'начальная':'конечная'} привязка. Другая привязка и оформление останутся.`,confirm:true};
}
/** Only deterministic native-derived connector geometry may join a translation. */
export function validateBoundConnectorTranslation(before:Item[],next:Item[],targets:ReadonlySet<string>,ctx:NativeCoreContext|undefined,isStudent:boolean):{ids:string[]}|string{
 const dependent=before.filter(i=>i.kind==='connector'&&(i.connectorStartBinding&&targets.has(i.connectorStartBinding.itemId)||i.connectorEndBinding&&targets.has(i.connectorEndBinding.itemId)));
 if(!dependent.length)return {ids:[]};if(!ctx||isStudent||dependent.length>50)return 'Связанные объекты требуют отдельного доступного действия преподавателя.';
 for(const id of targets){const a=before.find(i=>i.id===id),b=next.find(i=>i.id===id);if(!endpoint(a,before,ctx)||!b||!finite(b)||!inViewport(b,ctx)||!onlyFields(a,b,new Set(['x','y'])))return 'Перемещение связанных целей должно сохранять точные размеры и видимую область.';}
 if(!same(syncBoundConnectors(before),before))return 'Состояние привязок ещё не согласовано.';
 const projected=syncBoundConnectors(next),ids:string[]=[],newCtx={...ctx,visibleIds:new Set(assistantContextItems(projected,true).map(i=>i.id))};
 for(const id of targets)if(!endpoint(projected.find(i=>i.id===id),projected,newCtx))return 'После перемещения цель оказалась бы закрыта или внутри другого объекта.';
 for(const line of dependent){const old=exactBound(line,before,ctx,true),after=projected.find(i=>i.id===line.id);if(!old||!after||!exactBound(after,projected,newCtx,true)||!finite(after)||!inViewport(after,ctx)||!after.connectorStart||!after.connectorEnd||Math.hypot(after.connectorStart.x-after.connectorEnd.x,after.connectorStart.y-after.connectorEnd.y)<1||!onlyFields(line,after,geometryFields)||!canonical(after))return 'Одна из зависимых привязок недоступна или её геометрия неоднозначна; перемещение отменено.';
  if(!same(line,after))ids.push(line.id);
 }
 const allowedIds=new Set([...targets,...ids]);if(projected.some((i,index)=>!same(i,before[index])&&!allowedIds.has(i.id)))return 'Перемещение затронуло бы посторонний объект.';
 return {ids};
}
