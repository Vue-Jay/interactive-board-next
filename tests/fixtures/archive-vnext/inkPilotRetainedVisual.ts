/** Immutable local geometry, in the same pivot and opacity as legacy Ink.
 * Never give retained strokes a data-ink-id or attach an input handler.
 */
type RetainedBody={id:string;kind:string;x:number;y:number;width:number;height:number;
  rotation?:number;color?:string;weight?:number;points?:readonly {x:number;y:number}[]};
const NS="http://www.w3.org/2000/svg";
export function renderRetainedPilotInk(item:RetainedBody,doc:Document):SVGGElement{
  const points=item.points,weight=item.weight,angle=item.rotation??0;
  if((item.kind!=="pen"&&item.kind!=="marker")||!points?.length||points.length>500000||
    typeof weight!=="number"||!Number.isFinite(weight)||weight<=0||weight>100||
    typeof item.color!=="string"||!/^#[0-9a-f]{6}$/i.test(item.color)||
    ![item.x,item.y,item.width,item.height,angle].every(Number.isFinite)||item.width<=0||item.height<=0||
    points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))throw Error("pilot_invalid_retained_ink");
  const g=doc.createElementNS(NS,"g");
  g.setAttribute("data-board-pilot-object",item.id);
  g.setAttribute("data-retained-ink",item.kind);
  g.setAttribute("pointer-events","none");
  g.setAttribute("transform",`translate(${item.x} ${item.y}) rotate(${angle} ${item.width/2} ${item.height/2})`);
  g.setAttribute("opacity",item.kind==="marker"?"0.32":"1");
  if(points.length===1){
    const dot=doc.createElementNS(NS,"circle");
    dot.setAttribute("cx",String(points[0].x));dot.setAttribute("cy",String(points[0].y));
    dot.setAttribute("r",String(weight/2));dot.setAttribute("fill",item.color);g.appendChild(dot);
  }else{
    const line=doc.createElementNS(NS,"polyline");
    line.setAttribute("points",points.map(p=>`${p.x},${p.y}`).join(" "));
    line.setAttribute("fill","none");line.setAttribute("stroke",item.color);
    line.setAttribute("stroke-width",String(weight));line.setAttribute("stroke-linecap","round");
    line.setAttribute("stroke-linejoin","round");g.appendChild(line);
  }
  return g;
}
