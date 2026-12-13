/** Independent pre-decode bound for authenticated static raster bytes. */
export const MAX_RASTER_BOARD_PIXELS=32_000_000;
export const MAX_RASTER_SOURCE_PIXELS=256_000_000;
const MAX_DIMENSION=8192,MAX_IMAGE_PIXELS=16_000_000,MAX_WORLD=10_000_000;
const fail=()=>{throw Error("pilot_raster_format")};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=MAX_WORLD;
export function checkPilotRasterGeometry(item:unknown){
  if(!record(item))throw Error("pilot_raster_geometry");
  const {x,y,width:w,height:h}=item,angle=item.rotation===undefined?0:item.rotation;
  if(!finite(x)||!finite(y)||!finite(w)||!finite(h)||!finite(angle)||Math.min(w,h)<=0||Math.abs(angle)>36000)
    throw Error("pilot_raster_geometry");
  const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180),cx=x+w/2,cy=y+h/2;
  for(const dx of [-w/2,w/2])for(const dy of [-h/2,h/2])
    if(Math.max(Math.abs(cx+dx*c-dy*s),Math.abs(cy+dx*s+dy*c))>MAX_WORLD)throw Error("pilot_raster_geometry");
  const crop=item.imageCrop;
  if(crop!=null){
    if(!record(crop))throw Error("pilot_raster_crop");
    const {x:a,y:b,width:cw,height:ch}=crop;
    if(!finite(a)||!finite(b)||!finite(cw)||!finite(ch)||Math.min(a,b)<0||Math.min(cw,ch)<1e-6||a+cw>1.000000001||b+ch>1.000000001)
      throw Error("pilot_raster_crop");
  }
}
export function checkPilotRasterSource(raw:unknown){
  if(!record(raw)||!Array.isArray(raw.items))throw Error("pilot_raster_source");
  for(const item of raw.items)if(record(item)&&item.kind==="image")checkPilotRasterGeometry(item);
}
export function pilotRasterDimensions(bytes:Uint8Array,mime:string,remaining=MAX_RASTER_BOARD_PIXELS){
  const n=bytes.length,d=new DataView(bytes.buffer,bytes.byteOffset,n);
  const ascii=(p:number,s:string)=>p+s.length<=n&&[...s].every((v,i)=>bytes[p+i]===v.charCodeAt(0));
  let width=0,height=0;
  if(mime==="image/png"){
    if(n<33||d.getUint32(0)!==0x89504e47||d.getUint32(4)!==0x0d0a1a0a||d.getUint32(8)!==13||!ascii(12,"IHDR"))return fail();
    width=d.getUint32(16);height=d.getUint32(20);
    let p=8,ended=false,hasData=false;
    while(p+12<=n){
      const size=d.getUint32(p),end=p+12+size;
      if(end>n)return fail();
      if(ascii(p+4,"acTL")||ascii(p+4,"fcTL")||ascii(p+4,"fdAT"))throw Error("pilot_raster_animation");
      if(p!==8&&ascii(p+4,"IHDR"))return fail();
      if(ascii(p+4,"IDAT"))hasData=true;
      if(ascii(p+4,"IEND")){ended=size===0&&end===n;break}
      p=end;
    }
    if(!ended||!hasData)return fail();
  }else if(mime==="image/jpeg"){
    if(n<4||d.getUint16(0)!==0xffd8||d.getUint16(n-2)!==0xffd9)return fail();
    let p=2,scan=false;
    while(p<n-1){
      if(bytes[p++]!==255)return fail();
      while(p<n&&bytes[p]===255)p++;
      const marker=bytes[p++];
      if(p+2>n)return fail();
      const len=d.getUint16(p),end=p+len;
      if(len<2||end>n)return fail();
      if(marker===0xda){scan=true;break}
      if([0xc0,0xc1,0xc2].includes(marker)){
        if(width||height||len<8)return fail();
        height=d.getUint16(p+3);width=d.getUint16(p+5);
      }else if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return fail();
      p=end;
    }
    if(!scan)return fail();
  }else if(mime==="image/webp"){
    if(n<20||!ascii(0,"RIFF")||d.getUint32(4,true)!==n-8||!ascii(8,"WEBP"))return fail();
    let p=12,extended:readonly number[]|undefined,frame=false;
    const u24=(p:number)=>bytes[p]+bytes[p+1]*256+bytes[p+2]*65536;
    while(p+8<=n){
      const size=d.getUint32(p+4,true),q=p+8,end=q+size+(size%2);
      if(end>n)return fail();
      if(ascii(p,"ANIM")||ascii(p,"ANMF"))throw Error("pilot_raster_animation");
      if(ascii(p,"VP8X")){
        if(p!==12||size!==10||extended)return fail();
        if(bytes[q]&2)throw Error("pilot_raster_animation");
        extended=[u24(q+4)+1,u24(q+7)+1];
      }else if(ascii(p,"VP8 ")||ascii(p,"VP8L")){
        if(frame)return fail();frame=true;
        if(ascii(p,"VP8 ")){
          if(size<10||(bytes[q]&1)||bytes[q+3]!==0x9d||bytes[q+4]!==1||bytes[q+5]!==0x2a)return fail();
          width=d.getUint16(q+6,true)&0x3fff;height=d.getUint16(q+8,true)&0x3fff;
        }else{
          if(size<5||bytes[q]!==0x2f)return fail();
          const bits=d.getUint32(q+1,true);
          if(bits>>>29)return fail();
          width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;
        }
      }
      p=end;
    }
    if(p!==n||!frame||(extended&&(width!==extended[0]||height!==extended[1])))return fail();
  }else return fail();
  const pixels=width*height;
  if(width<1||height<1||width>MAX_DIMENSION||height>MAX_DIMENSION||pixels>MAX_IMAGE_PIXELS||pixels>remaining)
    throw Error("pilot_raster_pixel_capacity");
  return {width,height,pixels};
}
// The two workers in a mount are not a process-wide bound: native decoding
// cannot be aborted, so a reconnect can overlap an obsolete mount's workers.
// Share the temporary bitmap slots across all mounts in this JS realm. Do
// not release an in-flight slot until the native promise settles and closes.
const MAX_VERIFICATION_DECODES=2;
let activeVerificationDecodes=0;
const verificationWaiters:Array<{weight:number;start:()=>void}>=[];
function drainVerificationDecodes(){
  while(verificationWaiters.length&&activeVerificationDecodes+verificationWaiters[0].weight<=MAX_VERIFICATION_DECODES)
    verificationWaiters.shift()!.start();
}
function acquireVerificationDecode(signal?:AbortSignal,weight=1):Promise<()=>void>{
  if(signal?.aborted)return Promise.reject(Error("pilot_raster_decode_cancelled"));
  return new Promise((resolve,reject)=>{
    const cancel=()=>{
      const index=verificationWaiters.indexOf(waiter);
      if(index<0)return;
      verificationWaiters.splice(index,1);
      signal?.removeEventListener("abort",cancel);
      reject(Error("pilot_raster_decode_cancelled"));drainVerificationDecodes();
    };
    const start=()=>{
      signal?.removeEventListener("abort",cancel);
      activeVerificationDecodes+=weight;
      resolve(()=>{activeVerificationDecodes-=weight;drainVerificationDecodes()});
    };
    const waiter={weight,start};verificationWaiters.push(waiter);
    signal?.addEventListener("abort",cancel,{once:true});
    drainVerificationDecodes();
  });
}
/** Decode verified bytes once, close the temporary bitmap even on mismatch. */
export async function withPilotRasterBitmap(blob:Blob,width:number,height:number,signal:AbortSignal|undefined,consume:(bitmap:ImageBitmap)=>void,exclusive=false){
  if(typeof createImageBitmap!=="function")throw Error("pilot_raster_decoder_unavailable");
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    width>MAX_DIMENSION||height>MAX_DIMENSION||width*height>MAX_IMAGE_PIXELS)throw Error("pilot_raster_pixel_capacity");
  const release=await acquireVerificationDecode(signal,exclusive?2:1);
  try{
    if(signal?.aborted)throw Error("pilot_raster_decode_cancelled");
    let bitmap:ImageBitmap;
    try{bitmap=await createImageBitmap(blob)}catch{throw Error("pilot_raster_decode")}
    try{if(bitmap.width!==width||bitmap.height!==height)throw Error("pilot_raster_decode_dimensions");
      if(!signal?.aborted)consume(bitmap)}
    finally{bitmap.close()}
  }finally{release()}
}

export async function verifyPilotRasterDecode(blob:Blob,width:number,height:number,signal?:AbortSignal){
  await withPilotRasterBitmap(blob,width,height,signal,()=>{});
}
