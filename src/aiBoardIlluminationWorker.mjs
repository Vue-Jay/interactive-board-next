import {suggestRGB} from './aiBoardIlluminationPixels.mjs';
// Only the already-authorized visible PNG crop crosses this boundary.
self.onmessage=async({data})=>{let bitmap;try{
 if(!(data instanceof ArrayBuffer)||data.byteLength<33||data.byteLength>5*1024*1024)throw Error();
 bitmap=await createImageBitmap(new Blob([data],{type:'image/png'}));const w=bitmap.width,h=bitmap.height;
 if(w<160||h<160||w>2048||h>2048||w*h>3e6){self.postMessage({kind:'none'});return;}
 const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error();ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(bitmap,0,0);bitmap.close();bitmap=null;
 const pixels=ctx.getImageData(0,0,w,h),rgba=pixels.data,rgb=new Uint8Array(w*h*3);for(let i=0,j=0;i<rgba.length;i+=4,j+=3){rgb[j]=rgba[i];rgb[j+1]=rgba[i+1];rgb[j+2]=rgba[i+2];}
 const out=suggestRGB(rgb,w,h);if(!out){self.postMessage({kind:'none'});return;}
 for(let i=0,j=0;i<rgba.length;i+=4,j++){rgba[i]=rgba[i+1]=rgba[i+2]=out[j];rgba[i+3]=255;}ctx.putImageData(pixels,0,0);
 const blob=await canvas.convertToBlob({type:'image/png'});if(blob.size>5*1024*1024)throw Error();const bytes=await blob.arrayBuffer();self.postMessage({kind:'proposal',bytes},[bytes]);
 }catch{self.postMessage({kind:'error'});}finally{bitmap?.close();self.close();}};
