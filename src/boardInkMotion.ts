import type {Item,Point,StickerInk} from "./boardModel";

export const INK_MOTION_CHECKPOINT_MS=125;
const FRAME_MS=34, MAX_CHANGES=256, MAX_POINTS=5000, MAX_CLIENTS=64;
export const INK_MOTION_GRACE_MS=60000;
type InkShape={kind:"pen"|"marker";id:string;x:number;y:number;width:number;height:number;color:string;weight:number;points:Point[];rotation?:number;hidden?:boolean;locked?:boolean;createdBy?:string;groupId?:string};
type StickerShape={kind:"sticky";id:string;stickerInk:StickerInk[];stroke_id?:string};
export type MotionShape=InkShape|StickerShape;
type Tail={kind:"tail";id:string;count:number;keep:number;from_x:number;from_y:number;x:number;y:number;width:number;height:number;points:Point[]};
type Change={id:string;index:number;seq:number;value:MotionShape|Tail|null};
type FullChange=Omit<Change,"value">&{value:MotionShape|null};
export type InkMotionPacket={type:"ink_motion";client_id:string;gesture:string;base_version:number;seq:number;x:number;y:number;changes:Change[]};
export type InkMotionAck={type:"ink_motion_ack";client_id:string;seq:number;version:number};
export type RemoteInkMotion=(InkMotionPacket|InkMotionAck)&{user_id:string;name:string;role:"owner"|"editor"|"viewer";sent_at:number};
type Send=(packet:InkMotionPacket|InkMotionAck,actionAt?:number)=>boolean;
const motionClock=()=>globalThis.performance?.now?.()??Date.now();
const ink=(item:Item|MotionShape|undefined):item is Item&{kind:"pen"|"marker"}=>item?.kind==="pen"||item?.kind==="marker";
function shape(item:Item):MotionShape|undefined{
  if(item.kind==="sticky")return {kind:"sticky",id:item.id,stickerInk:item.stickerInk??[]};
  if(!ink(item)||!item.points?.length)return undefined;
  return {id:item.id,kind:item.kind,x:item.x,y:item.y,width:item.width,height:item.height,
    color:item.color??"#000000",weight:item.weight??3,points:item.points,
    ...(item.rotation!==undefined?{rotation:item.rotation}:{}),
    ...(item.hidden!==undefined?{hidden:item.hidden}:{}),
    ...(item.locked!==undefined?{locked:item.locked}:{}),
    ...(item.createdBy?{createdBy:item.createdBy}:{}),...(item.groupId?{groupId:item.groupId}:{})};
}
function same(a:MotionShape|undefined,b:MotionShape|undefined):boolean{
  if(a===b)return true;
  if(!a||!b||a.id!==b.id||a.kind!==b.kind)return false;
  if(a.kind==="sticky"&&b.kind==="sticky"){
    if(a.stroke_id!==b.stroke_id)return false;
    if(a.stickerInk===b.stickerInk)return true;
    return a.stickerInk.length===b.stickerInk.length&&a.stickerInk.every((s,i)=>{
      const t=b.stickerInk[i];return s.id===t.id&&s.kind===t.kind&&s.color===t.color&&s.weight===t.weight&&samePoints(s.points,t.points);
    });
  }
  if(a.kind==="sticky"||b.kind==="sticky")return false;
  return a.x===b.x&&a.y===b.y&&a.width===b.width&&a.height===b.height&&a.color===b.color&&a.weight===b.weight&&
    (a.rotation??0)===(b.rotation??0)&&!!a.hidden===!!b.hidden&&!!a.locked===!!b.locked&&a.groupId===b.groupId&&samePoints(a.points,b.points);
}
const sameStickerStroke=(a:StickerInk|undefined,b:StickerInk|undefined):boolean=>
  a===b||!!a&&!!b&&a.id===b.id&&a.kind===b.kind&&a.color===b.color&&a.weight===b.weight&&samePoints(a.points,b.points);
