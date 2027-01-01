import {DEFAULT_BOARD_BACKGROUND,normalizeBoardBackground,parseDocument,type BoardBackground,type Item} from './boardModel';
import type {NativeCoreContext,NativeCoreStage} from './aiBoardNativeCore';
export type RichTextAction={kind:'rich-text';field:'textDecoration';value:'none'|'underline'}|{kind:'rich-text';field:'textList';value:'none'|'bullet'|'number'}|{kind:'rich-text';field:'lineHeight';value:number};
export type BackgroundAction={kind:'background-action';scope:'personal'|'shared';patch:Partial<BoardBackground>;reset?:boolean};
export type StyleBackgroundRequest={kind:'action';action:RichTextAction|BackgroundAction}|{kind:'clarify';message:string}|null;
const heights=[1,1.2,1.45,1.75,2];
export function parseBoardStyleBackgroundRequest(raw:string):StyleBackgroundRequest{
 const s=raw.trim().replace(/[.!]$/u,'').trim();
 const text=(action:RichTextAction):StyleBackgroundRequest=>({kind:'action',action});
 if(/^подчеркни выделенный текст$/iu.test(s))return text({kind:'rich-text',field:'textDecoration',value:'underline'});
 if(/^убери подч[её]ркивание выделенного текста$/iu.test(s))return text({kind:'rich-text',field:'textDecoration',value:'none'});
 if(/^сделай выделенный текст маркированным списком$/iu.test(s))return text({kind:'rich-text',field:'textList',value:'bullet'});
 if(/^сделай выделенный текст нумерованным списком$/iu.test(s))return text({kind:'rich-text',field:'textList',value:'number'});
 if(/^убери оформление списка выделенного текста$/iu.test(s))return text({kind:'rich-text',field:'textList',value:'none'});
 const h=s.match(/^установи межстрочный интервал выделенного текста\s+(\d(?:[.,]\d{1,2})?)$/iu);if(h){const value=Number(h[1].replace(',','.'));if(heights.includes(value))return text({kind:'rich-text',field:'lineHeight',value});}
 const masked=s.replace(/«[^»]*»|"[^"]*"|„[^“]*“/gu,' ');
 if(/^(?:подчеркни|зачеркни|убери подч[её]ркивание|убери оформление списка|установи межстрочный интервал|сделай выделенный текст.*списк)/iu.test(s)||/^(?:выполни по шагам|сделай по шагам|выполни план)/iu.test(s)&&/(?:[;:]|(?:затем|потом)\s+)\s*(?:подчеркни|зачеркни|убери подч[её]ркивание|убери оформление списка|установи межстрочный интервал|сделай выделенный текст.*списк)/iu.test(masked))return {kind:'clarify',message:'Выделите один текст. Доступны подчёркивание, маркированный/нумерованный список и интервалы 1; 1,2; 1,45; 1,75; 2. Зачёркивание не поддерживается.'};
 const scope=(v:string):'personal'|'shared'=>v.toLocaleLowerCase().startsWith('личн')?'personal':'shared';
 const bg=(v:string,patch:Partial<BoardBackground>,reset=false):StyleBackgroundRequest=>({kind:'action',action:{kind:'background-action',scope:scope(v),patch,...(reset?{reset:true}:{})}});
 const mode=s.match(/^установи (личный|общий) фон доски (в клетку|в точки|чистый)$/iu);if(mode)return bg(mode[1],{mode:mode[2].toLocaleLowerCase()==='в клетку'?'grid':mode[2].toLocaleLowerCase()==='в точки'?'dots':'plain'});
 const color=s.match(/^установи цвет (личного|общего) фона\s+(#[0-9a-f]{6})$/iu);if(color)return bg(color[1],{color:color[2].toLowerCase()});
 const opacity=s.match(/^установи непрозрачность (личного|общего) фона\s+(\d{1,3})\s*%$/iu);if(opacity){const value=Number(opacity[2]);if(value>=0&&value<=100&&value%5===0)return bg(opacity[1],{opacity:value});}
 const reset=s.match(/^сбрось (личный|общий) фон$/iu);if(reset)return bg(reset[1],{...DEFAULT_BOARD_BACKGROUND},true);
 if(/^(?:сделай|разреши|установи|измени|поменяй|сбрось)/iu.test(s)&&/фон/iu.test(masked)||/^(?:выполни по шагам|сделай по шагам|выполни план)/iu.test(s)&&/(?:[;:]|(?:затем|потом)\s+)\s*(?:установи|измени|сбрось).*фон/iu.test(masked))return {kind:'clarify',message:'Укажите личный или общий фон отдельно: в клетку / в точки / чистый, цвет #RRGGBB, непрозрачность 0–100% с шагом 5 или сброс. Режим общего/личного фона меняется только штатным меню.'};
 return null;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const defaults={textAlign:'left',fontWeight:'normal',fontStyle:'normal',textDecoration:'none',textList:'none',lineHeight:1.45} as const;
export function stageRichText(action:RichTextAction,items:Item[],selectedIds:string[],ctx:NativeCoreContext,isStudent:boolean,actorId:string):NativeCoreStage|string{
 if(!ctx.stamp||!actorId||new Set(items.map(i=>i.id)).size!==items.length)return 'Состояние текста неоднозначно.';
 const item=selectedIds.length===1?items.find(i=>i.id===selectedIds[0]):undefined;const visible=item&&(()=>{const a=(item.rotation??0)*Math.PI/180,w=Math.abs(Math.cos(a))*item.width+Math.abs(Math.sin(a))*item.height,h=Math.abs(Math.sin(a))*item.width+Math.abs(Math.cos(a))*item.height,x=item.x+(item.width-w)/2,y=item.y+(item.height-h)/2;return x+w>ctx.viewport.left&&x<ctx.viewport.right&&y+h>ctx.viewport.top&&y<ctx.viewport.bottom;})();if(!item||item.kind!=='text'||![item.x,item.y,item.width,item.height,item.rotation??0].every(Number.isFinite)||item.width<=0||item.height<=0||item.hidden||item.locked||!ctx.visibleIds.has(item.id)||!ctx.canTransform(item)||isStudent&&item.createdBy!==actorId||!visible)return 'Выберите один доступный видимый текст; чужой текст ученику недоступен для оформления.';
 if(action.field==='textDecoration'&&!['none','underline'].includes(action.value)||action.field==='textList'&&!['none','bullet','number'].includes(action.value)||action.field==='lineHeight'&&!heights.includes(action.value)||!['textDecoration','textList','lineHeight'].includes(action.field))return 'Этот точный стиль не поддерживается.';
 if((item[action.field]??defaults[action.field])===action.value)return {next:items,selectedIds:[item.id],affected:new Set(),receipt:'Текст уже имеет указанное оформление. Без изменений.',confirm:false};
 const next={...item,...Object.fromEntries(Object.entries(defaults).filter(([k])=>item[k as keyof Item]===undefined)),[action.field]:action.value} as Item;
 let parsed:Item;try{parsed=parseDocument(JSON.stringify({version:1,title:'style',view:{x:0,y:0,zoom:1},items:[next]})).items[0];}catch{return 'Текст не прошёл точную проверку.';}
 if(!parsed||Object.keys(next).some(k=>next[k as keyof Item]!==undefined&&!(['hidden','locked'].includes(k)&&next[k as keyof Item]===false)&&!same(next[k as keyof Item],parsed[k as keyof Item])))return 'Оформление могло бы изменить другие свойства; ничего не изменено.';
 return {next:items.map(i=>i.id===item.id?next:i),selectedIds:[item.id],affected:new Set([item.id]),receipt:'Оформление выбранного текста изменено. Сам текст, строки и геометрия сохранены.',confirm:false};
}
export type BackgroundState={common:BoardBackground;personal:BoardBackground|null;shared:boolean};
export type BackgroundContext={state:BackgroundState;stamp:string;canEdit:boolean;canManageBoard:boolean};
export type BackgroundPrepared={scope:'personal'|'shared';before:BackgroundState;after:BackgroundState;patch:Partial<BoardBackground>;stamp:string;changed:boolean;receipt:string;confirm:boolean};
const canonicalBackground=(b:BoardBackground)=>same(b,normalizeBoardBackground(b));
export function prepareBoardBackgroundAction(action:BackgroundAction,ctx:BackgroundContext):BackgroundPrepared|string{
 if(!ctx.canEdit||!ctx.stamp||!canonicalBackground(ctx.state.common)||ctx.state.personal&&!canonicalBackground(ctx.state.personal))return 'Состояние фона недоступно.';
 if(action.scope==='personal'&&ctx.state.shared)return 'Сейчас фон общий. Личный фон доступен только в личном режиме; режим не будет автоматически изменён.';
 if(action.scope==='shared'&&(!ctx.state.shared||!ctx.canManageBoard))return 'Общий фон доступен только владельцу в общем режиме. Ничего не изменено.';
 if(!['personal','shared'].includes(action.scope)||!action.patch||typeof action.patch!=='object'||Array.isArray(action.patch))return 'Недопустимый фон.';
 const keys=Object.keys(action.patch);if(action.reset?!same(action.patch,DEFAULT_BOARD_BACKGROUND):keys.length!==1||keys.some(k=>!['mode','color','opacity'].includes(k)))return 'Укажите один точный параметр либо явный сброс.';
 const {mode,color,opacity}=action.patch;if(keys.includes('mode')&&!['dots','grid','plain'].includes(mode!)||keys.includes('color')&&(typeof color!=='string'||!/^#[0-9a-f]{6}$/.test(color))||keys.includes('opacity')&&(!Number.isInteger(opacity)||opacity!<0||opacity!>100||opacity!%5!==0))return 'Недопустимый цвет, режим или непрозрачность.';
 const before=structuredClone(ctx.state),base=action.scope==='shared'?before.common:before.personal??before.common,result={...base,...action.patch};if(!canonicalBackground(result))return 'Неподдерживаемый фон.';
 const changed=!same(base,result),after=changed?(action.scope==='shared'?{...before,common:result}:{...before,personal:result}):before;
 const label=action.scope==='shared'?'Общий фон для всех участников':'Личный фон только для текущего пользователя';
 return {scope:action.scope,before,after,patch:{...action.patch},stamp:ctx.stamp,changed,receipt:changed?`${label}: ${base.mode}, ${base.color}, ${base.opacity}% → ${result.mode}, ${result.color}, ${result.opacity}%. Режим совместного доступа не меняется.`:`${label} уже соответствует запросу. Без изменений.`,confirm:changed&&action.scope==='shared'};
}
export function validateBoardBackgroundAction(p:BackgroundPrepared,c:BackgroundContext,confirmed:boolean):boolean{return c.canEdit&&p.stamp===c.stamp&&same(p.before,c.state)&&(!p.confirm||confirmed)&&(p.scope==='personal'&&!c.state.shared||p.scope==='shared'&&c.state.shared&&c.canManageBoard);}
