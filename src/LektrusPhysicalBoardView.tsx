import type {PhysicalPreviews} from "./inkPhysicalPreview";
import {useLayoutEffect,useRef,useState,type PointerEvent as PE} from "react";
import type {Item} from "./boardModel";
import LektrusMechanicsView,{mechanicsSvgPoint} from "./LektrusMechanicsView";
import LektrusOpticsView,{opticsSvgPoint} from "./LektrusOpticsView";
import LektrusCircuitView,{circuitSvgCoords} from "./LektrusCircuitView";
import LektrusPhysicsCanvasEditorAction from "./LektrusPhysicsCanvasEditorAction";
import {movePhysicalPart,physicalPartPivot,type PhysicalTarget} from "./lektrusPhysicalBoardMove";

type Point={x:number;y:number};
type Props={item:Item;physicalPreviews?:PhysicalPreviews;editable:boolean;onOpenEditor?:()=>void;
  onMoveEnd?:(target:PhysicalTarget,position:Point)=>void;
  onMovePreview?:(target:PhysicalTarget,position:Point)=>void};
type Gesture={id:number;generation?:number;target:PhysicalTarget;from:Point;origin:Point;last:Point;lastPublish:number};
const isTarget=(v:PhysicalTarget|null):v is PhysicalTarget=>v!==null;
/** The same school-object SVG is used in the fullscreen editor and on the
 * board. Existing diagrams stay viewable, even without editing permissions. */
