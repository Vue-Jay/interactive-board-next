import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from "react";
import type {Item} from "./boardModel";
import {analyzeOrganicStructure,organicAtomColor,organicAtomCaption} from "./lektrusOrganicFormula";
import LektrusOrganicHandwriting from "./LektrusOrganicHandwriting";
import {regularizeOrganicCycle} from "./lektrusOrganicCycle";
import {captureOrganicAtom, resolveOrganicAtom, moveAnchoredOrganicAtom, type OrganicAtomAnchor, type OrganicAtomPosition} from "./lektrusOrganicAtomIdentity";
import {captureOrganicHistory, restoreOrganicHistory, type OrganicHistorySnapshot} from "./lektrusOrganicLiveDraft";

type Point=NonNullable<Item["graphPoints"]>[number];
type Bond=NonNullable<Item["graphSegments"]>[number];
type Tool="select"|"hand"|"close"|"single"|"double"|"triple"|"C"|"N"|"O"|"H"|"S"|"F"|"Cl"|"Br"|"erase"|"ring5"|"ring6"|"benzene"|"chain"|"OH"|"NH2"|"COOH";
type Props={item:Item;onChange:(updater:(item:Item)=>Item)=>void};
const W=560,H=390,UNIT=32;
const toSvg=(p:{x:number;y:number})=>({x:W/2+p.x*UNIT,y:H/2-p.y*UNIT});
const toGraph=(p:{x:number;y:number})=>({x:(p.x-W/2)/UNIT,y:(H/2-p.y)/UNIT});
const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x));
const bond=(a:number,b:number,order:1|2|3):Bond=>({a,b,kind:"segment",label:"",measure:false,bondOrder:order});
const positions:Record<string,number>={C:4,N:3,O:2,H:1,S:2,F:1,Cl:1,Br:1};
const possible=(pts:Point[],edges:Bond[],a:number,b:number,order:1|2|3):boolean=>{
 const degree=pts.map(()=>0);
 for(const link of edges){if(link.a===a&&link.b===b||link.a===b&&link.b===a)continue;
  degree[link.a]+=(link.bondOrder??1);degree[link.b]+=(link.bondOrder??1);}
 return (degree[a]+order<=(positions[pts[a]?.label]??6))&&(degree[b]+order<=(positions[pts[b]?.label]??6));
};
const snapAngle=(p:{x:number;y:number},origin:{x:number;y:number})=>{
 const angle=Math.atan2(p.y-origin.y,p.x-origin.x);
 const target=Math.round(angle/(Math.PI/6))*Math.PI/6;
 return {x:origin.x+2.15*Math.cos(target),y:origin.y+2.15*Math.sin(target)};
};
function OrganicToolGlyph({tool}:{tool:Tool}){
 const art:Partial<Record<Tool,string>>={
  select:"M5 3l14 9-8 1-2 8Z",
  hand:"M8 11V6a1.5 1.5 0 0 1 3 0v4-0V4a1.5 1.5 0 0 1 3 0v6-0V5a1.5 1.5 0 0 1 3 0v7l1-2a1.5 1.5 0 0 1 3 1l-2 7-3 3H9l-5-7a1.5 1.5 0 0 1 2.5-1.5L8 14Z",
  erase:"M4 13 13 4l7 7-9 9H7Z M11 20h10",
  chain:"M3 18 8 8 14 16 21 6",
  close:"M12 3a9 9 0 1 1-8.3 12.5 M3 4v6h6",
  single:"M3 12h18",
  double:"M3 9h18M3 15h18",
  triple:"M3 7h18M3 12h18M3 17h18",
  ring5:"M12 2 22 10l-4 12H6L2 10Z",
  ring6:"M7 3h10l5 9-5 9H7l-5-9Z",
  benzene:"M7 3h10l5 9-5 9H7l-5-9Z M8 6h8 M19 11l-4 7 M9 18l-4-7"
 };
 const d=art[tool];
 if(!d)return <span aria-hidden="true">{tool}</span>;
 return <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"
    fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>;
}

