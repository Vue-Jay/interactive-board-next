import {startBoardPair,decodeMotion} from '/src/boardPair.ts';

export async function testBoardPair(assert){
  const packet=new DataView(new ArrayBuffer(24));
  packet.setUint32(0,7);
  assert(!decodeMotion(packet.buffer,7),'Replay accepted');
  assert(!decodeMotion(packet.buffer.slice(1),0),'Short packet accepted');
  packet.setFloat64(8,NaN);
  assert(!decodeMotion(packet.buffer,0),'Non-finite coordinate accepted');
  // Keep all five lessons open during a simultaneous bidirectional burst.
  const rooms=Array.from({length:5},(_,i)=>createLesson(i,assert));
  try{
    await Promise.all(rooms.map(room=>room.ready()));
    for(let frame=0;frame<45;frame++){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      for(const room of rooms)room.draw(frame);
    }
    const results=await Promise.all(rooms.map(room=>room.check()));
    return {transport:results.every(r=>r.direct)?'direct':'fallback',lessons:results};
  }finally{for(const room of rooms)room.close()}
}

function createLesson(room,assert){
  // Real browser SCTP/DTLS, with local ICE and no external STUN service.
  let unavailable=false,direct=false;
  const signals=new Map(),clients=new Map(),open=new Set(),received=[],returned=[];
  const join=(me,peer)=>startBoardPair(me,peer,async body=>{
    if(body.leave){clients.delete(me);unavailable=true;return {}}
    clients.set(me,body.client);
    if(body.kind)signals.set(me,{type:body.kind,sdp:body.sdp});
    return {target:clients.get(peer),signal:signals.get(peer)};
  },point=>(me==='b'?received:returned).push(point),online=>online?open.add(me):open.delete(me),[]);
  const a=join('a','b'),b=join('b','a');
  async function until(fn){
    const limit=performance.now()+12000;
    while(!fn()&&performance.now()<limit)await new Promise(r=>setTimeout(r,30));
    assert(fn(),`Peer motion timed out: clients=${clients.size} open=${open.size} signals=${[...signals.values()].map(s=>s.type+':'+(s.sdp.match(/a=candidate/g)||[]).length)}`);
  }
  return {
    async ready(){
      assert(!a.send({x:1,y:1,mode:0,stroke:1}),'Must fall back before connection');
      await until(()=>open.size===2||unavailable);
      if(unavailable){
        assert(!a.send({x:1,y:1,mode:0,stroke:1})&&!open.size,'Fallback on restricted network');
        return;
      }
      for(let i=0;i<200;i++)a.send({x:i,y:-2.5,mode:1,stroke:12});
      await until(()=>received.length>0);
      assert(received.length===1&&received[0].points.length===32&&received[0].x===199&&received[0].y===-2.5&&received[0].stroke===12,'Latest sample lost');
      received.length=0;
      direct=true;
    },
    draw(frame){
      if(!direct)return;
      for(let i=0;i<4;i++){
        assert(a.send({x:frame*4+i,y:room,mode:1,stroke:100+room}),'Teacher disconnected');
        assert(b.send({x:-frame*4-i,y:room,mode:2,stroke:200+room}),'Student disconnected');
      }
    },
    async check(){
      if(direct){
        await until(()=>received.length>1&&returned.length>1);
        for(const [list,base,mode] of [[received,100,1],[returned,200,2]]){
          assert(list.every((p,i)=>p.stroke===base+room&&p.mode===mode&&p.y===room&&
            p.points.every(([,y])=>y===room)&&(!i||list[i-1].seq<p.seq)),'Cross-board packet or stale preview');
        }
      }
      return {direct,teacherFrames:received.length,studentFrames:returned.length};
    },
    close(){
      a.stop();b.stop();
      assert(!a.send({x:1,y:1,mode:0,stroke:1})&&!open.size,'Fallback after close');
    }
  };
}
