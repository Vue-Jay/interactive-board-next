// Test fixture only. Sample every twentieth appended point, without logging
// tokens, full strokes, or walking the background scene during input.
export function createPhaseTrace(surface, getSession, probe, clock=()=>performance.now(), frame=requestAnimationFrame){
  let trace=null;
  const sampled=offset=>offset>0&&offset%20===0;
  const key=(id,offset)=>`${id}:${offset}`;
  function capture(id,offset){
    const name=key(id,offset);
    if(!trace.rows[name]){
      if(Object.keys(trace.rows).length>=256)throw Error("ink_phase_trace_capacity");
      trace.rows[name]={};
    }
    return trace.rows[name];
  }
  surface.addEventListener("pointermove",()=>{
    if(!trace?.own)return;
    const stroke=getSession().get(trace.own);
    if(stroke&&sampled(stroke.count))capture(trace.own,stroke.count).pointer=clock();
  },true);
  function wrapSocket(socket){
    const send=socket.send.bind(socket);
    socket.send=value=>{
      if(trace&&typeof value==="string"){
        const stamp=clock(),packet=JSON.parse(value);
        if(packet.type==="submit")for(const op of packet.operations){
          if(op.type!=="append"||op.stroke_id!==trace.own)continue;
          for(let offset=op.offset;offset<op.offset+op.points.length;offset++)if(sampled(offset)){
            const row=capture(op.stroke_id,offset);
            row.wire=stamp;row.op=op.op_id;
          }
        }
      }
      return send(value);
    };
    socket.addEventListener("message",event=>{
      if(!trace||typeof event.data!=="string")return;
      const stamp=clock(),packet=JSON.parse(event.data);
      if(packet.type!=="operations")return;
      for(const batch of packet.batches)for(const record of batch){
        const op=record.effect,id=op.stroke_id;
        if(op.type!=="append"||id===trace.own||!trace.ids.has(id))continue;
        for(let offset=op.offset;offset<op.offset+op.points.length;offset++)if(sampled(offset)){
          const row=capture(id,offset);
          row.received=stamp;row.sequence=record.sequence;
          trace.pending.push({id,offset,row});
        }
      }
    });
    return socket;
  }
  function start(ids,own){
    if(trace)throw Error("ink_phase_trace_already_active");
    const state={ids:new Set(ids),own,rows:Object.create(null),pending:[],unbind:null};
    trace=state;
    // Registered after the actual renderer subscription. Its frame callback
    // is scheduled before ours; check the real SVG path endpoint in our frame.
    state.unbind=getSession().subscribeChanges(keys=>{
      const ready=[],waiting=[];
      for(const entry of state.pending){
        if(keys.has(entry.id)&&getSession().get(entry.id)?.count>entry.offset){
          entry.row.applied=clock();ready.push(entry);
        }else waiting.push(entry);
      }
      state.pending=waiting;
      if(ready.length)frame(()=>{
        for(const entry of ready){
          const stroke=probe([entry.id])[0];
          if(stroke?.drawn&&stroke.count>entry.offset)entry.row.dom=clock();
        }
      });
    });
  }
  function end(){
    if(!trace)throw Error("ink_phase_trace_not_active");
    const state=trace;trace=null;state.unbind();return state.rows;
  }
  return {wrapSocket,start,end};
}
