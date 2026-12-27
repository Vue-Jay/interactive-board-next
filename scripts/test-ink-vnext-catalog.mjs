import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";

// Exercise the actual editor factories, the Python validator and public wire,
// then both delivery paths of the TS client. A new kind must have a fixture.
export async function testBoardCatalog(server){
  const load=name=>server.ssrLoadModule("/src/"+name);
  const {subjectToolRegistry,subjectToolsFor,makeSubjectToolItem}=await load("lektrusSubjectToolRegistry.ts");
  const {newSubjectBoardEntry}=await load("LektrusSubjectBoard.tsx");
  const {emptyOptics}=await load("lektrusOpticsModel.ts");
  const {createCircuitDocument}=await load("lektrusCircuitModel.ts");
  const {parseDocument}=await load("boardModel.ts");
  const {createConfirmedInkStore}=await load("inkVNextStore.ts");
  const ids=[...new Set(subjectToolRegistry.flatMap(d=>d.subjects.flatMap(s=>subjectToolsFor(s).map(t=>t.id))))];
  assert.ok(ids.length>=31);
  const color="#4267ce",createdBy="00000000-0000-0000-0000-000000000001";
  const items=ids.map((id,i)=>{
    const item=makeSubjectToolItem(id,600,400,()=>"tool-"+i);
    // Editors complete these fields on confirmation.
    if(item.schoolDiagram?.kind==="geo-training")item.schoolDiagram.countryCodes=["RU","FR"];
    if(item.graphFigureId==="physics-optics")item.scienceOptics=emptyOptics();
    if(item.graphFigureId==="physics-circuit-free")item.scienceCircuit=createCircuitDocument();
    if(item.subjectBoardEntries)item.subjectBoardEntries.push({...newSubjectBoardEntry("entry","task",item.graphFigureId.slice(14)),prompt:"Задание"});
    if(item.kind==="graph")item.color??=color;
    item.createdBy=createdBy;
    return item;
  });
  const {ids:diagramIds,makeSchoolDiagram}=await load("lektrusSchoolDiagramModel.ts");
  for(const id of diagramIds){
    if(ids.includes(id))continue;
    const schoolDiagram=makeSchoolDiagram(id);
    items.push({id:"saved-"+id,createdBy,kind:"graph",x:0,y:0,width:810,height:450,color,text:schoolDiagram.title,
      graphFigureId:id,graphPurpose:"geometry",graphAxisMode:"none",graphPoints:[],graphSegments:[],schoolDiagram});
  }
  const {mathPresets,makeMathPresetItem}=await load("lektrusMathPresets.ts");
  for(const {id} of mathPresets)items.push({...makeMathPresetItem(id,600,400,"math-"+id),createdBy});
  const fixtures=[
    {kind:"text",color,text:"Привет"},{kind:"sticky",color,text:"Note"},
    {kind:"shape",color,shapeType:"rectangle"},{kind:"frame",color,presentationOrder:0},
    {kind:"image",assetId:"pic",mime:"image/png",name:"pic.png"},
    {kind:"pdf",assetId:"doc",mime:"application/pdf",name:"doc.pdf",pdfPage:1},
    {kind:"comment",text:"?",resolved:false},{kind:"linkmedia",mediaUrl:"https://example.com"},
    {kind:"table",tableRows:2,tableCols:2,tableCells:["1","2","3","4"],fontSize:13},
    {kind:"connector",color,weight:3,connectorStyle:"double",connectorRouting:"elbow",arrowHeadStyle:"triangle",
      arrowHeadSize:8,connectorStart:{x:1,y:1},connectorEnd:{x:100,y:100}},
    {kind:"cover",color,fontSize:17,coverOpen:false,coverOpacity:1},
    {kind:"quiz",color,text:"?",fontSize:15,quizOptions:["A","B"],quizCorrect:0,quizRevealed:false},
    {kind:"checklist",color,fontSize:15,checklistItems:["A","B"],checklistDone:[true,false]},
    {kind:"flashcard",color,fontSize:18,text:"A",flashcardBack:"B",flashcardFlipped:false},
    ...["ruler","triangle","protractor"].map(instrumentType=>({kind:"instrument",instrumentType,instrumentScale:1})),
  ];
  items.push(...fixtures.map((v,i)=>({id:"object-"+i,x:i,y:i,width:300,height:180,text:"",createdBy,...v})));
  const serialized=JSON.stringify(items);
  for(const item of items){
    try{parseDocument(JSON.stringify({version:1,title:"A",view:{x:0,y:0,zoom:1},items:[item]}))}
    catch(error){throw Error(item.id,{cause:error})}
  }
  const poses=JSON.parse(execFileSync("python3",["-B","-c",`
import json,sys
from ink_native_objects import native_pose
from ink_public_wire import public_object_pose
poses=[]
for v in json.load(sys.stdin):
    key=v.pop('id')
    try:
        poses.append(public_object_pose(native_pose(key,v.pop('x'),v.pop('y'),v,1)))
    except Exception as exc:
        raise ValueError((key,v.get('graphFigureId',v['kind']))) from exc
print(json.dumps(poses))
`],{env:{...process.env,PYTHONPATH:"server"},input:serialized,encoding:"utf8"}));
  const model=readFileSync(new URL("../src/boardModel.ts",import.meta.url),"utf8");
  const kinds=model.match(/export type Item = \{[\s\S]*?kind: ([^;]+);/)[1].match(/"[^"]+"/g).map(JSON.parse);
  const covered=new Set([...poses.map(p=>p.body.kind),"pen","marker"]);
  assert.deepEqual(covered,new Set(kinds));
  const {BOARD_SESSION_TOOLS}=await load("boardToolSession.ts");
  for(const tool of BOARD_SESSION_TOOLS)assert.ok(covered.has(tool)||["select","hand","lasso","eraser","media"].includes(tool),tool);
  function open(sequence,records){
    const store=createConfirmedInkStore(()=>{},true,true);
    store.apply({type:"snapshot_begin",sequence,stroke_count:0,object_count:records.length});
    if(records.length)store.apply({type:"object_pose_part",sequence,records});
    store.apply({type:"snapshot_end",sequence});
    return store;
  }
  const live=open(1,[]),head=poses.length+1;
  live.apply({type:"operations",head,through:head,batches:poses.map((p,i)=>[{sequence:i+2,effect:{...p,type:"object_pose"}}])});
  for(const store of [live,open(head,poses)]){
    for(const {id,x,y,...body} of JSON.parse(serialized)){
      const pose=store.getObjectPose(id);
      assert.deepEqual(JSON.parse(JSON.stringify(pose)),{id,x,y,body,generation:1},id);
    }
  }
  console.log("Board catalog round trip",ids.length,"subject tools,",diagramIds.length,"school diagrams,",mathPresets.length,"math presets,",covered.size,"kinds including separately tested ink");
}
