// Both document formats share this transient lane. No peer frame can mutate a
// board, impersonate another participant, or acknowledge a durable operation.
export type Motion = { x:number; y:number; mode:number; stroke:number };
type Segment=Motion & {points:[number,number][]};
export type Exchange = (body:Record<string,unknown>)=>Promise<{
  target?:string; signal?:RTCSessionDescriptionInit;
}>;
const valid=(n:number)=>Number.isFinite(n)&&Math.abs(n)<=1e8;
export function decodeMotion(packet:unknown, previous:number){
  if(!(packet instanceof ArrayBuffer)||packet.byteLength<24||packet.byteLength>520||(packet.byteLength-8)%16!==0)return;
  const data=new DataView(packet);
  const seq=data.getUint32(0),mode=data.getUint8(4),stroke=data.getUint16(6);
  if(seq<=previous||mode>3)return;
  const points:[number,number][]=[];
  for(let offset=8;offset<packet.byteLength;offset+=16){
    const x=data.getFloat64(offset),y=data.getFloat64(offset+8);
    if(!valid(x)||!valid(y))return;
    points.push([x,y]);
  }
  const [x,y]=points[points.length-1];
  return {seq,mode,stroke,x,y,points};
}

export function startBoardPair(me:string,peer:string,exchange:Exchange,
  receive:(motion:Segment)=>void,status:(online:boolean)=>void,
  iceServers:RTCIceServer[]=[{urls:"stun:stun.l.google.com:19302"}]){
  const client=crypto.randomUUID(), offerer=me<peer;
  let pc:RTCPeerConnection|undefined,channel:RTCDataChannel|undefined;
  let stopped=false,target="",seq=0,previous=0,frame=0,lastSent=0;
  let pending:Segment|undefined,latest:Segment|undefined;
  let timer:number,deadline:number,lease:number;
  const request=(body:Record<string,unknown>={})=>exchange({peer,client,...body});
  function stop(){
    if(stopped)return;
    stopped=true;
    clearTimeout(timer);clearTimeout(deadline);clearTimeout(lease);
    cancelAnimationFrame(frame);
    channel?.close();pc?.close();status(false);
    void request({leave:true}).catch(()=>{});
  }
  function attach(dc:RTCDataChannel){
    if(stopped||channel||dc.label!=="board-motion"){dc.close();return}
    channel=dc;
    dc.binaryType="arraybuffer";
    dc.onopen=()=>{if(!stopped){clearTimeout(deadline);status(true)}};
    dc.onclose=dc.onerror=stop;
    dc.onmessage=event=>{
      if(stopped)return;
      const point=decodeMotion(event.data,previous);
      if(!point)return;
      previous=point.seq;
      if(point.mode&&latest?.stroke===point.stroke&&latest.mode===point.mode)
        point.points=latest.points.concat(point.points).slice(-64);
      latest=point;
      schedule();
    };
  }
  function schedule(){
    if(!frame&&!stopped)frame=requestAnimationFrame(flush);
  }
  function flush(now:number){
    frame=0;
    if(stopped)return;
    if(latest){receive(latest);latest=undefined}
    if(!pending||channel?.readyState!=="open")return;
    if(now-lastSent<15){schedule();return}
    const {points,mode,stroke}=pending;
    pending=undefined;
    if(channel.bufferedAmount>4096)return;
    const packet=new DataView(new ArrayBuffer(8+16*points.length));
    packet.setUint32(0,++seq);packet.setUint8(4,mode);packet.setUint16(6,stroke);
    points.forEach(([x,y],i)=>{
      packet.setFloat64(8+i*16,x);packet.setFloat64(16+i*16,y);
    });
    try{channel.send(packet.buffer);lastSent=now}catch{stop()}
  }
  async function local(conn:RTCPeerConnection,description:RTCSessionDescriptionInit){
    await conn.setLocalDescription(description);
    // Single bounded SDP exchange. No per-candidate requests or TURN.
    if(conn.iceGatheringState!=="complete")await new Promise<void>(resolve=>{
      const finish=()=>{clearTimeout(timeout);conn.onicegatheringstatechange=null;resolve()};
      const timeout=window.setTimeout(finish,2300);
      conn.onicegatheringstatechange=()=>{if(conn.iceGatheringState==="complete")finish()};
    });
    if(!stopped&&conn.localDescription){
      const {type:kind,sdp}=conn.localDescription;
      if(!sdp.includes("a=candidate:")){stop();return}
      const result=await request({target,kind,sdp});
      if(result.target!==target)stop();
    }
  }
  async function poll(){
    try{
      const result=await request();
      if(stopped)return;
      if(target&&result.target!==target){stop();return}
      if(result.target){
        clearTimeout(lease);lease=window.setTimeout(stop,9500);
        if(!pc){
          target=result.target;
          deadline=window.setTimeout(stop,18000);
          const conn=pc=new RTCPeerConnection({iceServers});
          conn.onconnectionstatechange=()=>{
            if(["failed","closed","disconnected"].includes(conn.connectionState))stop();
          };
          if(offerer){
            attach(conn.createDataChannel("board-motion",{ordered:false,maxRetransmits:0}));
            await local(conn,await conn.createOffer());
          }else conn.ondatachannel=e=>attach(e.channel);
        }
        if(!stopped&&result.signal&&!pc.remoteDescription){
          if(result.signal.type!==(offerer?"answer":"offer")){stop();return}
          await pc.setRemoteDescription(result.signal);
          if(!offerer)await local(pc,await pc.createAnswer());
        }
      }
      if(!stopped)timer=window.setTimeout(poll,channel?.readyState==="open"?4000:target?550:4000);
    }catch{stop()}
  }
  void poll();
  return {stop,send(point:Motion){
    // Let the existing server cursor take over while the direct lane is congested.
    if(stopped||channel?.readyState!=="open"||channel.bufferedAmount>4096||!valid(point.x)||!valid(point.y))return false;
    if(!point.mode||pending?.stroke!==point.stroke||pending.mode!==point.mode)
      pending={...point,points:[]};
    if(pending.points.length===32)pending.points.shift();
    pending.points.push([point.x,point.y]);
    schedule();return true;
  }};
}
