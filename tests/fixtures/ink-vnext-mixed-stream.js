import {createConfirmedInkStore} from "/tests/fixtures/archive-vnext/inkVNextStore.ts";
import {mountMixedInkRenderer} from "/tests/fixtures/archive-vnext/inkVNextMixedRenderer.ts";
import {createInkMixedOrderSync} from "/tests/fixtures/archive-vnext/inkVNextMixedWire.ts";

export function runMixedStreamingRegression(world){
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  const store=createConfirmedInkStore(),callbacks=new Map();let ticket=0;
  const clock={request(fn){callbacks.set(++ticket,fn);return ticket},cancel(id){callbacks.delete(id)}};
  const tick=()=>{const work=[...callbacks.values()];callbacks.clear();for(const fn of work)fn()};
  const meta=(author="teacher",kind="pen",count=1,finished=false)=>({generation:1,author,kind,color:"#123456",weight:3,count,finished,translation:[0,0],rotation:0});
  const idsFor=items=>items.map(([id,layer])=>({id,layer}));
  const entry=id=>Object.freeze({body:Object.freeze({id,text:id}),hidden:false,groupId:null});
  const legacy=new Map([["back",entry("back")],["front",entry("front")]]);
  let gets=0,enumerations=0,legacyCalls=0,failLegacy=false;
  const waiting=[],errors=[];
  const mounted=mountMixedInkRenderer(world,{...store,get(id){gets++;return store.get(id)},getIds(){enumerations++;return store.getIds()}},{clock,
    onWaiting:value=>waiting.push(value),onError:error=>errors.push(String(error)),renderLegacy(body,doc){
      legacyCalls++;if(failLegacy)throw Error("legacy_render_failure");
      const node=doc.createElementNS("http://www.w3.org/2000/svg","text");node.textContent=body.text;return node;
    }});
  const root=world.firstElementChild,slot=id=>root.querySelector('[data-mixed-id="'+id+'"]');
  const order=()=>[...root.children].map(node=>node.getAttribute("data-mixed-id"));
  const equal=(a,b,message)=>check(JSON.stringify(a)===JSON.stringify(b),message);
  let sequence=1;
  const apply=(...effects)=>{const start=sequence;sequence+=effects.length;
    store.apply({type:"operations",head:sequence-1,through:sequence-1,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]})};
  const unrelated=Array.from({length:998},(_,i)=>"s"+i);
  const snapshot=(head,x=0)=>{
    const records=[{id:"p",offset:0,points:[[x,0]],stroke:meta("teacher","marker")},
      {id:"q",offset:0,points:[[0,1]],stroke:meta("student")},
      ...unrelated.map(id=>({id,offset:0,points:[[10,10]],stroke:meta("teacher","pen",1,true)}))];
    store.apply({type:"snapshot_begin",sequence:head,stroke_count:records.length});
    store.apply({type:"snapshot_part",sequence:head,records});
    store.apply({type:"snapshot_end",sequence:head});sequence=head+1;
  };
  const initial=idsFor([["back","legacy"],["p","ink"],["front","legacy"],["q","ink"],...unrelated.map(id=>[id,"ink"])]);
  const frame=(revision,entries=initial,head=store.getSequence(),version=1)=>({revision,entries,inkSequence:head,legacyVersion:version});
  const install=(revision,entries=initial,head=store.getSequence(),version=1,items=legacy)=>mounted.install(frame(revision,entries,head,version),{version,items});
  const reject=(fn,reason)=>{const previous=mounted.get(),dom=root.innerHTML;let error;try{fn()}catch(e){error=e}
    check(String(error).includes(reason),"expected "+reason+", got "+error);check(mounted.get()===previous&&root.innerHTML===dom,"rejected frame mutated DOM")};
  snapshot(0);check(mounted.waiting()&&!root.children.length,"snapshot awaits order");
  install(1);check(!mounted.waiting(),"initial order installed");equal(order(),initial.map(e=>e.id),"exact mixed order");
  const p=slot("p").firstElementChild,q=slot("q").firstElementChild,back=slot("back").firstElementChild;
  const untouched=slot("s997").firstElementChild.firstElementChild,untouchedD=untouched.getAttribute("d");
  const base=mounted.metrics();gets=0;enumerations=0;
  for(let i=0;i<150;i++)apply({type:"append",stroke_id:"p",generation:1,offset:i+1,points:[[i+1,0]]},
    {type:"append",stroke_id:"q",generation:1,offset:i+1,points:[[i+1,1]]});
  check(callbacks.size===1,"interleaved pen packets coalesce");tick();
  check(mounted.metrics().reconciles===base.reconciles&&mounted.metrics().updates===base.updates+2&&gets===2,"only two dirty strokes updated; no inventory walk");
  check(enumerations===150,"constant-time membership reference checks");
  check(slot("p").firstElementChild===p&&slot("q").firstElementChild===q,"stable geometry nodes");
  check(p.childElementCount===2&&q.childElementCount===2&&p.getAttribute("opacity")==="0.32","real segmented marker and pen paths");
  const sealed=p.firstElementChild,sealedD=sealed.getAttribute("d");
  for(let i=150;i<200;i++)apply({type:"append",stroke_id:"p",generation:1,offset:i+1,points:[[i+1,0]]},
    {type:"append",stroke_id:"q",generation:1,offset:i+1,points:[[i+1,1]]});
  tick();check(p.firstElementChild===sealed&&sealed.getAttribute("d")===sealedD,"append preserves sealed prefix");
  check(untouched.getAttribute("d")===untouchedD&&legacyCalls===2,"unrelated ink and legacy untouched");
  apply({type:"finish",stroke_id:"p",generation:1,offset:201},{type:"finish",stroke_id:"q",generation:1,offset:201});
  apply({type:"translate",stroke_id:"p",generation:1,dx:10,dy:15});tick();
  check(p.getAttribute("transform")==="translate(10 15) rotate(0)"&&sealed.getAttribute("d")===sealedD,"move updates transform only");
  const beforeCut=store.getSequence(),beforeDom=root.innerHTML;
  const child=(id,x)=>({id,generation:1,author:"teacher",kind:"marker",color:"#123456",weight:3,finished:true,points:[[x,0],[x+1,0]]});
  apply({type:"replace_fragments",stroke_id:"p",children:[child("left",0),child("right",20)]});
  tick();check(mounted.waiting()&&root.innerHTML===beforeDom,"cut waits for complete coherent order");
  const cutHead=store.getSequence(),cut=[initial[0],{id:"left",layer:"ink"},{id:"right",layer:"ink"},...initial.slice(2)];
  reject(()=>install(1,initial,beforeCut),"mixed_renderer_ink_fence");
  // Geometry keeps arriving while the server order is in transit. An order
  // newer than the last membership change still matches the current store.
  apply({type:"translate",stroke_id:"q",generation:1,dx:5,dy:6});
  tick();check(q.getAttribute("transform")==="translate(5 6) rotate(0)"&&p.isConnected&&mounted.waiting(),"unrelated movement continues while order is pending");
  install(2,cut,cutHead);
  equal(order(),cut.map(e=>e.id),"atomic mixed cut replaces source in position");
  check(!p.isConnected&&slot("q").firstElementChild===q&&q.getAttribute("transform")==="translate(5 6) rotate(0)","surviving motion reconciled without node replacement");
  apply({type:"restore_stroke",stroke_id:"p",removed:["left","right"],stroke:{id:"p",...meta("teacher","marker",2,true),generation:3,points:[[0,0],[20,0]]}});
  install(3);equal(order(),initial.map(e=>e.id),"restore original interleaving");
  check(slot("back").firstElementChild===back&&slot("q").firstElementChild===q,"restore leaves unrelated slots intact");
  const changed=new Map(legacy).set("front",entry("front"));failLegacy=true;
  reject(()=>install(3,initial,store.getSequence(),2,changed),"legacy_render_failure");failLegacy=false;
  install(3,initial,store.getSequence(),2,changed);
  const restored=slot("p").firstElementChild;
  snapshot(store.getSequence()+1,123);tick();check(mounted.waiting(),"replacement snapshot requires order fence");
  install(3,initial,store.getSequence(),2,changed);
  check(slot("p").firstElementChild===restored&&restored.firstElementChild.getAttribute("d")==="M123 0 L123 0","snapshot geometry resynchronized in stable node");
  check(!errors.length&&waiting.includes(true)&&waiting.includes(false),"waiting notifications and no hidden errors");
  const metrics=mounted.metrics();mounted.dispose();check(!world.childNodes.length&&!callbacks.size,"dispose owns only mixed root and subscriptions");
  return {interleavedPackets:400,initialStrokes:1000,reconciles:metrics.reconciles,frames:metrics.frames,updates:metrics.updates,wireRenderer:runWireRendererRegression(world)};
}

