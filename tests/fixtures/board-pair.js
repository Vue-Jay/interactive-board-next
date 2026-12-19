import {startBoardPair,decodeMotion} from '/src/boardPair.ts';

export async function testBoardPair(assert){
  const packet=new DataView(new ArrayBuffer(24));
  packet.setUint32(0,7);
  assert(!decodeMotion(packet.buffer,7),'Replay accepted');
  assert(!decodeMotion(packet.buffer.slice(1),0),'Short packet accepted');
  packet.setFloat64(8,NaN);
  assert(!decodeMotion(packet.buffer,0),'Non-finite coordinate accepted');
  // Real browser SCTP/DTLS, with local ICE and no external STUN service.
  let unavailable=false;
  const signals=new Map(),clients=new Map(),open=new Set(),received=[];
  const join=(me,peer)=>startBoardPair(me,peer,async body=>{
    if(body.leave){clients.delete(me);unavailable=true;return {}}
    clients.set(me,body.client);
    if(body.kind)signals.set(me,{type:body.kind,sdp:body.sdp});
    return {target:clients.get(peer),signal:signals.get(peer)};
  },point=>received.push(point),online=>online?open.add(me):open.delete(me),[]);
  const a=join('a','b'),b=join('b','a');
  async function until(fn){
    const limit=performance.now()+12000;
    while(!fn()&&performance.now()<limit)await new Promise(r=>setTimeout(r,30));
    assert(fn(),`Peer motion timed out: clients=${clients.size} open=${open.size} signals=${[...signals.values()].map(s=>s.type+':'+(s.sdp.match(/a=candidate/g)||[]).length)}`);
  }
  try{
    assert(!a.send({x:1,y:1,mode:0,stroke:1}),'Must fall back before connection');
    await until(()=>open.size===2||unavailable);
    if(unavailable){
      assert(!a.send({x:1,y:1,mode:0,stroke:1})&&!open.size,'Fallback on restricted network');
      return 'fallback';
    }
    for(let i=0;i<200;i++)a.send({x:i,y:-2.5,mode:1,stroke:12});
    await until(()=>received.length>0);
    assert(received.length===1&&received[0].points.length===32&&received[0].x===199&&received[0].y===-2.5&&received[0].stroke===12,'Latest sample lost');
  }finally{a.stop();b.stop()}
  assert(!a.send({x:1,y:1,mode:0,stroke:1})&&!open.size,'Fallback after close');
  return 'direct';
}
