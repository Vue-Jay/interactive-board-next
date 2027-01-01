import {OCR_MAX_BYTES,OCR_MAX_PIXELS,OCR_MAX_SIDE,checkOcrRaster} from "./aiBoardOcr";
type Crop={x:number;y:number;width:number;height:number};
const MAX_SOURCE_BYTES=20*1024*1024,MAX_SOURCE_PIXELS=20_000_000,MAX_SOURCE_SIDE=8192;
/** Only static PNG/JPEG/WebP dimensions from trusted source blob are accepted before decode. */
export function ocrSourceDimensions(bytes:Uint8Array):{width:number;height:number}|null{
 let width=0,height=0;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length>=24&&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i)=>bytes[i]===v)){
  width=view.getUint32(16);height=view.getUint32(20);
  // Animated images may not display the frame passed to the decoder.
  for(let i=8;i+12<=bytes.length;){const n=view.getUint32(i);if(n>bytes.length-i-12)return null;const tag=String.fromCharCode(...bytes.slice(i+4,i+8));if(tag==="acTL")return null;i+=n+12;}
 }else if(bytes.length>=30&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP"){
  if(view.getUint32(4,true)!==bytes.length-8)return null;
  for(let i=12;i+8<=bytes.length;){
   const tag=String.fromCharCode(...bytes.slice(i,i+4)),n=view.getUint32(i+4,true),o=i+8;if(n>bytes.length-o)return null;
   if(tag==="ANIM"||tag==="ANMF")return null;
   if(tag==="VP8X"&&n===10){if(bytes[o]&2)return null;width=1+bytes[o+4]+(bytes[o+5]<<8)+(bytes[o+6]<<16);height=1+bytes[o+7]+(bytes[o+8]<<8)+(bytes[o+9]<<16);}
   else if(tag==="VP8 "&&n>=10&&!width){if(bytes[o+3]!==157||bytes[o+4]!==1||bytes[o+5]!==42)return null;width=view.getUint16(o+6,true)&0x3fff;height=view.getUint16(o+8,true)&0x3fff;}
   else if(tag==="VP8L"&&n>=5&&!width){if(bytes[o]!==47)return null;const bits=view.getUint32(o+1,true);width=1+(bits&0x3fff);height=1+((bits>>>14)&0x3fff);}
   i=o+n+(n%2);
  }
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
 const dimensions=ocrSourceDimensions(bytes);
 if(!dimensions||!isCurrent())throw Error("Поддерживаются статичные PNG/JPEG/WebP допустимого размера.");
 const bitmap=await createImageBitmap(blob);
 try{
  if(!isCurrent()||!((bitmap.width===dimensions.width&&bitmap.height===dimensions.height)||(bitmap.width===dimensions.height&&bitmap.height===dimensions.width))||bitmap.width*bitmap.height>MAX_SOURCE_PIXELS||bitmap.width>MAX_SOURCE_SIDE||bitmap.height>MAX_SOURCE_SIDE)throw Error("Разрешение или доступ изменились.");
  const rect=ocrCropRect(bitmap.width,bitmap.height,crop);
  if(!rect)throw Error("Видимая область изображения недоступна.");
  // Clip first; scaling a source rectangle directly can interpolate pixels
  // just outside the cropped edge. Only the clipped bitmap is drawn.
  const clipped=await createImageBitmap(bitmap,rect.x,rect.y,rect.width,rect.height);
  const canvas=document.createElement("canvas");let png:Blob|null=null;
  try{
   if(!isCurrent())throw Error("Выбор изменился.");
   canvas.width=rect.outWidth;canvas.height=rect.outHeight;
   const ctx=canvas.getContext("2d");if(!ctx)throw Error("Локальная обработка изображения недоступна.");
   ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.drawImage(clipped,0,0,canvas.width,canvas.height);
   png=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
  }finally{clipped.close();canvas.width=0;canvas.height=0;}
  if(!png||png.size>OCR_MAX_BYTES||!isCurrent())throw Error("Не удалось подготовить видимую область.");
  const result=new Uint8Array(await png.arrayBuffer());checkOcrRaster(result);if(!isCurrent())throw Error("Выбор изменился.");
  return result;
 }finally{bitmap.close();}
}
export function ocrCriticalTokens(text:string):string[]{
 return [...new Set(text.match(/[+−–-]?\d+(?:[.,]\d+)?(?:\s*\/\s*[+−–-]?\d+(?:[.,]\d+)?)?(?:[²³°])?|[⅓⅔¼½¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹−–±×÷=<>≤≥→]|[A-Za-z][A-Za-z0-9₀-₉]*(?:\/[A-Za-z]+)?|(?:м\/с²?|кг|км\/ч|моль|мл|см³?|мм²?|Н|В|Ом|А|Дж|Па|ρ)(?=$|\s|[,.;])/gu)??[])].slice(0,60);
}