const stickerStroke=(item:Item|undefined,id:string)=>item?.kind==="sticky"?item.stickerInk?.find(s=>s.id===id):undefined;
const stickerPrefix=(longer:StickerInk|undefined,shorter:StickerInk|undefined):boolean=>
  !!longer&&!!shorter&&longer.id===shorter.id&&longer.kind===shorter.kind&&longer.color===shorter.color&&longer.weight===shorter.weight&&
  longer.points.length>shorter.points.length&&shorter.points.every((p,i)=>p.x===longer.points[i].x&&p.y===longer.points[i].y);
const stickerKey=(sheet:string,stroke:string)=>sheet+"\u0000"+stroke;
function samePoints(a:Point[],b:Point[]):boolean{
  return a===b||a.length===b.length&&a.every((p,i)=>p.x===b[i].x&&p.y===b[i].y);
}
const round=(n:number)=>Math.round(n*100)/100;
// Only drawing gestures grow the same permanent ID. Compare world points,
// not the moving bounding box used by the normalized ink representation.
function savedContainsDrawingPrefix(saved:MotionShape|undefined,preview:MotionShape|null):boolean{
 if(!saved||!preview||saved.kind==="sticky"||preview.kind==="sticky"||saved.kind!==preview.kind||
    saved.id!==preview.id||saved.color!==preview.color||saved.weight!==preview.weight||
    (saved.rotation??0)!==(preview.rotation??0)||!!saved.hidden!==!!preview.hidden||
    !!saved.locked!==!!preview.locked||saved.groupId!==preview.groupId||
    saved.createdBy!==preview.createdBy||saved.points.length<=preview.points.length)return false;
 return preview.points.every((p,i)=>round(p.x+preview.x)===round(saved.points[i].x+saved.x)&&
   round(p.y+preview.y)===round(saved.points[i].y+saved.y));
}
function compact(old:MotionShape|undefined,next:MotionShape):MotionShape|Tail{
  if(!old||old.kind==="sticky"||next.kind==="sticky"||old.kind!==next.kind||
      old.color!==next.color||old.weight!==next.weight||old.rotation!==next.rotation||old.hidden!==next.hidden||
      old.locked!==next.locked||old.groupId!==next.groupId||old.createdBy!==next.createdBy||old.points.length<64)return next;
  let keep=0;
  while(keep<Math.min(old.points.length,next.points.length)){
    const p=old.points[keep],q=next.points[keep];
    if(round(p.x+old.x-next.x)!==q.x||round(p.y+old.y-next.y)!==q.y)break;
    keep++;
  }
  if(keep<48)return next;
  return {kind:"tail",id:next.id,count:old.points.length,keep,from_x:old.x,from_y:old.y,
    x:next.x,y:next.y,width:next.width,height:next.height,points:next.points.slice(keep)};
}
function expandTail(old:MotionShape|undefined,tail:Tail):InkShape|undefined{
  if(!old||old.kind==="sticky"||old.points.length!==tail.count||old.x!==tail.from_x||old.y!==tail.from_y||
     !Number.isSafeInteger(tail.keep)||tail.keep<1||tail.keep>tail.count||tail.keep+tail.points.length>MAX_POINTS)return;
  return {...old,x:tail.x,y:tail.y,width:tail.width,height:tail.height,
    points:old.points.slice(0,tail.keep).map(p=>({x:round(p.x+old.x-tail.x),y:round(p.y+old.y-tail.y)})).concat(tail.points)};
}
export function inkMotionChanges(before:Item[],after:Item[],scopeEraser=false):Omit<FullChange,"seq">[]{
  const old=new Map(before.map(item=>[item.id,item])),next=new Set(after.map(item=>item.id));
  const changes:Omit<FullChange,"seq">[]=[];
  before.forEach((item,index)=>{if(ink(item)&&!next.has(item.id))changes.push({id:item.id,index,value:null})});
  after.forEach((item,index)=>{
    const previous=old.get(item.id);
    if(item===previous)return;
    const value=shape(item);
    if(!value||value.kind==="sticky"&&(!previous||previous.kind!=="sticky"||previous.stickerInk===item.stickerInk))return;
    if(scopeEraser&&value.kind==="sticky"&&previous?.kind==="sticky"){
      const oldMarks=new Map((previous.stickerInk??[]).map(s=>[s.id,s]));
      const nextMarks=new Map(value.stickerInk.map(s=>[s.id,s]));
      for(const id of oldMarks.keys())if(!nextMarks.has(id)){
        changes.push({id:item.id,index,value:{kind:"sticky",id:item.id,stroke_id:id,stickerInk:[]}});
      }
      for(const [id,stroke] of nextMarks)if(!sameStickerStroke(oldMarks.get(id),stroke)){
        changes.push({id:item.id,index,value:{kind:"sticky",id:item.id,stroke_id:id,stickerInk:[stroke]}});
      }
      return;
    }
    if(!same(previous?shape(previous):undefined,value))changes.push({id:item.id,index,value});
  });
  return changes;
}
/** Coalesce actual permanent object changes, not pointer previews. Each saved
 * array carries the exact motion watermark it contains. No extra socket. */