// Transport-shaped control replies feed the real store and SVG adapter.
// Local fake socket scheduling is intentional; real WebSocket/PG acceptance
// belongs to the separate server integration suite.
function runWireRendererRegression(world){
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  const store=createConfirmedInkStore(),sent=[],errors=[],timers=new Map(),paint=new Map();let nonce=0;
  const legacy={version:1,items:new Map([["note",{body:{id:"note"},hidden:false,groupId:null}]])};
  const renderer=mountMixedInkRenderer(world,store,{clock:{request(fn){paint.set(++nonce,fn);return nonce},cancel(id){paint.delete(id)}},
    renderLegacy:(_body,doc)=>doc.createElementNS("http://www.w3.org/2000/svg","text")});
  const sync=createInkMixedOrderSync({sequence:()=>store.getSequence(),canSend:()=>true,send:frame=>sent.push(frame),
    schedule:(fn,ms)=>{timers.set(++nonce,{fn,ms});return nonce},cancel:id=>timers.delete(id),onFailure:reason=>errors.push(reason),
    onFrame:frame=>{try{if(frame)renderer.install(frame,legacy);else renderer.suspend()}catch(error){errors.push(String(error))}}});
  let known=store.getIds();
  const unsub=store.subscribeChanges((_keys,snapshot)=>{const ids=store.getIds();sync.geometryAdvanced(snapshot||ids!==known);known=ids});
  const reply=(head,revision,entries)=>sync.receive({type:"mixed_order",request_id:sent.at(-1).request_id,status:"ready",
    order:{inkSequence:head,revision,legacyVersion:1,entries}});
  const note={id:"note",layer:"legacy"},ink={id:"live",layer:"ink"};
  store.apply({type:"snapshot_begin",sequence:0,stroke_count:0});store.apply({type:"snapshot_end",sequence:0});
  sync.caughtUp();reply(1,1,[note,ink]);check(!world.querySelector('[data-ink-id="live"]'),"future order cannot paint early");
  const apply=(sequence,effect)=>store.apply({type:"operations",head:sequence,through:sequence,batches:[[{sequence,effect}]]});
  apply(1,{type:"begin",stroke_id:"live",generation:1,author:"student",kind:"pen",color:"#123456",weight:3,points:[[0,0]]});
  const live=world.querySelector('[data-ink-id="live"]');check(live&&!renderer.waiting(),"wire reply reached real renderer through geometry barrier");
  reply(1,1,[note,ink]);const requests=sent.length;
  apply(2,{type:"append",stroke_id:"live",generation:1,offset:1,points:[[10,20]]});
  for(const fn of [...paint.values()])fn();paint.clear();
  check(sent.length===requests&&live.firstElementChild.getAttribute("d")==="M0 0 L10 20","geometry streams without order round trip");
  apply(3,{type:"erase",stroke_id:"live",generation:1});check(live.isConnected&&renderer.waiting(),"erase waits for coherent order");
  reply(3,2,[note]);check(!live.isConnected&&!renderer.waiting(),"committed wire erase removes source");
  check(!errors.length,"wire/renderer callback failure: "+errors.join(","));
  unsub();sync.reset();renderer.dispose();check(!world.childNodes.length&&!timers.size,"wire renderer cleanup");return true;
}
