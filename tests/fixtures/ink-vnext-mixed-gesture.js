import {mountMixedSlots} from "/tests/fixtures/archive-vnext/inkVNextMixedSlots.ts";
import {mountMixedInkRenderer} from "/tests/fixtures/archive-vnext/inkVNextMixedRenderer.ts";
import {createConfirmedInkStore} from "/tests/fixtures/archive-vnext/inkVNextStore.ts";

export function runMixedGestureSlotsRegression(world){
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  const ns="http://www.w3.org/2000/svg";
  let fail=false;
  const mounted=mountMixedSlots(world,(layer,body,doc)=>{
    if(fail&&body.id==="front")throw Error("late_failure");
    const g=doc.createElementNS(ns,layer==="ink"?"g":"text");g.setAttribute("data-content-id",body.id);return g;
  });
  const body=id=>({body:{id},hidden:false,groupId:null});
  const legacy=new Map([["back",body("back")],["front",body("front")]]);
  const note=id=>({id,layer:"legacy"}),ink=id=>({id,layer:"ink"});
  const install=(revision,seq,version,entries,inkBodies,legacyBodies=legacy)=>mounted.reconcile({revision,inkSequence:seq,legacyVersion:version,entries},{inkSequence:seq,legacyVersion:version,ink:inkBodies,legacy:legacyBodies});
  const original=new Map([["p",body("p")],["q",body("q")]]),entries=[note("back"),ink("p"),note("front"),ink("q")];
  install(1,1,1,entries,original);
  const source=world.querySelector('[data-content-id=p]'),survivor=world.querySelector('[data-content-id=q]'),slot=source.parentNode;
  const preview=document.createElementNS(ns,"g"),child=document.createElementNS(ns,"path");preview.appendChild(child);
  mounted.setInkPreview("p",preview);
  check(slot.firstChild===source&&slot.lastChild===preview&&source.getAttribute("display")==="none","source hidden; preview occupies original slot");
  install(1,2,1,entries,original);
  check(preview.parentNode===slot&&source.getAttribute("display")==="none","replay preserves preview");
  let denied=false;try{mounted.setInkPreview("front",document.createElementNS(ns,"g"))}catch{denied=true}
  check(denied,"legacy preview denied");
  mounted.setInkPreview("p",null);check(!preview.isConnected&&!source.hasAttribute("display"),"cancel restores same source");
  mounted.setInkPreview("p",preview);
  const replacement=new Map([["left",body("left")],["right",body("right")],["q",original.get("q")]]),
    next=[note("back"),ink("left"),ink("right"),note("front"),ink("q")],changed=new Map(legacy).set("front",body("front"));
  fail=true;let rejected=false;try{install(2,3,2,next,replacement,changed)}catch(e){rejected=String(e).includes("late_failure")}
  check(rejected&&preview.parentNode===slot&&source.getAttribute("display")==="none"&&mounted.get().revision===1,"late rejection leaves cut intact");
  fail=false;install(2,3,2,next,replacement,changed);
  check(!preview.isConnected&&!source.isConnected&&survivor.isConnected&&world.querySelector('[data-content-id=q]')===survivor,"committed cut replaces prediction; unrelated geometry retained");
  install(3,4,2,entries,original,changed);check(world.querySelector('[data-content-id=p]')&&!world.querySelector('[data-content-id=left]'),"restore exact slot");
  mounted.dispose();check(!world.childNodes.length,"cleanup");return true;
}

