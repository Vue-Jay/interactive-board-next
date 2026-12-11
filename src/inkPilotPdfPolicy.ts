/** Offline source plan and preview budgets. Does not grant PDF admission. */
export const MAX_PILOT_PDF_PAGES=256,MAX_PILOT_PDF_FILES=8,MAX_PILOT_PDF_PREVIEWS=32;
export const MAX_PILOT_PDF_BYTES=16*1024*1024,MAX_PILOT_PDF_TOTAL_BYTES=32*1024*1024;
export const MAX_PILOT_PDF_PAGE_PIXELS=1_500_000,MAX_PILOT_PDF_PIXELS=16_000_000;
export const MAX_PILOT_PDF_PNG_BYTES=8*1024*1024,MAX_PILOT_PDF_OUTPUT_BYTES=32*1024*1024;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=10_000_000;
export function checkedPilotPdfPage(page:unknown):number{
  if(page===undefined||page===null)return 1;
  if(typeof page!=="number"||!Number.isSafeInteger(page)||page<1||page>MAX_PILOT_PDF_PAGES)throw Error("pilot_pdf_page");
  return page;
}
export function planPilotPdfSource(raw:unknown){
  if(!record(raw)||!Array.isArray(raw.items))throw Error("pilot_pdf_source");
  const files=new Map<string,{pages:Set<number>;visible:Set<number>}>();let count=0;
  for(const item of raw.items){
    if(!record(item)||item.kind!=="pdf")continue;
    const {assetId:id,x,y,width:w,height:h}=item,angle=item.rotation===undefined?0:item.rotation;
    if(typeof id!=="string"||!(/^[A-Za-z0-9_-]{1,160}$/).test(id)||item.mime!=="application/pdf"||
      typeof item.name!=="string"||typeof item.text!=="string"||item.points!=null||item.imageCrop!=null||item.imageSourceAspect!=null||
      (item.hidden!==undefined&&typeof item.hidden!=="boolean"))throw Error("pilot_pdf_source");
    if(!finite(x)||!finite(y)||!finite(w)||!finite(h)||!finite(angle)||w<=0||h<=0||Math.abs(angle)>36000)
      throw Error("pilot_pdf_geometry");
    const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180),cx=x+w/2,cy=y+h/2;
    for(const dx of [-w/2,w/2])for(const dy of [-h/2,h/2])
      if(Math.max(Math.abs(cx+dx*c-dy*s),Math.abs(cy+dx*s+dy*c))>10_000_000)throw Error("pilot_pdf_geometry");
    const page=checkedPilotPdfPage(item.pdfPage);
    let entry=files.get(id);
    if(!entry){entry={pages:new Set(),visible:new Set()};files.set(id,entry)}
    if(!entry.pages.has(page)){entry.pages.add(page);count++}
    if(item.hidden!==true)entry.visible.add(page);
    if(files.size>MAX_PILOT_PDF_FILES||count>MAX_PILOT_PDF_PREVIEWS)throw Error("pilot_pdf_capacity");
  }
  return files;
}
export function pilotPdfViewport(width:number,height:number,remaining:number){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||width>14400||height>14400||
    !Number.isSafeInteger(remaining)||remaining<1||remaining>MAX_PILOT_PDF_PIXELS)throw Error("pilot_pdf_viewport");
  const scale=Math.min(3,Math.sqrt(Math.min(remaining,MAX_PILOT_PDF_PAGE_PIXELS)/(width*height)),2400/Math.max(width,height));
  const w=Math.floor(width*scale),h=Math.floor(height*scale),pixels=w*h;
  if(w<1||h<1||pixels>remaining||pixels>MAX_PILOT_PDF_PAGE_PIXELS)throw Error("pilot_pdf_pixel_capacity");
  return {scale,width:w,height:h,pixels};
}
