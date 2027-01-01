import type {Item} from './boardModel';
import type {BoardAgentAction,BoardAgentPlan} from './aiBoardAgentPlan';

export type ActionContextEvidence={scope:string;generation:number;items:readonly Item[];selectedIds:readonly string[];visibleIds:ReadonlySet<string>;renderedIds:ReadonlySet<string>;viewport:{left:number;top:number;right:number;bottom:number};actorId:string;isStudent:boolean;canTransform:(item:Item)=>boolean;safe:boolean};
export type ContextReceipt=Readonly<{token:object}>;
const receipts=new WeakMap<object,{scope:string;generation:number;document:readonly Item[];actorId:string;isStudent:boolean;id:string;fingerprint:string;viewport:string;issued:number;expires:number}>();
const kinds=new Set<Item['kind']>(['text','sticky','shape']);
const canonicalId=/^[A-Za-z0-9:_-]{1,80}$/;
function itemFor(e:ActionContextEvidence):Item|undefined{
 if(!e.safe||!e.scope||!e.actorId||!Number.isSafeInteger(e.generation)||e.selectedIds.length!==1||!canonicalId.test(e.selectedIds[0])||new Set(e.items.map(i=>i.id)).size!==e.items.length)return;
 const item=e.items.find(i=>i.id===e.selectedIds[0]),v=e.viewport;
 if(!item||!kinds.has(item.kind)||item.hidden||item.locked||item.groupId||item.stickerInk?.length||!e.visibleIds.has(item.id)||!e.renderedIds.has(item.id)||!e.canTransform(item)||e.isStudent&&item.createdBy!==e.actorId||!Object.values(v).every(Number.isFinite)||v.left>=v.right||v.top>=v.bottom)return;
 if(![item.x,item.y,item.width,item.height,item.rotation??0].every(Number.isFinite)||item.width<=0||item.height<=0)return;
 const a=(item.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(a))*item.width+Math.abs(Math.sin(a))*item.height,h=Math.abs(Math.cos(a))*item.height+Math.abs(Math.sin(a))*item.width,x=item.x+(item.width-w)/2,y=item.y+(item.height-h)/2;
 if(x+w<=v.left||x>=v.right||y+h<=v.top||y>=v.bottom)return;
 if(e.items.some(i=>i.kind==='connector'&&(i.connectorStartBinding?.itemId===item.id||i.connectorEndBinding?.itemId===item.id)||i.kind==='frame'&&item.x+item.width/2>=i.x&&item.x+item.width/2<=i.x+i.width&&item.y+item.height/2>=i.y&&item.y+item.height/2<=i.y+i.height))return;
 return item;
}
export function makeActionContextReceipt(e:ActionContextEvidence,now=Date.now()):ContextReceipt|null{
 const item=itemFor(e);if(!item||!Number.isFinite(now))return null;
 const receipt=Object.freeze({token:Object.freeze({})});receipts.set(receipt.token,{scope:e.scope,generation:e.generation,document:e.items,actorId:e.actorId,isStudent:e.isStudent,id:item.id,fingerprint:JSON.stringify(item),viewport:JSON.stringify(e.viewport),issued:now,expires:now+120000});return receipt;
}
export function validateActionContextReceipt(receipt:ContextReceipt|null|undefined,e:ActionContextEvidence,now=Date.now()):boolean{
 const saved=receipt&&receipts.get(receipt.token),item=itemFor(e);if(!saved)return false;
 const valid=!!item&&Number.isFinite(now)&&now>=saved.issued&&now<saved.expires&&e.items===saved.document&&e.actorId===saved.actorId&&e.isStudent===saved.isStudent&&e.scope===saved.scope&&e.generation===saved.generation&&item.id===saved.id&&JSON.stringify(item)===saved.fingerprint&&JSON.stringify(e.viewport)===saved.viewport;
 if(!valid)receipts.delete(receipt!.token);return valid;
}
export function discardActionContextReceipt(receipt:ContextReceipt|null|undefined){if(receipt)receipts.delete(receipt.token);}
export type ContextParse={kind:'action';action:BoardAgentAction;description:string}|{kind:'clarify';message:string}|null;
const colorNames:Record<string,string>={красным:'#ff0000',синим:'#0000ff',зелёным:'#008000',зеленым:'#008000',белым:'#ffffff',чёрным:'#000000',черным:'#000000',жёлтым:'#ffff00',желтым:'#ffff00',серым:'#808080',голубым:'#00bfff',оранжевым:'#ffa500',фиолетовым:'#800080',розовым:'#ffc0cb',коричневым:'#a52a2a'};
const clarify=():ContextParse=>({kind:'clarify',message:'Для контекстной команды сначала точно выделите один видимый объект. Доступны «Сделай его красным», «Покрась этот объект в #008000», «Перемести его в точку (120; 80)», «Увеличь его на 20%» (или уменьши), «Теперь сделай его жирным». Не выполняю неоднозначные или разрушительные команды по местоимению.'});
export function parseContextualBoardAction(prompt:string):ContextParse{
 const raw=prompt.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 const s=raw.replace(/^теперь\s+/iu,'');
 const action=(a:BoardAgentAction,description:string):ContextParse=>({kind:'action',action:a,description});
 const color=s.match(/^сделай (?:его|этот объект) ([а-яё]+)$/iu)??s.match(/^покрась (?:его|этот объект) в (#[0-9a-f]{6})$/iu);if(color){const key=color[1].toLowerCase(),hex=key.startsWith('#')?key:Object.prototype.hasOwnProperty.call(colorNames,key)?colorNames[key]:undefined;if(hex)return action({kind:'style',target:'selected',patch:{color:hex}},`цвет ${hex}`);if(key==='жирным')return action({kind:'style',target:'selected-text',patch:{fontWeight:'bold'}},'жирный текст');return clarify();}
 const position=s.match(/^перемести (?:его|этот объект) в точку \(\s*([+-]?\d{1,6}(?:[.,]\d{1,2})?)\s*;\s*([+-]?\d{1,6}(?:[.,]\d{1,2})?)\s*\)$/iu);if(position){const [x,y]=position.slice(1).map(v=>Number(v.replace(',','.')));return [x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=100000)?action({kind:'position',x,y},`левый верхний угол (${x}; ${y})`):clarify();}
 const resize=s.match(/^(увеличь|уменьши) (?:его|этот объект) на (\d{1,3})\s*%$/iu);if(resize){const percent=Number(resize[2]),increase=resize[1].toLowerCase()==='увеличь';return percent>=1&&percent<=(increase?300:90)?action({kind:'board-command',command:{kind:'resize',query:'выделенное',direction:increase?'larger':'smaller',percent},selectedTarget:true},`${increase?'увеличение':'уменьшение'} на ${percent}%`):clarify();}
 // Only action-like pronoun requests are reserved; literal creation and quoted text stay data.
 if(/^(?:теперь\s+)?(?:сделай|покрась|перекрась|перемести|сдвинь|увеличь|уменьши|удали|заблокируй|скрой|копируй|скопируй|дублируй|разгруппируй|поверни|переименуй|убери|сними|не\s+(?:удаляй|трогай|перемещай|крась|меняй))\s+(?:его|её|ее|их|этот объект|эту|эти|тот объект)(?=$|\s|[,.;!?])/iu.test(raw)||/^(?:ещ[её]\s+на|теперь\s+(?:[а-яё]+ым|[а-яё]+им))(?=$|\s|[,.;!?])/iu.test(raw))return clarify();
 return null;
}
export function resolveContextualBoardAction(request:NonNullable<ContextParse>,receipt:ContextReceipt|null|undefined,e:ActionContextEvidence,now=Date.now()):{plan:BoardAgentPlan;targetId:string;description:string}|string{
 if(request.kind==='clarify')return request.message;if(!validateActionContextReceipt(receipt,e,now))return 'Предыдущее точное выделение отсутствует или устарело. Выделите один нужный видимый объект заново; ничего не изменено.';
 const typed=request.action;if(typed.kind!=='style'&&typed.kind!=='position'&&!(typed.kind==='board-command'&&typed.selectedTarget===true&&typed.command.kind==='resize'&&['larger','smaller'].includes(typed.command.direction)))return 'Контекстное действие не поддерживается.';
 const item=itemFor(e)!;if(request.action.kind==='style'&&request.action.target==='selected-text'&&item.kind!=='text')return 'Жирное начертание доступно только текстовому объекту.';
 return {plan:{actions:[request.action],summary:[request.description],needsConfirmation:true},targetId:item.id,description:`${item.kind==='text'?'Текст':item.kind==='sticky'?'Заметка':'Фигура'}, ID ${item.id}: ${request.description}`};
}