export function runMixedGestureRendererRegression(world){
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  const store=createConfirmedInkStore(),callbacks=new Map(),errors=[],listeners=new Set();
  let nonce=0,sequence=0,motion=null,cut;
  const clock={request(fn){callbacks.set(++nonce,fn);return nonce},cancel(id){callbacks.delete(id)}};
  const tick=()=>{const work=[...callbacks.values()];callbacks.clear();for(const fn of work)fn()};
  const publish=(...ids)=>{for(const fn of listeners)fn(new Set(ids),false)};
  const gesture={getMove:id=>id==="p"?motion??undefined:undefined,getCut:id=>id==="p"?cut:undefined,
    subscribeChanges(fn){listeners.add(fn);return()=>listeners.delete(fn)}};
  const meta={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,translation:[0,0],rotation:0};
  store.apply({type:"snapshot_begin",sequence:0,stroke_count:2});
  store.apply({type:"snapshot_part",sequence:0,records:[{id:"p",offset:0,points:[[0,0],[20,0]],stroke:meta},
    {id:"q",offset:0,points:[[0,20],[20,20]],stroke:meta}]});
  store.apply({type:"snapshot_end",sequence:0});
  const legacy=new Map([["note",{body:{id:"note"},hidden:false,groupId:null}]]);
  const mounted=mountMixedInkRenderer(world,store,{clock,localGestures:gesture,onError:e=>errors.push(String(e)),
    renderLegacy:(_body,doc)=>doc.createElementNS("http://www.w3.org/2000/svg","text")});
  const node=id=>world.querySelector('[data-ink-id="'+id+'"]');
  const ink=id=>({id,layer:"ink"}),note={id:"note",layer:"legacy"};
  const install=(revision,entries)=>mounted.install({revision,entries,inkSequence:sequence,legacyVersion:1},{version:1,items:legacy});
  const apply=(...effects)=>{const start=sequence+1;sequence+=effects.length;
    store.apply({type:"operations",head:sequence,through:sequence,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]})};
  install(1,[ink("p"),note,ink("q")]);
  const p=node("p"),q=node("q"),path=p.firstElementChild;
  motion={...store.get("p"),translation:[10,5]};publish("p");tick();
  check(p.getAttribute("transform")==="translate(10 5) rotate(0)"&&p.firstElementChild===path,"local move precedes commit; stable path");
  apply({type:"translate",stroke_id:"p",generation:1,dx:10,dy:5});motion=null;publish("p");tick();
  check(node("p")===p&&p.getAttribute("transform")==="translate(10 5) rotate(0)","move confirmation retains node");
  const fragment=(id,points)=>({...store.get("p"),id,generation:1,translation:[0,0],rotation:0,count:points.length,
    tail:{previous:null,points}});
  const left=fragment("left",[[10,5],[16,5]]),right=fragment("right",[[24,5],[30,5]]);
  cut=[left,right];publish("p","left","right");tick();
  check(p.getAttribute("display")==="none"&&node("left")&&node("right")&&store.get("p"),"local cut shown inside original slot before commit");
  cut=undefined;publish("p","left","right");tick();
  check(!p.hasAttribute("display")&&!node("left")&&!node("right"),"cancel returns authoritative source");
  cut=[left,right];publish("p","left","right");tick();
  const child=(id,points)=>({id,generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,finished:true,points});
  apply({type:"replace_fragments",stroke_id:"p",children:[child("left",[[10,5],[15,5]]),child("right",[[25,5],[30,5]])]});
  cut=undefined;publish("p","left","right");tick();
  check(p.getAttribute("display")==="none"&&node("left").firstElementChild.getAttribute("d")==="M10 5 L15 5"&&mounted.waiting(),"retired prediction keeps source hidden and confirmed coordinates until order");
  apply({type:"erase",stroke_id:"left",generation:1});publish("left");tick();
  check(!node("left")&&p.getAttribute("display")==="none","consumed preview child cannot resurrect while order is pending");
  install(2,[ink("right"),note,ink("q")]);tick();
  check(!p.isConnected&&!node("left")&&world.querySelectorAll('[data-ink-id="right"]').length===1&&node("q")===q,"commit replaces preview without duplicate or unrelated node replacement");
  check(!errors.length,"gesture renderer error: "+errors.join(","));
  mounted.dispose();check(!world.childNodes.length&&!callbacks.size&&!listeners.size,"gesture subscriptions disposed");return true;
}
