import type {Item} from './boardModel';
import {assistantContextItems} from './aiBoardDraftFlow';
export type PresentationNavigation={kind:'next'}|{kind:'previous'}|{kind:'index';index:number}|{kind:'name';name:string};
export type PresentationRequest=PresentationNavigation|{kind:'manual'}|{kind:'clarify'}|null;
export const presentationAssistantHelp='В режиме показа доступны только «Следующий слайд», «Предыдущий слайд», «Покажи слайд 3» и «Покажи фрейм «Название»». Начало и завершение показа — штатными кнопками. Изменения доски и открытие заметок помощником недоступны.';
export function parseBoardPresentationRequest(raw:string):PresentationRequest{
 const s=raw.trim().replace(/^пожалуйста,\s*/iu,'').replace(/[.!?]$/u,'').trim();
 if(/^следующий слайд$/iu.test(s))return {kind:'next'};
 if(/^предыдущий слайд$/iu.test(s))return {kind:'previous'};
 const index=s.match(/^покажи слайд ([1-9]\d{0,3})$/iu);if(index)return {kind:'index',index:Number(index[1])-1};
 const name=s.match(/^покажи фрейм «([^«»\r\n]{1,120})»$/iu);if(name&&name[1].trim()===name[1])return {kind:'name',name:name[1]};
 if(/^(?:начни|заверши|останови|запусти) показ(?: фреймов| с выделенного фрейма)?$/iu.test(s))return {kind:'manual'};
 return /^(?:(?:следующий|предыдущий) слайд|покажи (?:слайд|фрейм)|(?:начни|заверши|останови|запусти) показ)/iu.test(s)?{kind:'clarify'}:null;
}
export type PresentationDeckEntry={id:string;order:number;bounds:{x:number;y:number;width:number;height:number};label:string};
const idOk=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9:_-]{1,80}$/.test(id);
const nested=(a:PresentationDeckEntry,b:PresentationDeckEntry)=>a.bounds.x>=b.bounds.x&&a.bounds.y>=b.bounds.y&&a.bounds.x+a.bounds.width<=b.bounds.x+b.bounds.width&&a.bounds.y+a.bounds.height<=b.bounds.y+b.bounds.height;
export function exactPresentationDeck(items:Item[]):PresentationDeckEntry[]|null{
 if(items.length>10000||new Set(items.map(i=>i.id)).size!==items.length)return null;
 const visible=new Set(assistantContextItems(items,true).map(i=>i.id)),frames:PresentationDeckEntry[]=[];
 for(const [index,i] of items.entries())if(i.kind==='frame'&&!i.hidden){
  const order=i.presentationOrder??index,bounds={x:i.x,y:i.y,width:i.width,height:i.height};
  if(!idOk(i.id)||!visible.has(i.id)||!!i.rotation||!Number.isSafeInteger(order)||![i.x,i.y,i.width,i.height,i.x+i.width,i.y+i.height].every(v=>Number.isFinite(v)&&Math.abs(v)<=100000)||i.width<=0||i.height<=0||typeof i.text!=='undefined'&&typeof i.text!=='string')return null;
  frames.push({id:i.id,order,bounds,label:i.text??''});
 }
 if(!frames.length||frames.length>250||new Set(frames.map(f=>f.order)).size!==frames.length||frames.some((a,i)=>frames.some((b,j)=>i!==j&&nested(a,b))))return null;
 return frames.sort((a,b)=>a.order-b.order);
}
export function resolvePresentationNavigation(action:PresentationNavigation,deck:PresentationDeckEntry[],activeIndex:number,activeId:string|null):{index:number;id:string;bounds:PresentationDeckEntry['bounds']}|string{
 if(!Number.isInteger(activeIndex)||activeIndex<0||activeIndex>=deck.length||deck[activeIndex]?.id!==activeId)return 'Текущий слайд изменился; воспользуйтесь штатной навигацией.';
 let index:number;
 if(action.kind==='next')index=activeIndex+1;else if(action.kind==='previous')index=activeIndex-1;else if(action.kind==='index')index=action.index;else if(action.kind==='name'){
  const matches=deck.map((f,i)=>f.label===action.name?i:-1).filter(i=>i>=0);if(matches.length!==1)return 'Не найден единственный доступный фрейм с таким точным названием.';index=matches[0];
 }else return presentationAssistantHelp;
 if(!Number.isInteger(index)||index<0||index>=deck.length)return 'Такого слайда в доступной последовательности нет. Переход через край отключён.';
 if(index===activeIndex)return 'Этот слайд уже открыт.';
 return {index,id:deck[index].id,bounds:deck[index].bounds};
}
/** Keep the temporary palette inside the logical visible viewport, including
 * a mobile keyboard. No workspace reservation or camera mutation. */
export function presentationAssistantPlacement(workspace:{left:number;top:number;right:number;bottom:number},visual:{left:number;top:number;width:number;height:number},layoutHeight:number):{right:number;bottom:number;width:number;maxHeight:number}|null{
 if(![...Object.values(workspace),...Object.values(visual),layoutHeight].every(Number.isFinite)||visual.width<=0||visual.height<=0)return null;
 const left=Math.max(workspace.left,visual.left),top=Math.max(workspace.top,visual.top),right=Math.min(workspace.right,visual.left+visual.width),bottom=Math.min(workspace.bottom,visual.top+visual.height),w=right-left,h=bottom-top;
 if(w<40||h<40)return null;
 const pad=Math.min(10,(w-32)/2),gap=Math.min(layoutHeight-(visual.top+visual.height)>70?8:76,Math.max(4,h-112));
 return {right:workspace.right-right+pad,bottom:workspace.bottom-bottom+gap,width:Math.min(310,w-2*pad),maxHeight:Math.max(1,h-gap-4)};
}
