import {OCR_MAX_BYTES,OCR_MAX_PIXELS,OCR_MAX_SIDE,checkOcrRaster} from "./aiBoardOcr";
type Crop={x:number;y:number;width:number;height:number};
const MAX_SOURCE_BYTES=20*1024*1024,MAX_SOURCE_PIXELS=20_000_000,MAX_SOURCE_SIDE=8192;
/** Only PNG/JPEG dimensions from trusted source blob are accepted before decode. */
export function ocrSourceDimensions(bytes:Uint8Array):{width:number;height:number}|null{
 let width=0,height=0;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length>=24&&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i)=>bytes[i]===v)){
  width=view.getUint32(16);height=view.getUint32(20);
 }else if(bytes[0]===255&&bytes[1]===216){
  let i=2;
  while(i+4<bytes.length){
   if(bytes[i++]!==255)return null;
   while(bytes[i]===255)i++;
   const marker=bytes[i++];
   if(marker===217||marker===218)return null;
   if(i+1>=bytes.length)return null;
   const length=view.getUint16(i);
   if(length<2||i+length>bytes.length)return null;
   if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
     if(length<7)return null;height=view.getUint16(i+3);width=view.getUint16(i+5);break;
   }
   i+=length;
  }
 }
 return width>0&&height>0&&width<=MAX_SOURCE_SIDE&&height<=MAX_SOURCE_SIDE&&width*height<=MAX_SOURCE_PIXELS?{width,height}:null;
}
export function ocrCropRect(width:number,height:number,crop?:Crop){
 const c=crop??{x:0,y:0,width:1,height:1};
 if(![c.x,c.y,c.width,c.height].every(Number.isFinite)||c.x<0||c.y<0||c.width<=0||c.height<=0||c.x+c.width>1.000000001||c.y+c.height>1.000000001)return null;
 // Only pixels entirely inside the currently visible normalized crop.
 const x=Math.ceil(c.x*width),y=Math.ceil(c.y*height),w=Math.floor(Math.min(1,c.x+c.width)*width)-x,h=Math.floor(Math.min(1,c.y+c.height)*height)-y;
 if(w<1||h<1)return null;
 const scale=Math.min(1,OCR_MAX_SIDE/w,OCR_MAX_SIDE/h,Math.sqrt(OCR_MAX_PIXELS/(w*h)));
 return {x,y,width:w,height:h,outWidth:Math.max(1,Math.floor(w*scale)),outHeight:Math.max(1,Math.floor(h*scale))};
}
export async function visibleOcrRaster(blob:Blob,crop:Crop|undefined,isCurrent:()=>boolean):Promise<Uint8Array>{
 if(blob.size<=0||blob.size>MAX_SOURCE_BYTES||!isCurrent())throw Error("Изображение слишком велико или доступ изменился.");
 const bytes=new Uint8Array(await blob.arrayBuffer());
 if(!ocrSourceDimensions(bytes)||!isCurrent())throw Error("Поддерживаются PNG/JPEG допустимого размера.");
 const bitmap=await createImageBitmap(blob);
 try{
  if(!isCurrent()||bitmap.width*bitmap.height>MAX_SOURCE_PIXELS||bitmap.width>MAX_SOURCE_SIDE||bitmap.height>MAX_SOURCE_SIDE)throw Error("Разрешение или доступ изменились.");
  const rect=ocrCropRect(bitmap.width,bitmap.height,crop);
  if(!rect)throw Error("Видимая область изображения недоступна.");
  const canvas=document.createElement("canvas");canvas.width=rect.outWidth;canvas.height=rect.outHeight;
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Локальная обработка изображения недоступна.");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(bitmap,rect.x,rect.y,rect.width,rect.height,0,0,canvas.width,canvas.height);
  const png=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
  canvas.width=0;canvas.height=0;
  if(!png||png.size>OCR_MAX_BYTES||!isCurrent())throw Error("Не удалось подготовить видимую область.");
  const result=new Uint8Array(await png.arrayBuffer());checkOcrRaster(result);if(!isCurrent())throw Error("Выбор изменился.");
  return result;
 }finally{bitmap.close();}
}
export function ocrCriticalTokens(text:string):string[]{
 return [...new Set(text.match(/[+−–-]?\d+(?:[.,]\d+)?(?:[²³°])?|\b[A-Za-z][A-Za-z0-9₀₁₂₃₄₅₆₇₈₉]*(?:\/[A-Za-z]+)?\b|(?:м\/с²?|кг|км\/ч|моль|мл|Н|В|Ом|А|Дж|Па)(?=$|\s|[,.;])/gu)??[])].slice(0,60);
}