export default function LektrusOrganicCanvas({item,onChange}:Props){
 const [tool,setTool]=useState<Tool>("single");
 const [camera,setCamera]=useState({x:0,y:0,zoom:1});
 const touches=useRef(new Map<number,{x:number;y:number}>());
 const pan=useRef<{id:number;startX:number;startY:number;x:number;y:number;zoom:number}|null>(null);
 const pinch=useRef<{distance:number;midX:number;midY:number;x:number;y:number;zoom:number}|null>(null);
 const pendingBlankTouch=useRef<{id:number;x:number;y:number}|null>(null);
 const [selectedAtom,setSelectedAtom]=useState<OrganicAtomAnchor|null>(null);
 const [closingAtom,setClosingAtom]=useState<OrganicAtomAnchor|null>(null);
 const [carbonLabels,setCarbonLabels]=useState(false);
 const [handwriting,setHandwriting]=useState(false);
 const [draftEnd,setDraftEnd]=useState<{x:number;y:number}|null>(null);
 const [hoverPoint,setHoverPoint]=useState<{x:number;y:number}|null>(null);
 const [status,setStatus]=useState("");
 const undoStack=useRef<OrganicHistorySnapshot[]>([]);
 const redoStack=useRef<typeof undoStack.current>([]);
 const snapshot=()=>captureOrganicHistory(item);
 const remember=()=>{undoStack.current.push(snapshot());redoStack.current=[];
    if(undoStack.current.length>35)undoStack.current.shift();};
 const undo=()=>{const previous=undoStack.current.pop();if(previous){
    redoStack.current.push(snapshot());
    onChange(old=>restoreOrganicHistory(old,previous));
    setSelected(null);setStatus("");
 }};
 const redo=()=>{const next=redoStack.current.pop();if(next){
    undoStack.current.push(snapshot());
    onChange(old=>restoreOrganicHistory(old,next));
    setSelected(null);setStatus("");
 }};

 const pointer=useRef<{id:number;start:{x:number;y:number};from:OrganicAtomAnchor;moving:boolean;issued:OrganicAtomPosition[];tool:Tool}|null>(null);
 const svg=useRef<SVGSVGElement>(null);
 const points=item.graphPoints??[],segments=item.graphSegments??[];
 const activeAtom=pointer.current;
 const selected=activeAtom?.tool==="select"?resolveOrganicAtom(activeAtom.from,points,activeAtom.issued):resolveOrganicAtom(selectedAtom,points);
 const closingStart=resolveOrganicAtom(closingAtom,points);
 const setSelected=(index:number|null,source:readonly Point[]=points)=>setSelectedAtom(index===null?null:captureOrganicAtom(source,index));
 const setClosingStart=(index:number|null)=>setClosingAtom(index===null?null:captureOrganicAtom(points,index));
 const changedAtomNotice="Атом изменился у другого участника. Выберите его заново.";
 const info=analyzeOrganicStructure(item);
 const selectedBond=(tool==="single"||tool==="double"||tool==="triple")?({single:1,double:2,triple:3} as const)[tool]:1;
 const svgPoint=(e:ReactPointerEvent<SVGElement>)=>{
  const root=svg.current,ctm=root?.getScreenCTM();
  if(root&&ctm){
   const p=root.createSVGPoint();p.x=e.clientX;p.y=e.clientY;
   return toGraph(p.matrixTransform(ctm.inverse()));
  }
  return {x:0,y:0};
 };
 const viewport=()=>({x:camera.x+(W-W/camera.zoom)/2,y:camera.y+(H-H/camera.zoom)/2,
   width:W/camera.zoom,height:H/camera.zoom});
 const setZoom=(next:number,fx=.5,fy=.5)=>setCamera(old=>{
   const zoom=clamp(next,.45,4),beforeW=W/old.zoom,afterW=W/zoom;
   const beforeH=H/old.zoom,afterH=H/zoom;
   return {zoom,x:old.x+(fx-.5)*(beforeW-afterW),y:old.y+(fy-.5)*(beforeH-afterH)};
 });
 const fit=()=>{
   if(!points.length){setCamera({x:0,y:0,zoom:1});return;}
   const px=points.map(toSvg),margin=110;
   const minX=Math.min(...px.map(v=>v.x)),maxX=Math.max(...px.map(v=>v.x));
   const minY=Math.min(...px.map(v=>v.y)),maxY=Math.max(...px.map(v=>v.y));
   const zoom=clamp(Math.min(W/(maxX-minX+margin),H/(maxY-minY+margin)),.45,2.8);
   setCamera({x:(minX+maxX-W)/2,y:(minY+maxY-H)/2,zoom});
 };
 useEffect(()=>{
   const root=svg.current;if(!root)return;
   const wheel=(e:WheelEvent)=>{
    if(!root.contains(e.target as Node))return;
    e.preventDefault();e.stopPropagation();
    const rect=root.getBoundingClientRect();
    const fx=clamp((e.clientX-rect.left)/Math.max(1,rect.width),0,1);
    const fy=clamp((e.clientY-rect.top)/Math.max(1,rect.height),0,1);
    setZoom(camera.zoom*Math.exp(-e.deltaY*.0014),fx,fy);
   };
   root.addEventListener("wheel",wheel,{passive:false});
   return()=>root.removeEventListener("wheel",wheel);
 },[camera.zoom]);
 const beginGesture=(e:ReactPointerEvent<SVGSVGElement>)=>{
   if(e.pointerType==="touch"){
     touches.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
     if(touches.current.size===2){
       const [a,b]=[...touches.current.values()];
       pinch.current={distance:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),
         midX:(a.x+b.x)/2,midY:(a.y+b.y)/2,...camera};
       pendingBlankTouch.current=null;
       pan.current=null;pointer.current=null;setDraftEnd(null);setHoverPoint(null);
     }
   }
   if(tool==="hand"&&e.button===0&&touches.current.size<2){
     pan.current={id:e.pointerId,startX:e.clientX,startY:e.clientY,...camera};
     e.currentTarget.setPointerCapture(e.pointerId);
   }
 };
 const endGesture=(e:ReactPointerEvent<SVGSVGElement>)=>{
   touches.current.delete(e.pointerId);
   if(touches.current.size<2)pinch.current=null;
   if(pan.current?.id===e.pointerId)pan.current=null;
 };

 const mutate=(nextPoints:Point[],nextSegments:Bond[])=>{remember();onChange(old=>({...old,graphPoints:nextPoints,graphSegments:nextSegments}));};
 // Add to the nearest atom with available valence; never start a second molecule.
 const nearestAttachment=(pos:{x:number;y:number},required=1)=>{
  let best=-1,distance=Infinity;
  for(let i=0;i<points.length;i++){
   const used=segments.reduce((sum,e)=>sum+(e.a===i||e.b===i?(e.bondOrder??1):0),0);
   if(used+required>(positions[points[i].label]??0))continue;
   const d=Math.hypot(pos.x-points[i].x,pos.y-points[i].y);
   if(d<distance){distance=d;best=i;}
  }
  return best;
 };
 const addConnection=(from:number,target:{x:number;y:number},existing:number|null,symbol="C")=>{
  if(points.length>=80&&existing===null)return;
  const snap=snapAngle(target,points[from]);
  let matched=existing;
  if(matched===null){matched=points.findIndex((p,i)=>i!==from&&Math.hypot(p.x-snap.x,p.y-snap.y)<.45);if(matched<0)matched=null;}
  const nextPts=matched===null?[...points,{...snap,label:symbol,color:organicAtomColor(symbol)}]:points;
  const to=matched??points.length;
  if(from===to)return;
  const existingIndex=segments.findIndex(b=>b.a===from&&b.b===to||b.b===from&&b.a===to);
  const nextBonds=existingIndex>=0?segments.map((b,i)=>i===existingIndex?{...b,bondOrder:selectedBond}:b):[...segments,bond(from,to,selectedBond)];
  if(!possible(nextPts,nextBonds,from,to,selectedBond)){setStatus("Слишком много связей для выбранного атома");return;}
  const closing=matched!==null&&existingIndex<0;
  const ring=closing?regularizeOrganicCycle(nextPts,segments,from,to):null;
  const finalPoints=ring??nextPts;mutate(finalPoints,nextBonds);setSelected(to,finalPoints);
  if(closing)setStatus(ring?"Цепь замкнута: кольцо выровнено.":"Атомы соединены. Разветвлённая структура сохранена без перестройки.");
 };
 const extend=(index:number,target?:{x:number;y:number},existing:number|null=null)=>{
  const base=points[index];if(!base||points.length>=80)return;
  const neighbor=segments.filter(b=>b.a===index||b.b===index)
    .map(b=>points[b.a===index?b.b:b.a]).filter(Boolean);
  let next=target;
  if(!next){
   const baseAngle=neighbor.length?Math.atan2(base.y-neighbor[0].y,base.x-neighbor[0].x):0;
   const angle=neighbor.length?baseAngle+(points.length%2===0?Math.PI/3:-Math.PI/3):0;
   next={x:base.x+2.15*Math.cos(angle),y:base.y+2.15*Math.sin(angle)};
  }
  addConnection(index,next,existing);
 };
 const addRing=(size:5|6,origin?:{x:number;y:number},attachment:number|null=null,aromatic=false)=>{
  if(points.length+size-(attachment===null?0:1)>80)return;
  const center=origin??{x:0,y:0},radius=2.15;
  const vertices=Array.from({length:size},(_,i)=>({x:center.x+radius*Math.cos(-Math.PI/2+i*Math.PI*2/size),
   y:center.y+radius*Math.sin(-Math.PI/2+i*Math.PI*2/size)}));
  const old=attachment!=null?points[attachment]:null;
  if(old){
   // Place the ring toward the pointer so it does not simply overlap its parent.
   const direction=Math.atan2((origin?.y??old.y)-old.y,(origin?.x??(old.x+radius))-old.x);
   const center={x:old.x+radius*Math.cos(direction),y:old.y+radius*Math.sin(direction)};
   for(let i=0;i<size;i++){
    vertices[i]={x:center.x+radius*Math.cos(direction+Math.PI+i*2*Math.PI/size),
     y:center.y+radius*Math.sin(direction+Math.PI+i*2*Math.PI/size)};
   }
  }
  const ringPts=[...points,...vertices.slice(old?1:0).map(p=>({...p,label:"C",color:organicAtomColor("C")}))];
  const ids=vertices.map((_,i)=>old&&i===0?attachment!:points.length+i-(old?1:0));
  const ringBonds=Array.from({length:size},(_,i)=>bond(ids[i],ids[(i+1)%size],aromatic&&i%2===0?2:1));
  const combined=[...segments,...ringBonds];
  const degrees=ringPts.map(()=>0);
  combined.forEach(edge=>{degrees[edge.a]+=(edge.bondOrder??1);degrees[edge.b]+=(edge.bondOrder??1)});
  if(degrees.some((value,i)=>value>(positions[ringPts[i]?.label]??6))){
    setStatus("Кольцо нарушает валентность атома. Выберите другое место присоединения.");return;
  }
  mutate(ringPts,combined);setStatus("");setSelected(ids[0],ringPts);
 };
 const attachFunctionalGroup=(from:number,kind:"OH"|"NH2"|"COOH",target?:{x:number;y:number})=>{
   const point=points[from],degree=segments.filter(e=>e.a===from||e.b===from)
     .reduce((v,e)=>v+(e.bondOrder??1),0);
   if(!point||degree+1>(positions[point.label]??6))return setStatus("Недостаточно свободной валентности");
   const neighbors=segments.filter(e=>e.a===from||e.b===from)
     .map(e=>points[e.a===from?e.b:e.a]).filter(Boolean);
   const theta=neighbors.length?Math.atan2(point.y-neighbors[0].y,point.x-neighbors[0].x)+Math.PI/3:0;
   const at=(center:{x:number;y:number},r:number,t:number)=>({x:center.x+r*Math.cos(t),y:center.y+r*Math.sin(t)});
   const next=target?snapAngle(target,point):at(point,2.15,theta);
   if(points.some(p=>Math.hypot(p.x-next.x,p.y-next.y)<.9))return setStatus("Здесь уже есть атом");
   const add=(pos:{x:number;y:number},label:string)=>({...pos,label,color:organicAtomColor(label)});
   const index=points.length;
   if(kind==="OH"||kind==="NH2"){
     if(index+1>80)return;
     const nextPoints=[...points,add(next,kind==="OH"?"O":"N")];
     mutate(nextPoints,[...segments,bond(from,index,1)]);setSelected(index,nextPoints);
   }else{
     if(index+3>80)return;
     const ox=at(next,2.05,theta+Math.PI/2);
     const oh=at(next,2.05,theta-Math.PI/2);
     const more=[add(next,"C"),add(ox,"O"),add(oh,"O")];
     const nextPoints=[...points,...more];
     mutate(nextPoints,[...segments,bond(from,index,1),
       bond(index,index+1,2),bond(index,index+2,1)]);setSelected(index,nextPoints);
   }
   setStatus("");
 };
 const handleBlank=(e:ReactPointerEvent<SVGElement>)=>{
  if(e.button!==0)return;
  const pos=svgPoint(e);
  if(tool==="select"){setSelected(null);return;}
  if(tool==="hand"||tool==="close")return;
  if(tool==="erase")return;
  const ring=tool==="ring5"||tool==="ring6"||tool==="benzene";
  const functional=tool==="OH"||tool==="NH2"||tool==="COOH";
  if(!points.length){
   if(functional){setStatus("Сначала добавьте атом углерода");return;}
   if(ring){addRing(tool==="ring5"?5:6,pos,null,tool==="benzene");return;}
   const symbol=(["C","N","O","H","S","F","Cl","Br"] as Tool[]).includes(tool)?tool:"C";
   if(tool==="single"||tool==="double"||tool==="triple"||tool==="chain"){
    const end={x:pos.x+2.15,y:pos.y};
    const nextPoints=[{...pos,label:"C",color:organicAtomColor("C")},{...end,label:"C",color:organicAtomColor("C")}];
    mutate(nextPoints,[bond(0,1,selectedBond)]);setSelected(1,nextPoints);
   }else{const nextPoints=[{...pos,label:symbol,color:organicAtomColor(symbol)}];mutate(nextPoints,[]);setSelected(0,nextPoints);}
   setStatus("");return;
  }
  const from=nearestAttachment(pos,ring?2:tool==="double"?2:tool==="triple"?3:1);
  if(from<0){setStatus("Нет свободных валентностей для присоединения");return;}
  if(ring){addRing(tool==="ring5"?5:6,pos,from,tool==="benzene");return;}
  if(functional){attachFunctionalGroup(from,tool,pos);return;}
  const symbol=(["C","N","O","H","S","F","Cl","Br"] as Tool[]).includes(tool)?tool:"C";
  if(points.length>=80){setStatus("Достигнут предел в 80 атомов");return;}
  addConnection(from,pos,null,symbol);
  setStatus("");
 };
 const handleAtom=(e:ReactPointerEvent<SVGGElement>,index:number)=>{
  if(e.button!==0||tool==="hand"||touches.current.size>=2)return;
  e.stopPropagation();e.preventDefault();
  const p=svgPoint(e);
  const el=e.currentTarget.ownerSVGElement;if(!el)return;
  const from=captureOrganicAtom(points,index);if(!from)return;
  pointer.current={id:e.pointerId,start:p,from,moving:false,issued:[],tool};
  el.setPointerCapture(e.pointerId);setSelected(index);
 };
 const onMove=(e:ReactPointerEvent<SVGSVGElement>)=>{
  if(e.pointerType==="touch"&&touches.current.has(e.pointerId))
    touches.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pendingBlankTouch.current?.id===e.pointerId&&
    Math.hypot(e.clientX-pendingBlankTouch.current.x,e.clientY-pendingBlankTouch.current.y)>9)
    pendingBlankTouch.current=null;
  if(pinch.current&&touches.current.size===2){
    const [a,b]=[...touches.current.values()],p=pinch.current;
    const rect=e.currentTarget.getBoundingClientRect();
    const zoom=clamp(p.zoom*Math.hypot(b.x-a.x,b.y-a.y)/p.distance,.45,4);
    const midX=(a.x+b.x)/2,midY=(a.y+b.y)/2;
    setCamera({zoom,x:p.x-(midX-p.midX)*W/Math.max(1,rect.width)/zoom,
      y:p.y-(midY-p.midY)*H/Math.max(1,rect.height)/zoom});
    return;
  }
  if(pan.current?.id===e.pointerId){
    const rect=e.currentTarget.getBoundingClientRect(),p=pan.current;
    setCamera(old=>({...old,x:p.x-(e.clientX-p.startX)*W/Math.max(1,rect.width)/p.zoom,
      y:p.y-(e.clientY-p.startY)*H/Math.max(1,rect.height)/p.zoom}));
    return;
  }
  const pos=svgPoint(e);
  if(!pointer.current){setHoverPoint(pos);return;}
  const ptr=pointer.current;if(ptr.id!==e.pointerId)return;
  setHoverPoint(null);
  if(ptr.tool!==tool||resolveOrganicAtom(ptr.from,points,ptr.issued)===null){
   pointer.current=null;setDraftEnd(null);setSelected(null);setClosingStart(null);setStatus(changedAtomNotice);
   if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
   return;
  }
  if(Math.hypot(pos.x-ptr.start.x,pos.y-ptr.start.y)>.2&&!ptr.moving){
   // Record the actual beginning of a drag, not a stale model at the
   // earlier pointerdown. A peer may have changed the molecule in between.
   if(tool==="select")remember();
   ptr.moving=true;
  }
  if(tool==="select"&&ptr.moving){
   const from=ptr.from,issued=ptr.issued;
   // Retain a small window of locally issued positions so batched React
   // movement events can still resolve the same old-format atom.
   ptr.issued=[...issued,pos].slice(-64);
   onChange(old=>moveAnchoredOrganicAtom(old,from,issued,pos));
  }else if(tool==="single"||tool==="double"||tool==="triple"||tool==="chain")setDraftEnd(pos);
 };
 const onEnd=(e:ReactPointerEvent<SVGSVGElement>)=>{
  const pending=pendingBlankTouch.current;
  if(pending?.id===e.pointerId)pendingBlankTouch.current=null;
  endGesture(e);
  if(pending?.id===e.pointerId&&Math.hypot(e.clientX-pending.x,e.clientY-pending.y)<9
    &&tool!=="hand"&&!pinch.current)handleBlank(e);
  const ptr=pointer.current;if(!ptr||ptr.id!==e.pointerId)return;
  pointer.current=null;setDraftEnd(null);
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  const index=resolveOrganicAtom(ptr.from,points,ptr.issued);
  if(index===null||ptr.tool!==tool){setSelected(null);setClosingStart(null);setStatus(changedAtomNotice);return;}
  const p=svgPoint(e);
  if(tool==="select"){
   const last=ptr.issued.at(-1);
   setSelected(index,last?points.map((value,i)=>i===index?{...value,...last}:value):points);
   return;
  }
  if(tool==="erase"){
   const kept=segments.filter(l=>l.a!==index&&l.b!==index).map(l=>({...l,
    a:l.a>index?l.a-1:l.a,b:l.b>index?l.b-1:l.b}));
   mutate(points.filter((_,i)=>i!==index),kept);setSelected(null);return;
  }
  if(tool==="close"){
   if(closingAtom&&closingStart===null){setClosingStart(null);setSelected(null);setStatus(changedAtomNotice);return;}
   const endIndex=points.findIndex((v,i)=>i!==index&&Math.hypot(v.x-p.x,v.y-p.y)<.6);
   if(closingStart===null&&endIndex<0){setClosingStart(index);setSelected(index);setStatus("Теперь выберите второй атом, чтобы замкнуть цепь.");return;}
   const from=closingStart??index,to=endIndex??index;
   if(from===to){setStatus("Выберите другой атом цепи.");return;}
   setClosingStart(null);
   addConnection(from,points[to],to);return;
  }
  if(tool==="OH"||tool==="NH2"||tool==="COOH"){
   attachFunctionalGroup(index,tool);return;
  }
  if((["C","N","O","H","S","F","Cl","Br"] as Tool[]).includes(tool)){
   const used=segments.reduce((sum,edge)=>sum+(edge.a===index||edge.b===index?(edge.bondOrder??1):0),0);
   if(used>(positions[tool]??0)){setStatus("Замена атома нарушает валентность");return;}
   const nextPoints=points.map((v,i)=>i===index?{...v,label:tool,color:organicAtomColor(tool)}:v);
   mutate(nextPoints,segments);setSelected(index,nextPoints);
   return;
  }
  if(tool==="ring5"||tool==="ring6"||tool==="benzene"){addRing(tool==="ring5"?5:6,undefined,index,tool==="benzene");return;}
  if(tool==="single"||tool==="double"||tool==="triple"||tool==="chain"){
   const endIndex=points.findIndex((v,i)=>i!==index&&Math.hypot(v.x-p.x,v.y-p.y)<.55);
   extend(index,ptr.moving?p:undefined,endIndex>=0?endIndex:null);
   if(tool==="chain")setStatus("Цепь продлена. Коснитесь крайнего атома для следующего звена.");
  }
 };
 const clickBond=(e:React.PointerEvent<SVGLineElement>,index:number)=>{
  if(e.button!==0)return;
  e.preventDefault();e.stopPropagation();
  const link=segments[index];
  if(tool==="erase"){mutate(points,segments.filter((_,i)=>i!==index));return;}
  if(tool!=="single"&&tool!=="double"&&tool!=="triple"&&tool!=="chain")return;
  const order=({single:1,double:2,triple:3} as const)[tool as "single"|"double"|"triple"]??1;
  if(possible(points,segments,link.a,link.b,order))
   mutate(points,segments.map((b,i)=>i===index?{...b,bondOrder:order}:b));
 };
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{
    const active=e.target;
    if(active instanceof HTMLElement&&active.closest("input, textarea, select, [contenteditable='true']"))return;
    const shortcut:Record<string,Tool>={"v":"select","1":"single","2":"double","3":"triple",
      "c":"C","n":"N","o":"O","h":"H","s":"S","f":"F","b":"Br","l":"Cl",
      "t":"ring6","g":"benzene","e":"erase"};
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){
      e.preventDefault();if(e.shiftKey)redo();else undo();return;
    }
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="y"){
      e.preventDefault();redo();return;
    }
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    const next=shortcut[e.key.toLowerCase()];
    if(next){e.preventDefault();setTool(next);}
    if((e.key==="Delete"||e.key==="Backspace")&&selected!==null){
      e.preventDefault();
      const kept=segments.filter(edge=>edge.a!==selected&&edge.b!==selected)
        .map(edge=>({...edge,a:edge.a>selected?edge.a-1:edge.a,b:edge.b>selected?edge.b-1:edge.b}));
      mutate(points.filter((_,i)=>i!==selected),kept);setSelected(null);
    }
  };
  window.addEventListener("keydown",key);
  return()=>window.removeEventListener("keydown",key);
 },[selected,points,segments,tool]);
 const labels:{value:Tool;name:string}[]=[
  {value:"select",name:"Выбор"},{value:"hand",name:"Рука"},{value:"single",name:"—"},{value:"double",name:"="},
  {value:"triple",name:"≡"},{value:"close",name:"Замкнуть"},{value:"C",name:"C"},{value:"N",name:"N"},
  {value:"O",name:"O"},{value:"H",name:"H"},{value:"S",name:"S"},
  {value:"F",name:"F"},{value:"Cl",name:"Cl"},{value:"Br",name:"Br"},
  {value:"ring5",name:"Цикл C₅"},{value:"ring6",name:"Цикл C₆"},
  {value:"benzene",name:"Бензол"},{value:"chain",name:"Цепь"},
  {value:"OH",name:"–OH"},{value:"NH2",name:"–NH₂"},{value:"COOH",name:"–COOH"},
  {value:"erase",name:"Удалить"}
 ];
 const toolGroups:{title:string;tools:Tool[]}[]=[
  {title:"Управление",tools:["select","hand","erase"]},
  {title:"Связи",tools:["single","double","triple","chain","close"]},
  {title:"Атомы",tools:["C","N","O","H","S","F","Cl","Br"]},
  {title:"Циклы",tools:["ring5","ring6","benzene"]},
  {title:"Группы",tools:["OH","NH2","COOH"]}
 ];
 return <div className="lektrus-organic-editor">
  <aside className="lektrus-organic-editor-toolbar" aria-label="Панель построения органических формул">
   <div className="lektrus-organic-tools-heading"><strong>Инструменты</strong><small>Выберите действие</small></div>
   {toolGroups.map(group=><section className="lektrus-organic-tools-group" key={group.title}>
    <h3>{group.title}</h3>
    <div className="lektrus-organic-tools-grid" role="toolbar" aria-label={group.title}>
     {group.tools.map(id=>{
      const o=labels.find(entry=>entry.value===id)!;
      return <button type="button" key={id} title={o.name} aria-label={o.name}
       aria-pressed={tool===id} onClick={()=>{setTool(id);setClosingStart(null);setStatus("");setHandwriting(false)}}>
       <OrganicToolGlyph tool={id}/><small>{o.name}</small>
      </button>;
     })}
    </div>
   </section>)}
  </aside>
  <section className="lektrus-organic-stage">
   <div className="lektrus-organic-stage-top">
    <div className="lektrus-organic-stage-title">
     <strong>Рабочее поле</strong><span>{points.length} атомов · {segments.length} связей</span>
    </div>
    <div className="lektrus-organic-stage-actions" aria-label="Управление холстом">
     <button type="button" title="Отменить (Ctrl+Z)" aria-label="Отменить" onClick={undo}
      disabled={!undoStack.current.length}>↶</button>
     <button type="button" title="Повторить (Ctrl+Y)" aria-label="Повторить" onClick={redo}
      disabled={!redoStack.current.length}>↷</button>
     <span className="lektrus-organic-stage-divider" aria-hidden="true"/>
     <button type="button" aria-label="Уменьшить масштаб" onClick={()=>setZoom(camera.zoom/1.25)}>−</button>
     <output aria-label="Масштаб">{Math.round(camera.zoom*100)}%</output>
     <button type="button" aria-label="Увеличить масштаб" onClick={()=>setZoom(camera.zoom*1.25)}>+</button>
     <button type="button" className="fit" onClick={fit} title="Показать всю структуру">Вместить</button>
    </div>
   </div>
   <div className="lektrus-organic-options">
    <label><input type="checkbox" checked={carbonLabels} onChange={e=>setCarbonLabels(e.target.checked)}/> Показывать атомы C</label>
    <button type="button" aria-pressed={handwriting} onClick={()=>setHandwriting(v=>!v)}>
      {handwriting?"Закрыть распознавание":"Рисование и распознавание"}
    </button>
    <span className="lektrus-organic-tip">Точка или связь: нажать · перетащить: построить · два пальца: масштаб</span>
   </div>
  <div className="lektrus-organic-canvas-scroll">
   {handwriting&&<LektrusOrganicHandwriting item={item} onChange={update=>{remember();onChange(update)}} onExit={()=>setHandwriting(false)}/>}
   <svg ref={svg} viewBox={`${viewport().x} ${viewport().y} ${viewport().width} ${viewport().height}`}
    preserveAspectRatio="xMidYMid meet" role="img" aria-label="Рабочая область органического редактора"
    onContextMenu={e=>{e.preventDefault();e.stopPropagation();setTool("select");setDraftEnd(null);setHoverPoint(null)}}
    onPointerDownCapture={e=>{
     if(e.button===2){
      e.preventDefault();e.stopPropagation();pointer.current=null;
      setDraftEnd(null);setHoverPoint(null);setTool("select");
      setStatus("Построение отменено. Выбор активен.");return;
     }
     beginGesture(e);
    }}
    onPointerDown={e=>{if(e.button===0&&e.target===e.currentTarget){e.preventDefault();handleBlank(e)}}}
    onPointerMove={onMove} onPointerLeave={()=>setHoverPoint(null)} onPointerUp={onEnd} onPointerCancel={e=>{
      endGesture(e);
      if(pendingBlankTouch.current?.id===e.pointerId)pendingBlankTouch.current=null;
      if(pointer.current?.id===e.pointerId)pointer.current=null;
      setDraftEnd(null);
      if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    }}
    style={{touchAction:"none",cursor:tool==="hand"?"grab":tool==="select"?"default":"crosshair"}}>
    <defs><pattern id="lektrus-organic-grid" width={UNIT} height={UNIT} patternUnits="userSpaceOnUse">
      <path d={`M ${UNIT} 0 H 0 V ${UNIT}`} fill="none" stroke="#e6ebf1" strokeWidth="0.8"/>
    </pattern></defs>
    <rect x={-4000} y={-4000} width={8000} height={8000} fill="#fff" pointerEvents="none"/>
    <rect x={-4000} y={-4000} width={8000} height={8000} fill="url(#lektrus-organic-grid)"
     onPointerDown={e=>{
      if(e.button!==0||pinch.current)return;
      e.preventDefault();e.stopPropagation();
      if(e.pointerType==="touch"){
       pendingBlankTouch.current={id:e.pointerId,x:e.clientX,y:e.clientY};
       return;
      }
      handleBlank(e);}}/>
    {segments.map((edge,index)=>{
     const a=points[edge.a],b=points[edge.b];if(!a||!b)return null;
     const p=toSvg(a),q=toSvg(b),length=Math.hypot(q.y-p.y,q.x-p.x)||1;
     return <g key={index}>
      {Array.from({length:edge.bondOrder??1},(_,k)=>{
       const offset=(k-((edge.bondOrder??1)-1)/2)*5;
       const dx=-(q.y-p.y)/length*offset,dy=(q.x-p.x)/length*offset;
       return <line key={k} x1={p.x+dx} y1={p.y+dy} x2={q.x+dx} y2={q.y+dy}
        stroke="#36516c" strokeWidth="2.5" strokeLinecap="round" pointerEvents="none"/>;
      })}
      <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth="23"
       onPointerDown={e=>clickBond(e,index)} style={{cursor:"pointer"}}/>
     </g>;
    })}
    {hoverPoint!==null&&points.length>0&&tool!=="select"&&tool!=="hand"&&tool!=="erase"&&(()=>{
     const required=(tool==="ring5"||tool==="ring6"||tool==="benzene")?2:tool==="double"?2:tool==="triple"?3:1;
     const fromIndex=nearestAttachment(hoverPoint,required);
     if(fromIndex<0)return null;
     const from=toSvg(points[fromIndex]),to=toSvg(snapAngle(hoverPoint,points[fromIndex]));
     return <g pointerEvents="none" aria-hidden="true">
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#3986d2" strokeWidth="2.4" strokeDasharray="6 5"/>
      <circle cx={from.x} cy={from.y} r="20" fill="none" stroke="#3986d2" strokeWidth="1.6" strokeDasharray="4 4"/>
      <circle cx={to.x} cy={to.y} r="10" fill="#dcecff" stroke="#3986d2" strokeDasharray="3 3"/>
     </g>;
    })()}
    {draftEnd!==null&&pointer.current&&(()=>{
     const index=resolveOrganicAtom(pointer.current.from,points,pointer.current.issued);
     const from=index===null?null:points[index];if(!from)return null;
     const p=toSvg(from),q=toSvg(snapAngle(draftEnd,from));
     return <line x1={p.x} y1={p.y} x2={q.x} y2={q.y}
      stroke="#7aa3d8" strokeWidth="2" strokeDasharray="6 5" pointerEvents="none"/>;
    })()}
    {(item.scienceOrganicAnnotations??[]).map((entry,index)=>{
      const at=toSvg(entry);
      return <text key={"note"+index} x={at.x} y={at.y}
       textAnchor="middle" fill="#335e96" fontSize="18" fontWeight="730"
       pointerEvents="none">{entry.text}</text>;
    })}
    {points.map((atom,index)=>{
     const p=toSvg(atom),carbon=atom.label==="C";
     return <g key={index} onPointerDown={e=>handleAtom(e,index)} style={{cursor:tool==="select"?"grab":"crosshair"}}>
      {(selected===index||!carbon||carbonLabels)&&<circle cx={p.x} cy={p.y} r="13"
       fill={selected===index?"#e5effe":"#fff"} stroke={selected===index?"#8cafe6":"transparent"}/>}
      {(()=>{const degree=segments.reduce((total,link)=>total+(link.a===index||link.b===index?(link.bondOrder??1):0),0);
       const caption=organicAtomCaption(atom.label,degree,carbonLabels);
       return caption?<text x={p.x} y={p.y+5} textAnchor="middle"
        fill={organicAtomColor(atom.label)} fontSize="16" fontWeight="750"
        pointerEvents="none">{caption}</text>:null;})()}
      {selected===index&&<circle cx={p.x} cy={p.y} r="5" fill="#93b6e4" pointerEvents="none"/>}
      <circle cx={p.x} cy={p.y} r="17" fill="transparent"/>
     </g>;
    })}
   </svg>
  </div>
  <div className="lektrus-organic-footer">
   {status&&<span role="status" className="lektrus-organic-status">{status}</span>}
   <div><strong>Формула: {info.valid?info.formula:"Проверьте валентности"}</strong>
    <small>{info.note}</small></div>
   <small>Связи и группы присоединяются к свободным атомам. Выберите «Руку» для перемещения холста.</small>
  </div>
  </section>
 </div>;
}
