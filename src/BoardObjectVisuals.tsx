import { memo } from "react";
import type {Item,ShapeType,StickerInk} from "./boardModel";
import {stickerInkSvgGeometry} from "./stickerInk";

export function Shape({ type = "rectangle", color = "#6064d4" }: { type?: ShapeType; color?: string }) {
  const paths: Partial<Record<ShapeType,string>> = {
    triangle:"M50 5 L96 95 L4 95 Z", rightTriangle:"M6 5 L6 95 L96 95 Z",
    diamond:"M50 4 L96 50 L50 96 L4 50 Z", parallelogram:"M24 5 L96 5 L76 95 L4 95 Z",
    trapezoid:"M24 5 L76 5 L96 95 L4 95 Z", pentagon:"M50 4 L96 38 L78 95 L22 95 L4 38 Z",
    hexagon:"M25 5 L75 5 L97 50 L75 95 L25 95 L3 50 Z",
    star:"M50 5 L61 36 L94 37 L68 57 L77 91 L50 72 L23 91 L32 57 L6 37 L39 36 Z",
    arrow:"M5 36 L65 36 L65 16 L96 50 L65 84 L65 64 L5 64 Z"
  };
  if(type==="ellipse" || type==="circle") return <svg className="shape-vector school-shape" viewBox="0 0 100 100" preserveAspectRatio={type==="circle"?"xMidYMid meet":"none"}><ellipse cx="50" cy="50" rx="46" ry="46" fill="none" stroke={color} strokeWidth="3"/></svg>;
  if(type==="rectangle" || type==="square" || type==="rounded") return <svg className="shape-vector school-shape" viewBox="0 0 100 100" preserveAspectRatio={type==="square"?"xMidYMid meet":"none"}><rect x="4" y="4" width="92" height="92" rx={type==="rounded"?8:0} fill="none" stroke={color} strokeWidth="3"/></svg>;
  return <svg className="shape-vector school-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={paths[type] ?? paths.triangle} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round"/></svg>;
}

export function BoardTextDisplay({item}:{item:Item}){
  return (
    <div className={`text-display text-list-${item.textList??"none"}`} style={{ fontSize: item.fontSize ?? 20, color:item.kind==="text"?(item.color??"#202124"):undefined, lineHeight:item.lineHeight??1.45, textAlign: item.textAlign ?? "left", fontWeight: item.fontWeight ?? "normal", fontStyle: item.fontStyle ?? "normal", textDecoration: item.textDecoration ?? "none" }}>
                      {item.text ? ((item.textList??"none")==="none"?item.text:item.text.split("\n").map((line,lineIndex)=><div className="text-list-line" key={lineIndex}><span className="text-list-marker">{item.textList==="bullet"?"•":`${lineIndex+1}.`}</span><span>{line||" "}</span></div>)) : <span className="text-placeholder">Двойной щелчок — ввод текста</span>}
                    </div>
  );
}


/** Identical non-interactive text and label visuals in both board renderers. */
export function BoardStickyText({item}:{item:Item}){
  return item.text?<div className="text-display" style={{fontSize:item.fontSize??20,lineHeight:item.lineHeight??1.45,textAlign:item.textAlign??"left",fontWeight:item.fontWeight??"normal",fontStyle:item.fontStyle??"normal",textDecoration:item.textDecoration??"none"}}>{item.text}</div>:null;
}
export function BoardFrameTitle({item}:{item:Item}){
  return <div className="frame-title">{item.text || "Без названия"}</div>;
}


/** Each immutable attached line only updates when its own ink or card
 * dimensions change, not whenever unrelated board ink or the live tail moves. */
const StickerInkLine=memo(function StickerInkLine({ink,width,height}:{ink:StickerInk;width:number;height:number}){
  const geometry=stickerInkSvgGeometry(width,height,ink);
  return <g data-sticker-ink={ink.id} opacity={ink.kind==="marker"?.32:1}>
    {geometry.kind==="dot"?<circle cx={geometry.cx} cy={geometry.cy} r={geometry.weight/2} fill={ink.color}/>:
      <polyline points={geometry.points} fill="none" stroke={ink.color} strokeWidth={geometry.weight} strokeLinecap="round" strokeLinejoin="round"/>}
  </g>;
});

/** Sticker paths stay in local normalized geometry; movement, rotation and
 * camera zoom are owned by the enclosing board object, never this SVG. */
export const BoardStickerInk=memo(function BoardStickerInk({item}:{item:Item}){
  return <svg className="sticker-ink-layer" viewBox={`0 0 ${item.width} ${item.height}`} aria-hidden="true"
    style={{position:"absolute",inset:0,width:"100%",height:"100%",overflow:"visible",pointerEvents:"none"}}>
    {(item.stickerInk??[]).map(ink=><StickerInkLine key={ink.id} ink={ink} width={item.width} height={item.height}/>)}
  </svg>;
},(previous,next)=>previous.item.width===next.item.width&&previous.item.height===next.item.height&&
  previous.item.stickerInk===next.item.stickerInk);