export default function LektrusPhysicalBoardView({item,physicalPreviews,editable,onOpenEditor,onMoveEnd,onMovePreview}:Props){
  const [selection,setSelection]=useState<PhysicalTarget|null>(null);
  const [preview,setPreview]=useState<Item|null>(null);
  const drag=useRef<Gesture|null>(null);
  const previewRef=useRef<Item|null>(null);
  const [remote,setRemote]=useState<{base:Item;shown:Item}|null>(null);
  useLayoutEffect(()=>{
    if(!physicalPreviews||item.hidden||item.locked)return;
    let raf=0,timeout=0,last:Point|undefined,part:PhysicalTarget|undefined;
    const reset=()=>{
      cancelAnimationFrame(raf);clearTimeout(timeout);
      last=part=undefined;setRemote(null);
    };
    const stop=physicalPreviews.subscribe(item.id,sample=>{
      if(!sample||!sample.position||drag.current){reset();return}
      const target={kind:sample.kind,id:sample.part};
      const start=part?.kind===target.kind&&part.id===target.id&&last?last:physicalPartPivot(item,target);
      if(!start)return;
      const [x,y]=sample.position,begin=performance.now();
      cancelAnimationFrame(raf);clearTimeout(timeout);
      part=target;
      const paint=(time:number)=>{
        if(drag.current||physicalPreviews.generation(item.id)!==sample.generation){reset();return}
        const t=Math.max(0,Math.min(1,(time-begin)/50));
        last={x:start.x+(x-start.x)*t,y:start.y+(y-start.y)*t};
        setRemote({base:item,shown:movePhysicalPart(item,target,last.x,last.y)});
        if(t<1)raf=requestAnimationFrame(paint);
      };
      raf=requestAnimationFrame(paint);
      timeout=window.setTimeout(reset,550);
    });
    return ()=>{stop();cancelAnimationFrame(raf);clearTimeout(timeout);setRemote(null)};
  },[physicalPreviews,item]);
  const readPosition=(svg:SVGSVGElement,x:number,y:number):Point=>
    item.scienceMechanics?mechanicsSvgPoint(x,y,svg):
    item.scienceOptics?opticsSvgPoint(x,y,svg):
    circuitSvgCoords(x,y,svg);
  const begin=(event:PE<SVGElement>,target:PhysicalTarget)=>{
    if(!editable||!event.isPrimary||event.button!==0)return;
    const svg=event.currentTarget.ownerSVGElement;
    if(!svg)return;
    const origin=physicalPartPivot(item,target);if(!origin)return;
    event.preventDefault();event.stopPropagation();
    const from=readPosition(svg,event.clientX,event.clientY);
    setSelection(target);
    setRemote(null);
    drag.current={id:event.pointerId,generation:physicalPreviews?.generation(item.id),target,from,origin,last:origin,lastPublish:0};
    try{svg.setPointerCapture(event.pointerId)}catch{/* handled by bubbling while within the board */}
  };
  const onMove=(event:PE<HTMLDivElement>)=>{
    const current=drag.current;if(!current||current.id!==event.pointerId)return;
    const svg=event.currentTarget.querySelector("svg");
    if(!svg)return;
    const point=readPosition(svg,event.clientX,event.clientY);
    const next={x:current.origin.x+point.x-current.from.x,y:current.origin.y+point.y-current.from.y};
    current.last=next;
    const updated=movePhysicalPart(item,current.target,next.x,next.y);
    if(updated!==item){
      previewRef.current=updated;
      setPreview(updated);
      if(Date.now()-current.lastPublish>=(physicalPreviews?50:75)){
        current.lastPublish=Date.now();
        if(current.generation!==undefined)physicalPreviews?.send({id:item.id,generation:current.generation,
          kind:current.target.kind,part:current.target.id,position:[next.x,next.y]});
        else onMovePreview?.(current.target,next);
      }
    }
    event.stopPropagation();event.preventDefault();
  };
  const finish=(event:PE<HTMLDivElement>,cancel=false)=>{
    const current=drag.current;if(!current||current.id!==event.pointerId)return;
    drag.current=null;
    const svg=event.currentTarget.querySelector("svg");
    try{if(svg?.hasPointerCapture(event.pointerId))svg.releasePointerCapture(event.pointerId)}catch{}
    if(!cancel&&Math.hypot(current.last.x-current.origin.x,current.last.y-current.origin.y)>.5&&
        (!physicalPreviews||current.generation!==undefined&&physicalPreviews.generation(item.id)===current.generation))
      onMoveEnd?.(current.target,current.last);
    else if(current.lastPublish&&current.generation!==undefined)
      physicalPreviews?.send({id:item.id,generation:current.generation,kind:current.target.kind,part:current.target.id,position:null});
    previewRef.current=null;setPreview(null);
    event.stopPropagation();
  };
  const displayed=previewRef.current??preview??(remote?.base===item?remote.shown:item);
  const currentSelection=selection&&isTarget(selection)?selection:null;
  const handleOptics=(event:PE<SVGGElement>,part:{id:string})=>begin(event,{kind:"optical",id:part.id});
  const handleMechanics=(event:PE<SVGGElement>,selected:{type:"body"|"support"|"force";id:string})=>
    begin(event,{kind:selected.type,id:selected.id});
  return <div className="graph-view lektrus-physical-board-inline"
    data-physics-inline={editable?"editing":"view"}
    onPointerMove={editable?onMove:undefined}
    onPointerUp={editable?event=>finish(event):undefined}
    onLostPointerCapture={event=>finish(event,true)}
    onPointerCancel={event=>finish(event,true)}>
    {displayed.scienceMechanics&&<LektrusMechanicsView doc={displayed.scienceMechanics}
      selection={currentSelection&&["body","support","force"].includes(currentSelection.kind)
        ?{type:currentSelection.kind as "body"|"support"|"force",id:currentSelection.id}:null}
      tool="select" onPartDown={editable?handleMechanics:undefined}/>}
    {displayed.scienceOptics&&<LektrusOpticsView doc={displayed.scienceOptics}
      selection={currentSelection?.kind==="optical"?{kind:"element",id:currentSelection.id}:null}
      tool="select" onElementDown={editable?handleOptics:undefined}/>}
    {displayed.scienceCircuit&&<LektrusCircuitView doc={displayed.scienceCircuit} mode="select"
      selection={currentSelection?.kind==="component"||currentSelection?.kind==="junction"
        ?{kind:currentSelection.kind,id:currentSelection.id}:null}
      onComponentDown={editable?(event,part)=>begin(event,{kind:"component",id:part.id}):undefined}
      onJunctionDown={editable?(event,part)=>begin(event,{kind:"junction",id:part.id}):undefined}/>}
    {onOpenEditor&&<LektrusPhysicsCanvasEditorAction onOpenEditor={onOpenEditor}/>}
    {editable&&<div className="lektrus-physical-inline-note" aria-hidden="true">Перемещайте детали</div>}
  </div>;
}
