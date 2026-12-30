import {mountMixedInkRenderer} from "/tests/fixtures/archive-vnext/inkVNextMixedRenderer.ts";
import {createConfirmedInkStore} from "/tests/fixtures/archive-vnext/inkVNextStore.ts";
import {createLocalInkProjection} from "/tests/fixtures/archive-vnext/inkVNextLocal.ts";

export function runMixedLocalRegression(world){
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  const store=createConfirmedInkStore(),paint=new Map(),timers=new Map(),errors=[];
  let nonce=0,sequence=0,failLegacy=false;
  const clock={request(fn){paint.set(++nonce,fn);return nonce},cancel(id){paint.delete(id)}};
  const tick=()=>{const work=[...paint.values()];paint.clear();for(const fn of work)fn()};
  const local=createLocalInkProjection({store,author:"teacher",enqueue:async()=>{},
    newId:()=>"op"+(++nonce),clock:{set(fn,ms){timers.set(++nonce,{fn,ms});return nonce},clear(id){timers.delete(id)}},
    onError:e=>errors.push(String(e))});
  const body=(id,text)=>Object.freeze({body:Object.freeze({id,text}),hidden:false,groupId:null});
  const back=body("back","Back"),front=body("front","Front"),legacy=new Map([["back",back],["front",front]]);
  const mounted=mountMixedInkRenderer(world,store,{clock,localDraw:local,onError:e=>errors.push(String(e)),
    renderLegacy:(item,doc)=>{if(failLegacy)throw Error("late_legacy_failure");const node=doc.createElementNS("http://www.w3.org/2000/svg","text");node.textContent=item.text;return node}});
  const ink=id=>({id,layer:"ink"}),note=id=>({id,layer:"legacy"});
  const install=(revision,entries,version=1,items=legacy)=>mounted.install({revision,entries,inkSequence:sequence,legacyVersion:version},{version,items});
  const node=id=>world.querySelector('[data-ink-id="'+id+'"]');
  const pending=world.querySelector("[data-mixed-local-draw]");
  const apply=(...effects)=>{const start=sequence+1;sequence+=effects.length;
    store.apply({type:"operations",head:sequence,through:sequence,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]})};
  const begin=(id,points)=>({type:"begin",stroke_id:id,generation:1,author:"teacher",kind:"marker",color:"#123456",weight:3,points});
  store.apply({type:"snapshot_begin",sequence:0,stroke_count:0});store.apply({type:"snapshot_end",sequence:0});
  install(1,[note("back"),note("front")]);
  local.start({id:"p",kind:"marker",color:"#123456",weight:3},[0,0]);local.append("p",[[10,10],[20,20]]);tick();
  const original=node("p");check(original&&original.parentNode===pending&&!store.get("p"),"own geometry painted before server admission");
  check(original.firstElementChild.getAttribute("d")==="M0 0 L10 10 L20 20"&&original.getAttribute("opacity")==="0.32","local marker path");
  apply(begin("p",[[0,0],[10,10]]));tick();
  check(node("p")===original&&original.parentNode===pending&&original.firstElementChild.getAttribute("d").endsWith("L20 20"),"partial server echo cannot shorten local line");
  const order=[note("back"),ink("p"),note("front")];
  const changed=new Map(legacy).set("front",body("front","Changed"));
  failLegacy=true;let rejected=false;
  try{install(2,order,2,changed)}catch(error){rejected=String(error).includes("late_legacy_failure")}
  check(rejected&&original.parentNode===pending&&mounted.get().revision===1,"late failure preserves pending node and committed order");
  failLegacy=false;install(2,order,2,changed);
  check(node("p")===original&&original.parentNode.getAttribute("data-mixed-id")==="p"&&!pending.childNodes.length,"same node adopted into authoritative slot");
  check(world.querySelectorAll('[data-ink-id="p"]').length===1,"no duplicate marker");
  mounted.suspend();local.append("p",[[30,30]]);tick();
  check(original.firstElementChild.getAttribute("d").endsWith("L30 30"),"local drawing continues during reconnect");
  apply({type:"append",stroke_id:"p",generation:1,offset:2,points:[[20,20],[30,30]]});
  install(2,order,2,changed);tick();check(node("p")===original,"resume keeps same stroke");
  // An erased identity must not survive as a local prediction.
  apply({type:"erase",stroke_id:"p",generation:1});install(3,[note("back"),note("front")],2,changed);tick();
  check(!node("p")&&!pending.childNodes.length,"erased local identity cannot resurrect");
  check(!errors.length,"renderer error: "+errors.join(","));
  mounted.dispose();local.dispose();check(!world.childNodes.length&&!paint.size&&!timers.size,"owned nodes and timers released");
  return true;
}
