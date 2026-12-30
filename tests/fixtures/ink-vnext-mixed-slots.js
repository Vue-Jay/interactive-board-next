import {mountMixedSlots} from "/tests/fixtures/archive-vnext/inkVNextMixedSlots.ts";
export function runMixedSlotsRegression(world,makeInk){
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  const entry=(id,hidden=false,groupId=null)=>({body:{id,kind:"text",text:id},hidden,groupId});
  const pen=(id,x=1)=>({body:{id,generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,
    count:2,finished:true,translation:[0,0],rotation:0,tail:{previous:null,points:[[x,2],[3,4]]}},hidden:false,groupId:null});
  const a=entry("a"),b=entry("b",false,"g"),hidden=entry("hidden",true),p=pen("p");
  const ink=new Map([["p",p]]),legacy=new Map([["a",a],["b",b],["hidden",hidden]]);
  const identity=(id,layer)=>({id,layer});
  const initial=[identity("a","legacy"),identity("p","ink"),identity("hidden","legacy"),identity("b","legacy")];
  let calls=[],failure="",reenter=false;
  const mounted=mountMixedSlots(world,(layer,body,doc)=>{
    calls.push(body.id);
    if(reenter)mounted.reconcile(frame(1,1,1,initial),inventory(1,1,ink,legacy));
    if(body.id===failure)throw Error("fixture_render_failure");
    if(layer==="ink")return makeInk(doc,body);
    const node=doc.createElementNS("http://www.w3.org/2000/svg","text");node.textContent=body.text;return node;
  });
  const frame=(revision,inkSequence,legacyVersion,entries)=>({revision,inkSequence,legacyVersion,entries});
  const inventory=(inkSequence,legacyVersion,ink,legacy)=>({inkSequence,legacyVersion,ink,legacy});
  const install=(r,s,v,entries,i=ink,l=legacy)=>mounted.reconcile(frame(r,s,v,entries),inventory(s,v,i,l));
  const root=world.firstElementChild,ids=()=>[...root.children].map(n=>n.getAttribute("data-mixed-id")).join(",");
  const slot=id=>root.querySelector('[data-mixed-id="'+id+'"]');
  const rejects=(fn,reason)=>{const before=mounted.get(),dom=root.innerHTML;let error;try{fn()}catch(e){error=e}
    check(String(error).includes(reason),"expected "+reason+", got "+error);check(mounted.get()===before&&root.innerHTML===dom,"rejection changed confirmed DOM/order")};
  install(1,1,1,initial);
  check(ids()==="a,p,hidden,b"&&calls.join(",")==="a,p,b","initial interleaving and hidden callback");
  const aSlot=slot("a"),aNode=aSlot.firstChild,pSlot=slot("p"),pNode=pSlot.firstChild,bSlot=slot("b");
  check(slot("hidden").childNodes.length===0&&slot("hidden").getAttribute("display")==="none"&&bSlot.getAttribute("data-mixed-group")==="g","hidden/group metadata");
  calls=[];const reordered=[initial[3],initial[1],initial[2],initial[0]];
  const order=install(2,1,1,reordered);
  check(ids()==="b,p,hidden,a"&&slot("a")===aSlot&&aSlot.firstChild===aNode&&slot("p")===pSlot&&pSlot.firstChild===pNode&&!calls.length,"reorder preserves real nodes and geometry");
  check(install(2,1,1,reordered)===order&&!calls.length,"identical replay");
  rejects(()=>install(2,1,1,initial),"mixed_order_revision_conflict");
  rejects(()=>install(2,1,1,reordered,ink,new Map(legacy).set("a",entry("a"))),"mixed_slots_body_conflict");
  const moved=new Map([["p",pen("p",20)]]),changedLegacy=new Map(legacy).set("b",entry("b",false,"g2"));
  failure="b";
  rejects(()=>install(3,2,2,initial,moved,changedLegacy),"fixture_render_failure");
  check(pSlot.firstChild===pNode&&bSlot.getAttribute("data-mixed-group")==="g","late failure preserves previous nodes");
  failure="";reenter=true;
  rejects(()=>install(3,2,2,initial,moved,changedLegacy),"mixed_slots_unavailable");
  reenter=false;install(3,2,2,initial,moved,changedLegacy);
  check(pSlot===slot("p")&&pSlot.firstChild!==pNode&&aSlot.firstChild===aNode&&bSlot.getAttribute("data-mixed-group")==="g2","changed bodies replace only their content");
  const fragments=new Map([["q",pen("q")],["r",pen("r")]]),cut=[initial[0],identity("q","ink"),identity("r","ink"),initial[2],initial[3]];
  install(4,3,2,cut,fragments,changedLegacy);
  check(ids()==="a,q,r,hidden,b"&&!pSlot.isConnected&&aSlot.firstChild===aNode,"cut removes source and inserts both fragments");
  install(5,4,2,initial,ink,changedLegacy);
  check(ids()==="a,p,hidden,b"&&slot("p")!==pSlot&&aSlot.firstChild===aNode,"restore exact authoritative order");
  const intruder=world.ownerDocument.createElementNS("http://www.w3.org/2000/svg","g");
  root.appendChild(intruder);let refused=false;try{install(5,4,2,initial,ink,changedLegacy)}catch(e){refused=String(e).includes("mixed_slots_ownership")}
  check(refused,"external mutation refused");intruder.remove();
  mounted.dispose();check(!world.childNodes.length,"dispose removes owned root");
  return true;
}