export function createInkMotionSender(clientId:string,send:Send,enabled:()=>boolean,version:()=>number,
  supportsStickerStroke:()=>boolean=()=>false,supportsStickerErase:()=>boolean=()=>false){
  let seq=0,lastSentAt=0,lastAck=0,lastGesture="",position:Point={x:0,y:0};
  let timer:ReturnType<typeof setTimeout>|undefined;
  let ackTimer:ReturnType<typeof setTimeout>|undefined;
  let quietReplay:ReturnType<typeof setTimeout>|undefined,quietWatermark=0;
  const cancelQuietReplay=()=>{clearTimeout(quietReplay);quietReplay=undefined;quietWatermark=0;};
  let pendingAck:InkMotionAck|undefined,ackFailures=0;
  const flushAck=()=>{
    clearTimeout(ackTimer);ackTimer=undefined;
    if(!pendingAck||!enabled()){pendingAck=undefined;ackFailures=0;return;}
    if(send(pendingAck)){
      lastAck=Math.max(lastAck,pendingAck.seq);
      pendingAck=undefined;ackFailures=0;return;
    }
    // A full socket buffer may reject the final watermark even though the
    // durable revision succeeded. Retry without needing another user edit.
    if(++ackFailures<=6)ackTimer=setTimeout(flushAck,Math.min(100*2**(ackFailures-1),1000));
    else{pendingAck=undefined;ackFailures=0;}
  };
  const queue=new Map<string,FullChange>(),wire=new Map<string,MotionShape>();
  const watermarks=new WeakMap<Item[],number>();
  let sends=0,actionAt=0,motionFailures=0,queuedBase=0;
  // A full frame is an independent recovery point. Short strokes are
  // cheap enough to send independently; cap longer tail chains at 3.
  const tailDepth=new Map<string,number>();
  const flush=()=>{
    clearTimeout(timer);timer=undefined;
    if(!queue.size||!enabled()){queue.clear();wire.clear();tailDepth.clear();motionFailures=0;return;}
    const queued=[...queue.values()].sort((a,b)=>a.seq-b.seq||a.index-b.index);
    // Keep the legacy packet on small sheets for older receivers. A filled
    // sheet cannot fit the old count/byte limits; send just the active stroke
    // when the server negotiated the bounded extension. New erasers already
    // supply scoped changes; old servers retain the full-sheet fallback.
    const all=queued.map(change=>{
      const value=change.value;
      if(value?.kind!=="sticky"||lastGesture.startsWith("erase:")||lastGesture===value.id||
         !supportsStickerStroke()||(value.stickerInk.length<=256&&JSON.stringify(value).length<90000))return change;
      return {...change,value:{kind:"sticky" as const,id:value.id,stroke_id:lastGesture,
        stickerInk:value.stickerInk.filter(stroke=>stroke.id===lastGesture)}};
    });
    const changes:Change[]=all.map(change=>{
      const value=change.value;
      return {...change,value:value&&value.kind!=="sticky"&&value.points.length>256&&
        (tailDepth.get(change.id)??0)<3&&sends%12!==0?compact(wire.get(change.id),value):value};
    });
    let packet:InkMotionPacket={type:"ink_motion",client_id:clientId,gesture:lastGesture,base_version:queuedBase,
      seq,x:position.x,y:position.y,changes};
    // A very large stroke may no longer fit a full frame. Do not lose an
    // otherwise valid compact update just because a recovery point is due.
    // Permanent checkpoints remain the fallback when no packet fits.
    if(JSON.stringify(packet).length>=105000)
      packet={...packet,changes:all.map(change=>({...change,value:change.value&&compact(wire.get(change.id),change.value)}))};
    // Very large cuts/legacy paths use the existing durable checkpoint path.
    const capturedAt=actionAt;
    const withinBudget=packet.changes.length<=MAX_CHANGES&&JSON.stringify(packet).length<105000;
    if(withinBudget&&send(packet,capturedAt)){
      motionFailures=0;
      for(const [index,change] of all.entries()){
        if(change.value){
          wire.delete(change.id);wire.set(change.id,change.value);
          tailDepth.set(change.id,packet.changes[index].value?.kind==="tail"?(tailDepth.get(change.id)??0)+1:0);
        }else{wire.delete(change.id);tailDepth.delete(change.id);}
      }
      while(wire.size>64){const id=wire.keys().next().value!;wire.delete(id);tailDepth.delete(id);}
      sends++;
      // A lost final motion packet has no subsequent pointer sample to repair
      // it. On a quiet edge, replay the full (not tail-delta) state once. The
      // envelope gets a fresh sequence, but each change keeps its original
      // watermark: a durable ACK can still retire it, and stale base versions
      // remain subject to the receiver\'s tombstone/conflict rules.
      cancelQuietReplay();
      const full={...packet,changes:all};
      if(JSON.stringify(full).length<105000){
        quietWatermark=Math.max(...all.map(change=>change.seq));
        let attempts=0,expected=packet.seq;
        const replay=()=>{
          quietReplay=undefined;
          if(!enabled()||queue.size||seq!==expected){quietWatermark=0;return;}
          expected=++seq;
          if(send({...full,seq:expected},capturedAt)){
            quietWatermark=0;
            for(const change of all)if(change.value&&wire.has(change.id))tailDepth.set(change.id,0);
            return;
          }
          // The first send may have been lost at the receiver and the
          // repair refused by local backpressure. Retry the full frame,
          // without changing its original base or change watermarks.
          if(++attempts<=3)quietReplay=setTimeout(replay,Math.min(80*2**(attempts-1),320));
          else{quietWatermark=0;wire.clear();tailDepth.clear();}
        };
        quietReplay=setTimeout(replay,90);
      }
    }else {
      wire.clear();tailDepth.clear();
      // A refused send (e.g. socket backpressure) is not a delivered preview.
      // Keep only the latest full shape per object and retry the quiet edge,
      // even when the pen has stopped. Never replay a tail after a refusal.
      if(withinBudget&&++motionFailures<=6){
        lastSentAt=Date.now();
        timer=setTimeout(flush,Math.min(80*2**(motionFailures-1),640));
        return;
      }
      motionFailures=0;
    }
    queue.clear();lastSentAt=Date.now();
  };
  const schedule=()=>{
    if(timer!==undefined)return;
    const wait=FRAME_MS-(Date.now()-lastSentAt);
    if(wait<=0)flush();else timer=setTimeout(flush,wait);
  };
  return {
    enabled,
    publish(before:Item[],after:Item[],gesture:string,cursor:Point){
      if(!enabled())return false;
      if(queue.size&&lastGesture!==gesture){
        flush();
        // A still-blocked previous gesture must not be relabelled as the new
        // gesture (especially drawing versus erasing). Its durable save remains.
        if(queue.size){clearTimeout(timer);timer=undefined;queue.clear();wire.clear();tailDepth.clear();motionFailures=0;}
      }
      const changes=inkMotionChanges(before,after,gesture.startsWith("erase:")&&supportsStickerErase());
      if(!changes.length){watermarks.set(after,seq);return false;}
      cancelQuietReplay();
      // A delayed retry is not a new edit against the latest server version.
      // Keep the oldest captured base for this coalesced packet, so a peer's
      // intervening deletion still wins over an obsolete cut/drawing sample.
      queuedBase=queue.size?Math.min(queuedBase,version()):version();
      seq++;lastGesture=gesture;position=cursor;actionAt=motionClock();
      for(const change of changes){
        const key=change.value?.kind==="sticky"&&change.value.stroke_id?stickerKey(change.id,change.value.stroke_id):change.id;
        queue.delete(key);queue.set(key,{...change,seq});
      }
      if(queue.size>MAX_CHANGES){queue.clear();wire.clear();tailDepth.clear();return false;}
      watermarks.set(after,seq);schedule();return true;
    },
    mark(items:Item[]){watermarks.set(items,seq);},
    ack(items:Item[],savedVersion:number){
      const watermark=watermarks.get(items)??0;
      if(watermark<=lastAck||!enabled())return;
      // A durable ACK supersedes any queued motion included in that save.
      // Do not emit a delayed preview after its authoritative revision.
      for(const [id,change] of queue)if(change.seq<=watermark)queue.delete(id);
      if(quietReplay!==undefined&&quietWatermark<=watermark){
        // A successful local commit does not prove that the peer received
        // either the live frame or the revision notice. Keep the single
        // bounded full-frame repair; its ORIGINAL change watermark and
        // base ensure a peer with the durable revision ignores it.
        // Never reuse a possibly missing prefix for the next sample.
        wire.clear();tailDepth.clear();
      }
      if(!queue.size&&timer!==undefined){clearTimeout(timer);timer=undefined;motionFailures=0;}
      if(pendingAck&&watermark<pendingAck.seq)return;
      pendingAck={type:"ink_motion_ack",client_id:clientId,seq:watermark,version:savedVersion};
      if(ackTimer===undefined)flushAck();
    },
    reset(){clearTimeout(timer);clearTimeout(ackTimer);cancelQuietReplay();timer=undefined;ackTimer=undefined;
      pendingAck=undefined;ackFailures=0;queue.clear();wire.clear();tailDepth.clear();lastSentAt=0;motionFailures=0;},
  };
}
type Pending=FullChange&{gesture:string;base:number;order:number;touchedAt:number};
type Peer={user:string;client:string;last:number;lastSeen:number;ack:number;acks:{seq:number;version:number}[];pending:Map<string,Pending>;wire:Map<string,MotionShape>;blocked:Set<string>};
/** A single render projection of ordinary Item IDs. The local document, undo,
 * export and persistence NEVER read this unacknowledged network journal. */
