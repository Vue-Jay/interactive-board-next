import {parseDocument,type Item} from './boardModel';
import {assistantContextItems} from './aiBoardDraftFlow';
import type {NativeCoreContext,NativeCoreStage} from './aiBoardNativeCore';
export type FrameAction={kind:'frame-action';mode:'select-contents'}|{kind:'frame-action';mode:'fit'}|{kind:'frame-action';mode:'aspect';ratio:'16:9'|'4:3'|'A4'}|{kind:'frame-action';mode:'order';direction:-1|1};
export type FrameRequest={kind:'action';action:FrameAction}|{kind:'clarify';message:string}|null;
export function parseBoardFrameRequest(raw:string):FrameRequest{
 const s=raw.trim().replace(/[.!]$/u,'').trim();
 if(/^выдели содержимое фрейма$/iu.test(s))return {kind:'action',action:{kind:'frame-action',mode:'select-contents'}};
 if(/^подгони выделенный фрейм по содержимому$/iu.test(s))return {kind:'action',action:{kind:'frame-action',mode:'fit'}};
 const ratio=s.match(/^установи формат выделенного фрейма\s+(16:9|4:3|a4|а4)$/iu);if(ratio)return {kind:'action',action:{kind:'frame-action',mode:'aspect',ratio:ratio[1].toUpperCase().replace('А','A') as '16:9'|'4:3'|'A4'}};
 const order=s.match(/^перемести выделенный фрейм (раньше|позже) в показе$/iu);if(order)return {kind:'action',action:{kind:'frame-action',mode:'order',direction:order[1].toLocaleLowerCase()==='раньше'?-1:1}};
 const masked=s.replace(/«[^»]*»|"[^"]*"|„[^“]*“/gu,' ');
 if(/^(?:выдели содержимое|подгони|установи формат|перемести выделенный фрейм.*показ)/iu.test(s)&&/фрейм/iu.test(s)||/^(?:выполни по шагам|сделай по шагам|выполни план)/iu.test(s)&&/(?:[;:]|(?:затем|потом)\s+)\s*(?:выдели содержимое фрейма|подгони выделенный фрейм|установи формат выделенного фрейма|перемести выделенный фрейм.*показ)/iu.test(masked))return {kind:'clarify',message:'Выделите один фрейм и укажите отдельную точную команду: выделить содержимое, подогнать, формат 16:9/4:3/A4, раньше/позже в показе. Ничего не изменено.'};
 return null;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const finite=(i:Item)=>[i.x,i.y,i.width,i.height,i.rotation??0].every(Number.isFinite)&&i.width>0&&i.height>0&&[i.x,i.y,i.x+i.width,i.y+i.height].every(v=>Math.abs(v)<=100000);
const visualRect=(i:Item)=>{const a=(i.rotation??0)*Math.PI/180,width=Math.abs(Math.cos(a))*i.width+Math.abs(Math.sin(a))*i.height,height=Math.abs(Math.sin(a))*i.width+Math.abs(Math.cos(a))*i.height;return {x:i.x+(i.width-width)/2,y:i.y+(i.height-height)/2,width,height};};
const overlap=(a:Item,b:Item)=>{const x=visualRect(a),y=visualRect(b);return x.x<y.x+y.width&&x.x+x.width>y.x&&x.y<y.y+y.height&&x.y+x.height>y.y;};
const centerInside=(f:Item,i:Item)=>i.id!==f.id&&i.x+i.width/2>=f.x&&i.x+i.width/2<=f.x+f.width&&i.y+i.height/2>=f.y&&i.y+i.height/2<=f.y+f.height;
const fullyInside=(f:Item,i:Item)=>i.x>=f.x&&i.y>=f.y&&i.x+i.width<=f.x+f.width&&i.y+i.height<=f.y+f.height;
const visible=(i:Item,c:NativeCoreContext)=>c.visibleIds.has(i.id)&&!i.hidden&&!i.locked&&c.canTransform(i)&&finite(i);
function frameSimple(i:Item|undefined,items:Item[],ctx:NativeCoreContext,onscreen=true):i is Item{
 return !!i&&i.kind==='frame'&&visible(i,ctx)&&!i.groupId&&!i.rotation&&(!onscreen||i.x+i.width>ctx.viewport.left&&i.x<ctx.viewport.right&&i.y+i.height>ctx.viewport.top&&i.y<ctx.viewport.bottom)&&!items.some(other=>other.kind==='frame'&&other.id!==i.id&&overlap(i,other));
}
function contents(f:Item,items:Item[],ctx:NativeCoreContext):Item[]|undefined{
 const children=items.filter(i=>i.kind!=='frame'&&centerInside(f,i)),wanted=new Set([f.id,...children.map(i=>i.id)]);
 if(children.length>249||children.some(i=>!visible(i,ctx)||i.rotation||i.inkMasks?.length||i.stickerInk?.length||i.kind==='instrument'||i.kind==='comment'||i.kind==='cover'))return;
 for(const i of children)if(i.groupId&&items.some(other=>other.groupId===i.groupId&&!wanted.has(other.id)))return;
 for(const i of items)if(i.kind==='connector'){
  const bindings=[i.connectorStartBinding,i.connectorEndBinding].filter(Boolean);if(wanted.has(i.id)&&bindings.some(b=>!wanted.has(b!.itemId))||!wanted.has(i.id)&&bindings.some(b=>wanted.has(b!.itemId)))return;
 }
 return children;
}
function canonical(i:Item):boolean{try{const p=parseDocument(JSON.stringify({version:1,title:'frame',view:{x:0,y:0,zoom:1},items:[i]})).items[0];return !!p&&Object.keys(i).every(k=>i[k as keyof Item]===undefined||(['locked','hidden'].includes(k)&&i[k as keyof Item]===false)||same(i[k as keyof Item],p[k as keyof Item]));}catch{return false;}}
const rect=(i:Item)=>`(${i.x}; ${i.y}), ${i.width}×${i.height}`;
const orderOf=(items:Item[])=>items.flatMap((f,index)=>f.kind==='frame'&&!f.hidden?[{frame:f,key:f.presentationOrder??index}]:[]).sort((a,b)=>a.key-b.key);
export function stageFrameAction(action:FrameAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,isStudent:boolean):NativeCoreStage|string{
 if(isStudent)return 'Управление фреймами помощника пока доступно преподавателю.';
 if(!ctx.stamp||new Set(items.map(i=>i.id)).size!==items.length||selectedIds.length!==1)return 'Выберите один доступный фрейм.';
 const frame=items.find(i=>i.id===selectedIds[0]);if(!frameSimple(frame,items,ctx)||!canonical(frame))return 'Выберите один видимый разблокированный фрейм без поворота, группы или пересечения с другими фреймами.';
 const children=contents(frame,items,ctx);if(!children)return 'Состав фрейма нельзя определить без риска затронуть недоступные или связанные объекты.';
 const noOp=(receipt:string):NativeCoreStage=>({next:items,selectedIds:[frame.id],affected:new Set(),receipt,confirm:false});
 if(action.mode==='select-contents')return {next:items,selectedIds:[frame.id,...children.map(i=>i.id)],affected:new Set(),receipt:children.length?`Фрейм и его содержимое выбраны: ${children.length} объектов внутри.`:'Фрейм выбран, внутри пока нет объектов.',confirm:false};
 if(action.mode==='order'){
  if(action.direction!==-1&&action.direction!==1)return 'Недопустимое направление показа.';
  const deck=orderOf(items);if(deck.some(({frame,key})=>!ctx.visibleIds.has(frame.id)||!Number.isSafeInteger(key)||key<0)||new Set(deck.map(x=>x.key)).size!==deck.length)return 'Порядок показа неоднозначен либо часть фреймов недоступна.';
  const at=deck.findIndex(f=>f.frame.id===frame.id),adjacent=at+action.direction;if(at<0||adjacent<0||adjacent>=deck.length)return noOp('Фрейм уже на краю порядка показа. Без изменений.');
  const a=deck[at],b=deck[adjacent];if(!frameSimple(b.frame,items,ctx,false)||!canonical(b.frame)||!contents(b.frame,items,ctx))return 'Соседний фрейм недоступен для точной перестановки.';
  const next=items.map(i=>i.id===a.frame.id?{...i,presentationOrder:b.key}:i.id===b.frame.id?{...i,presentationOrder:a.key}:i);
  const expected=deck.map(x=>x.frame.id);[expected[at],expected[adjacent]]=[expected[adjacent],expected[at]];
  if(!same(orderOf(next).map(x=>x.frame.id),expected)||next.some(i=>(i.id===a.frame.id||i.id===b.frame.id)&&!canonical(i)))return 'Не удалось однозначно переставить соседние фреймы.';
  return {next,selectedIds:[frame.id],affected:new Set([a.frame.id,b.frame.id]),receipt:`Порядок показа: ${at+1} → ${adjacent+1}. Изменятся только два соседних фрейма; режим показа не откроется.`,confirm:true};
 }
 let nextFrame:Item;
 if(action.mode==='fit'){
  if(!children.length)return noOp('Во фрейме пока нет объектов. Размер не изменён.');
  const x=Math.min(...children.map(i=>i.x)),y=Math.min(...children.map(i=>i.y)),right=Math.max(...children.map(i=>i.x+i.width)),bottom=Math.max(...children.map(i=>i.y+i.height));
  nextFrame={...frame,x:x-48,y:y-72,width:right-x+96,height:bottom-y+120};
 }else if(action.mode==='aspect'){
  const size=({'16:9':[800,450],'4:3':[720,540],A4:[760,538]})[action.ratio];if(!size)return 'Формат фрейма не поддерживается.';
  nextFrame={...frame,x:frame.x+(frame.width-size[0])/2,y:frame.y+(frame.height-size[1])/2,width:size[0],height:size[1]};
 }else return 'Действие не поддерживается.';
 if(same(frame,nextFrame))return noOp('Фрейм уже имеет нужные границы. Без изменений.');
 if(!finite(nextFrame)||!canonical(nextFrame)||items.some(i=>i.kind==='frame'&&i.id!==frame.id&&overlap(i,nextFrame)))return 'Новые границы фрейма недопустимы или пересекают другой фрейм.';
 const next=items.map(i=>i.id===frame.id?nextFrame:i),updatedCtx={...ctx,visibleIds:new Set(assistantContextItems(next,true).map(i=>i.id))},newChildren=contents(nextFrame,next,updatedCtx);
 if(!frameSimple(nextFrame,next,updatedCtx)||!newChildren||!same(children.map(i=>i.id),newChildren.map(i=>i.id))||children.some(i=>!fullyInside(nextFrame,i)))return 'Новые границы захватят, исключат или обрежут объекты; ничего не изменено.';
 return {next,selectedIds:[frame.id],affected:new Set([frame.id]),receipt:`Фрейм ${action.mode==='fit'?'по содержимому':action.ratio}: ${rect(frame)} → ${rect(nextFrame)}. Объектов внутри: ${children.length}; их размеры и позиции не изменятся.`,confirm:true};
}
