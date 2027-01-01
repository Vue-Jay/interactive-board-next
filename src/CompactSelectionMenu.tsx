import {useLayoutEffect,useRef,type ReactNode,type RefObject} from "react";
import {createPortal} from "react-dom";

type Bounds={left:number;top:number;right:number;bottom:number};
export function compactSelectionMenuPlacement(board:Bounds,anchor:Bounds,strip:Bounds,visual:Bounds,desiredWidth:number,desiredHeight:number,railRight:boolean,topObstacle?:Bounds){
  const left=Math.max(board.left+(railRight?8:72),visual.left+8),right=Math.min(board.right-(railRight?72:8),visual.right-8);
  let top=Math.max(board.top+8,visual.top+8);const bottom=Math.min(board.bottom-8,visual.bottom-8);
  if(right-left<44||bottom-top<44)return null;
  const visible={left:Math.max(anchor.left,strip.left,board.left,visual.left),top:Math.max(anchor.top,strip.top,board.top,visual.top),right:Math.min(anchor.right,strip.right,board.right,visual.right),bottom:Math.min(anchor.bottom,strip.bottom,board.bottom,visual.bottom)};
  if(visible.left>=visible.right||visible.top>=visible.bottom)return null;
  const width=Math.min(desiredWidth,right-left),x=Math.max(left,Math.min(right-width,visible.left)),gap=8;
  // Native mobile undo/redo sits above the board stacking context. Keep
  // the popup header/close button below it only when their x ranges overlap.
  if(topObstacle&&topObstacle.left<x+width&&topObstacle.right>x&&topObstacle.bottom>top&&topObstacle.top<top+64)top=Math.max(top,topObstacle.bottom+4);
  if(bottom-top<44)return null;
  const above=Math.max(0,visible.top-gap-top),below=Math.max(0,bottom-visible.bottom-gap);
  const useAbove=above>=desiredHeight||above>=below;
  const room=useAbove?above:below;
  const fallback=room<72,maxHeight=Math.floor(fallback?bottom-top:room),height=Math.min(desiredHeight,maxHeight);
  const y=Math.max(top,Math.min(bottom-height,fallback?top:useAbove?visible.top-gap-height:visible.bottom+gap));
  return {left:x-board.left,top:y-board.top,width,maxHeight};
}
type Props={compact:boolean;open:boolean;owner:string;host:RefObject<HTMLElement|null>;anchor:RefObject<HTMLElement|null>;railRight:boolean;className:string;tag?:"div"|"span";close:()=>void;children:ReactNode};
export default function CompactSelectionMenu({compact,open,owner,host,anchor,railRight,className,tag="div",close,children}:Props){
  const ref=useRef<HTMLElement|null>(null);
  const closeRef=useRef(close);closeRef.current=close;
  useLayoutEffect(()=>{
    if(!compact||!open||!host.current||!anchor.current||!ref.current)return;
    const board=host.current,button=anchor.current,menu=ref.current,strip=button.closest(".selection-toolbar-screen"),undo=board.closest(".workspace")?.querySelector<HTMLElement>(".mobile-undo-redo");
    let frame=0;
    const update=()=>{
      if(!board.isConnected||!button.isConnected||!menu.isConnected){closeRef.current();return;}
      const br=board.getBoundingClientRect(),ar=button.getBoundingClientRect(),sr=strip?.getBoundingClientRect(),v=window.visualViewport;
      if(!sr){closeRef.current();return;}
      const visual={left:v?.offsetLeft??0,top:v?.offsetTop??0,right:(v?.offsetLeft??0)+(v?.width??window.innerWidth),bottom:(v?.offsetTop??0)+(v?.height??window.innerHeight)};
      const preferred=className==="object-color-popover"?124:246,body=menu.querySelector<HTMLElement>(".compact-selection-menu-body");
      if(ar.right<=br.left||ar.left>=br.right||ar.bottom<=br.top||ar.top>=br.bottom){closeRef.current();return;}
      const undoRect=undo?.getClientRects().length?undo.getBoundingClientRect():undefined;
      const widthProbe=compactSelectionMenuPlacement(br,ar,sr,visual,preferred,72,railRight,undoRect);
      if(!widthProbe){closeRef.current();return;}menu.style.width=widthProbe.width+"px";
      const header=menu.querySelector<HTMLElement>("header");
      const natural=(body?.scrollHeight??0)+(header?.offsetHeight??0)+4;
      const placement=compactSelectionMenuPlacement(br,ar,sr,visual,preferred,Math.max(72,natural),railRight,undoRect);
      if(!placement){closeRef.current();return;}
      Object.assign(menu.style,{left:placement.left+"px",top:placement.top+"px",width:placement.width+"px",maxHeight:placement.maxHeight+"px",visibility:"visible"});
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update)};
    const escape=(event:KeyboardEvent)=>{if(event.key!=="Escape"||event.isComposing)return;event.preventDefault();event.stopPropagation();closeRef.current();button.focus({preventScroll:true});};
    update();
    const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(schedule);
    observer?.observe(board);observer?.observe(button);if(strip)observer?.observe(strip);if(undo)observer?.observe(undo);
    strip?.addEventListener("scroll",schedule);window.addEventListener("resize",schedule);window.visualViewport?.addEventListener("resize",schedule);window.visualViewport?.addEventListener("scroll",schedule);
    document.addEventListener("keydown",escape,true);
    return()=>{cancelAnimationFrame(frame);observer?.disconnect();strip?.removeEventListener("scroll",schedule);window.removeEventListener("resize",schedule);window.visualViewport?.removeEventListener("resize",schedule);window.visualViewport?.removeEventListener("scroll",schedule);document.removeEventListener("keydown",escape,true)};
  },[compact,open,host,anchor,railRight,className]);
  const Tag=tag;
  if(!compact)return <Tag className={className}>{children}</Tag>;
  if(!open||!host.current)return null;
  return createPortal(<section ref={element=>{ref.current=element}} className="compact-selection-menu-portal" data-menu-owner={owner} style={{visibility:"hidden"}} aria-label={className==="object-color-popover"?"Цвет объекта":"Действия объекта"} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
    <header><strong>{className==="object-color-popover"?"Цвет":"Действия объекта"}</strong><button type="button" aria-label="Закрыть меню объекта" onClick={()=>{close();anchor.current?.focus({preventScroll:true})}}>×</button></header>
    <Tag className={className+" compact-selection-menu-body"}>{children}</Tag>
  </section>,host.current);
}