export type InkLifecycleReason="handoff"|"ack_missing"|"conflicting_revision"|"tombstone"|"expired"|"reset"|"tail_missing"|"capacity"|"stale_packet";
export type InkLifecycleSample={reason:InkLifecycleReason;count:number;firstAt:number;lastAt:number;version:number;seq:number;client:string;user:string};
// Consume each packet in order, but publish at most one render per frame.
 // The callback reads the already updated ledger; no packet queue is needed.
export function createInkFramePublisher(publish:()=>void,request:(cb:()=>void)=>number,cancel:(id:number)=>void){
  let frame:number|undefined;
  return {
    schedule(){if(frame!==undefined)return;frame=request(()=>{frame=undefined;publish();});},
    reset(){if(frame!==undefined)cancel(frame);frame=undefined;},
  };
}
export function createInkMotionLedger(){
  let version=0,serial=0;
  let authoritative=new Map<string,Item>();
  const tombstones=new Map<string,number>(),stickerTombstones=new Map<string,number>(),peers=new Map<string,Peer>();
  // Fixed nine counters. Only metadata and one latest example per reason.
  const diagnostics=new Map<InkLifecycleReason,InkLifecycleSample>();
  const note=(reason:InkLifecycleReason,peer:Pick<Peer,"user"|"client">,seq:number,count=1,revision=version)=>{
    const now=motionClock(),old=diagnostics.get(reason);
    if(old){old.count+=count;old.lastAt=now;old.seq=seq;old.version=revision;old.client=peer.client;old.user=peer.user;}
    else diagnostics.set(reason,{reason,count,firstAt:now,lastAt:now,version:revision,seq,client:peer.client,user:peer.user});
  };
  const bounded=(map:Map<string,unknown>,limit:number)=>{while(map.size>limit)map.delete(map.keys().next().value!)};
  const applyAcks=(peer:Peer)=>{
    let changed=false;
    peer.acks=peer.acks.filter(ack=>{
      if(ack.version>version)return true;
      peer.ack=Math.max(peer.ack,ack.seq);return false;
    });
    for(const [id,change] of peer.pending)if(change.seq<=peer.ack){
      const value=change.value;
      const actual=authoritative.get(change.id);
      const missing=value?.kind==="sticky"&&value.stroke_id
        ?value.stickerInk.length>0&&!stickerStroke(actual,value.stroke_id)
        :!!value&&!actual;
      note(missing?"ack_missing":"handoff",peer,change.seq);
      peer.pending.delete(id);changed=true;
    }
    return changed;
  };
  const block=(peer:Peer,gesture:string)=>{
    peer.blocked.add(gesture);
    while(peer.blocked.size>256)peer.blocked.delete(peer.blocked.values().next().value!);
    for(const [id,change] of peer.pending)if(change.gesture===gesture){peer.pending.delete(id);peer.wire.delete(change.id);}
  };
  return {
    reconcile(items:Item[],nextVersion:number,author?:string|null){
      if(nextVersion<version)return false;
      const next=new Map(items.map(item=>[item.id,item]));
      let changed=false;
      if(nextVersion>version){
        for(const [id,old] of authoritative)if(ink(old)&&!next.has(id)){
          tombstones.delete(id);tombstones.set(id,nextVersion);
        }
        bounded(tombstones,4096);
        for(const [id,old] of authoritative){
          if(old.kind!=="sticky"||!old.stickerInk?.length)continue;
          const following=next.get(id);
          if(following?.stickerInk===old.stickerInk)continue;
          const surviving=new Set(following?.kind==="sticky"?following.stickerInk?.map(s=>s.id):[]);
          for(const stroke of old.stickerInk)if(!surviving.has(stroke.id)){
            const key=stickerKey(id,stroke.id);
            stickerTombstones.delete(key);stickerTombstones.set(key,nextVersion);
          }
        }
        bounded(stickerTombstones,4096);
        for(const peer of peers.values()){
          for(const [id,entry] of [...peer.pending]){
            if(entry.base>=nextVersion)continue;
            const old=authoritative.get(entry.id),now=next.get(entry.id);
            const value=entry.value;
            if(value?.kind==="sticky"&&value.stroke_id){
              const strokeId=value.stroke_id,preview=value.stickerInk[0];
              const before=stickerStroke(old,strokeId),saved=stickerStroke(now,strokeId);
              if(!now||now.kind!=="sticky"||now.locked){
                note("conflicting_revision",peer,entry.seq,1,nextVersion);
                block(peer,entry.gesture);changed=true;continue;
              }
              const erase=entry.gesture.startsWith("erase:");
              if(sameStickerStroke(preview,saved)||!erase&&stickerPrefix(saved,preview)){
                note("handoff",peer,entry.seq,1,nextVersion);
                peer.pending.delete(id);changed=true;continue;
              }
              if(!erase&&stickerPrefix(preview,saved)&&(!before||sameStickerStroke(before,saved)||stickerPrefix(saved,before)))continue;
              // Changes to other marks on the same sheet are independent.
              if(before&&!saved&&preview||author!==peer.user&&!sameStickerStroke(before,saved)){
                note("conflicting_revision",peer,entry.seq,1,nextVersion);
                block(peer,entry.gesture);changed=true;
              }
              continue;
            }
            const oldShape=old?shape(old):undefined,newShape=now?shape(now):undefined;
            if(entry.value&&same(entry.value,newShape)||!entry.value&&old&&!now||
              entry.gesture===id&&savedContainsDrawingPrefix(newShape,entry.value)){
              note("handoff",peer,entry.seq,1,nextVersion);
              peer.pending.delete(id);changed=true;continue;
            }
            // A catch-up snapshot names only the final author. A growing
            // saved prefix is not a competing cut or deletion.
            if(entry.gesture===id&&savedContainsDrawingPrefix(entry.value??undefined,newShape??null)&&
              (!oldShape||same(oldShape,newShape)||savedContainsDrawingPrefix(newShape,oldShape)))continue;
            // A competing authoritative deletion/edit wins over every
            // queued sample of the conflicting gesture, including cut fragments.
            if(old&&!now&&entry.value || author!==peer.user&&old&&!same(oldShape,newShape)){
              note("conflicting_revision",peer,entry.seq,1,nextVersion);
              block(peer,entry.gesture);changed=true;
            }
          }
        }
      }
      authoritative=next;version=nextVersion;
      for(const peer of peers.values())if(applyAcks(peer))changed=true;
      return changed;
    },
    receive(event:RemoteInkMotion){
      const now=Date.now();
      const key=event.user_id+":"+event.client_id;
      let peer=peers.get(key);
      if(!peer){
        if(peers.size>=MAX_CLIENTS){note("capacity",{user:event.user_id,client:event.client_id},event.seq);return false;}
        peer={user:event.user_id,client:event.client_id,last:0,lastSeen:now,ack:0,acks:[],pending:new Map(),wire:new Map(),blocked:new Set()};peers.set(key,peer);
      }
      peer.lastSeen=now;
      if(event.type==="ink_motion_ack"){
        if(event.seq<=peer.ack)return false;
        peer.acks.push({seq:event.seq,version:event.version});if(peer.acks.length>32)peer.acks.shift();
        return applyAcks(peer);
      }
      if(event.seq<=peer.last||peer.blocked.has(event.gesture)){note("stale_packet",peer,event.seq);return false;}
      peer.last=event.seq;
      let changed=false;
      for(const change of event.changes){
        let value=change.value;
        if(value?.kind==="tail"){
          const expanded=expandTail(peer.wire.get(change.id),value);
          if(!expanded){
            // A mismatching prefix is no longer a valid base for any
            // subsequent compact update. Keep the last visible projection,
            // but wait for an independent full frame or durable revision.
            peer.wire.delete(change.id);
            if(change.seq>peer.ack)note("tail_missing",peer,change.seq);
            continue;
          }
          value=expanded;
        }
        if(value?.kind==="sticky"&&(value.stroke_id||event.gesture!==value.id&&!event.gesture.startsWith("erase:"))){
          const strokeId=value.stroke_id??event.gesture;
          const saved=authoritative.get(change.id);
          const erase=event.gesture.startsWith("erase:");
          if((!erase&&strokeId!==event.gesture)||!saved||saved.kind!=="sticky"||saved.locked)continue;
          const key=stickerKey(change.id,strokeId);
          const preview=value.stickerInk.find(s=>s.id===strokeId);
          const permanent=stickerStroke(saved,strokeId);
          if(change.seq<=peer.ack)continue;
          if((stickerTombstones.get(key)??0)>event.base_version||
             preview&&stickerTombstones.has(key)&&!permanent){
            note("tombstone",peer,change.seq);block(peer,event.gesture);changed=true;break;
          }
          if(sameStickerStroke(preview,permanent)||!erase&&event.base_version<version&&stickerPrefix(permanent,preview)){
            if(peer.pending.delete(key))changed=true;
            continue;
          }
          // Legacy full-sheet drawing packets are scoped to their gesture as
          // well. Never replace a different participant's marks with a snapshot.
          peer.pending.set(key,{...change,value:{kind:"sticky",id:change.id,stroke_id:strokeId,
            stickerInk:preview?[preview]:[]},gesture:event.gesture,base:event.base_version,order:++serial,touchedAt:now});
          changed=true;continue;
        }
        if(value){
          peer.wire.delete(change.id);peer.wire.set(change.id,value);
          if((tombstones.get(change.id)??0)>event.base_version||
             event.gesture===change.id&&tombstones.has(change.id)&&!authoritative.has(change.id)){
            note("tombstone",peer,change.seq);block(peer,event.gesture);return true;
          }
          const saved=authoritative.get(change.id);
          if(value.kind==="sticky"&&(!saved||saved.kind!=="sticky"||saved.locked))continue;
          if(value.kind!=="sticky"&&saved&&!ink(saved))continue;
          if(!saved&&value.kind!=="sticky"&&value.createdBy!==event.user_id)continue;
        }else{
          peer.wire.delete(change.id);
          // A delayed erase from before a confirmed deletion must not hide
          // the same ID restored by undo/redo in a newer durable revision.
          if((tombstones.get(change.id)??0)>event.base_version&&authoritative.has(change.id)){
            note("tombstone",peer,change.seq);continue;
          }
        }
        if(change.seq<=peer.ack)continue;
        const saved=authoritative.get(change.id);
        // Repeated erasure of an already durably deleted ID is not a new
        // pending operation. Otherwise it sits for 60s then reports expired.
        if(!value&&!saved&&tombstones.has(change.id)){
          if(peer.pending.delete(change.id))changed=true;
          continue;
        }
        if(value&&saved&&(same(value,shape(saved))||
          event.base_version<version&&event.gesture===change.id&&savedContainsDrawingPrefix(shape(saved),value))){
          if(peer.pending.delete(change.id))changed=true;
          continue;
        }
        peer.pending.set(change.id,{...change,value,gesture:event.gesture,base:event.base_version,order:++serial,touchedAt:now});
        changed=true;
      }
      bounded(peer.wire,64);
      if(peer.pending.size>2048){note("capacity",peer,event.seq,peer.pending.size);peer.pending.clear();return true;}
      return changed;
    },
    project(items:Item[]):Item[]{
      const entries=[...peers.values()].flatMap(peer=>[...peer.pending.values()]);
      if(!entries.length)return items;
      entries.sort((a,b)=>a.order-b.order);
      const removed=new Set(entries.filter(e=>!e.value).map(e=>e.id));
      const updates=new Map(entries.filter(e=>e.value?.kind!=="sticky").map(e=>[e.id,e]));
      const sheetUpdates=new Map<string,{patch:StickerShape;erase:boolean}[]>();
      for(const entry of entries)if(entry.value?.kind==="sticky"){
        const list=sheetUpdates.get(entry.id)??[];list.push({patch:entry.value,erase:entry.gesture.startsWith("erase:")});sheetUpdates.set(entry.id,list);
      }
      const seen=new Set<string>();const result:Item[]=[];
      for(const item of items){
        seen.add(item.id);const update=updates.get(item.id),value=update?.value;
        if(ink(item)&&removed.has(item.id))continue;
        const sheet=sheetUpdates.get(item.id);
        if(sheet&&item.kind==="sticky"&&!item.locked){
          let strokes=item.stickerInk??[];
          for(const {patch,erase} of sheet){
            if(!patch.stroke_id){strokes=patch.stickerInk;continue;}
            const id=patch.stroke_id,stroke=patch.stickerInk[0];
            if(!stroke)strokes=strokes.filter(s=>s.id!==id);
            else if(strokes.some(s=>s.id===id))strokes=strokes.map(s=>s.id===id&&(erase||!stickerPrefix(s,stroke))?stroke:s);
            else strokes=[...strokes,stroke];
          }
          result.push({...item,stickerInk:strokes});continue;
        }
        if(value&&value.kind!=="sticky"&&ink(item)){result.push({...item,...value});continue;}
        result.push(item);
      }
      const added=[...updates.values()].filter(entry=>!seen.has(entry.id)&&entry.value&&entry.value.kind!=="sticky"&&!removed.has(entry.id));
      added.sort((a,b)=>a.index-b.index||a.order-b.order);
      for(const entry of added){const value=entry.value as InkShape;result.splice(Math.min(entry.index,result.length),0,{text:"",...value});}
      return result;
    },
    hasUser(user:string){return [...peers.values()].some(peer=>peer.user===user&&peer.pending.size>0);},
    expire(now=Date.now()){
      let changed=false;
      for(const [key,peer] of peers){
        for(const [id,entry] of peer.pending)if(now-entry.touchedAt>=INK_MOTION_GRACE_MS){note("expired",peer,entry.seq);peer.pending.delete(id);changed=true;}
        if(!peer.pending.size&&now-peer.lastSeen>=INK_MOTION_GRACE_MS)peers.delete(key);
      }
      return changed;
    },
    leave(user:string){let changed=false;for(const [key,peer] of peers)if(peer.user===user){changed||=peer.pending.size>0;peers.delete(key);}return changed;},
    takeDiagnostics(){const result=[...diagnostics.values()];diagnostics.clear();return result;},
    reset(){const changed=[...peers.values()].some(peer=>peer.pending.size>0);for(const peer of peers.values())if(peer.pending.size)note("reset",peer,peer.last,peer.pending.size);// Reconnecting clears transient peer streams, not durable deletion history.
      // Keep the bounded nested tombstones just like ordinary ink tombstones.
      peers.clear();return changed;},
  };
}
