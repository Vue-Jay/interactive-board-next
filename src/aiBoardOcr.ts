/**
 * Isolated local OCR transport, pinned Tesseract.js 6.0.1 worker protocol.
 * No board authorization or crop decoding here: pass only a PNG raster of the
 * explicitly selected currently-visible crop, supplied by the owning board.
 * Never use image URLs, OCR output as commands, or include it in telemetry.
 */
export const OCR_MAX_BYTES = 5 * 1024 * 1024;
export const OCR_MAX_PIXELS = 3_000_000;
export const OCR_MAX_SIDE = 2048;
export const OCR_TIMEOUT_MS = 30_000;
export const OCR_MAX_TEXT = 12_000;
export type OcrResult = Readonly<{text:string;confidence:number;requiresReview:true}>;
type WorkerLike = Pick<Worker,'postMessage'|'terminate'|'addEventListener'|'removeEventListener'>;
type OcrOptions = {signal:AbortSignal;isCurrent:()=>boolean;progress?:(fraction:number)=>void};
type Pending = {action:string;jobId:string;resolve:(data:unknown)=>void;reject:(error:Error)=>void};
const reviewed = new WeakMap<OcrResult,OcrOptions>();
function fail(message:string):Error{return new Error(message)}
function assertCurrent(opts:OcrOptions):void{
  if(opts.signal.aborted || !opts.isCurrent())throw fail('Распознавание отменено: выбор или доступ изменился.');
}
export function checkOcrRaster(png:Uint8Array):{width:number;height:number}{
  if (!(png instanceof Uint8Array)||png.byteLength<33||png.byteLength>OCR_MAX_BYTES)throw fail('Размер изображения не поддерживается.');
  const sig=[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82];
  if(!sig.every((v,i)=>png[i]===v))throw fail('Требуется локально подготовленный PNG.');
  const view=new DataView(png.buffer,png.byteOffset,png.byteLength),width=view.getUint32(16),height=view.getUint32(20);
  if(!width||!height||width>OCR_MAX_SIDE||height>OCR_MAX_SIDE||width*height>OCR_MAX_PIXELS)throw fail('Превышено допустимое разрешение.');
  return {width,height};
}
function baseUrl(origin:string):URL{
  const u=new URL(origin);
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.origin!==origin)throw fail('Локальные ресурсы OCR недоступны на этом адресе.');
  return new URL('/ocr/tesseract-6.0.1/',u);
}
/**
 * Direct Worker ownership is essential: createWorker() exposes its Worker only
 * after initialization and can leave a rejected/hung init unresolved. The
 * protocol below mirrors the exact pinned worker, not a public upgrade API.
 */
export function createLocalOcr(origin:string,spawn:(url:URL)=>WorkerLike = url=>new Worker(url)){
  const base=baseUrl(origin);
  let busy=false;
  async function recognize(png:Uint8Array,opts:OcrOptions):Promise<OcrResult>{
    if(busy)throw fail('Распознавание уже выполняется.');
    assertCurrent(opts);checkOcrRaster(png);
    // Copy caller buffer before the first await: no mutation/whole original transfer.
    const input=Uint8Array.from(png);
    busy=true;
    let worker:WorkerLike|undefined;
    let pending:Pending|undefined;
    let sequence=0;
    let active=true;
    let reason:Error|undefined;
    const workerId='lektrus-local-ocr';
    let timer:ReturnType<typeof setTimeout>|undefined, fence:ReturnType<typeof setInterval>|undefined;
    const stop=(error:Error)=>{
      if(!active)return;
      active=false;reason=error;
      const p=pending;pending=undefined;p?.reject(error);
      worker?.terminate();
    };
    const abort=()=>stop(fail('Распознавание отменено.'));
    const onError=()=>stop(fail('Локальное распознавание недоступно.'));
    const onMessage=(event:MessageEvent)=>{
      if(!active || !pending)return;
      const packet=event.data as Record<string,unknown>|null;
      if(!packet||packet.workerId!==workerId||packet.action!==pending.action||packet.jobId!==pending.jobId)return;
      if(packet.status==='progress'){
        const data=packet.data as {progress?:unknown}|null;
        if(typeof data?.progress==='number' && Number.isFinite(data.progress)){
          try{opts.progress?.(Math.max(0,Math.min(1,data.progress)))}catch{/* progress UI is not a job */}
        }
        return;
      }
      const p=pending;pending=undefined;
      if(packet.status==='resolve')p.resolve(packet.data);
      else p.reject(fail('Локальное распознавание не удалось.'));
    };
    const send=(action:string,payload:unknown):Promise<unknown>=>{
      assertCurrent(opts);
      if(!active||!worker)throw reason??fail('Распознавание остановлено.');
      return new Promise((resolve,reject)=>{
        const jobId=String(++sequence);pending={action,jobId,resolve,reject};
        try{worker!.postMessage({workerId,jobId,action,payload})}catch{pending=undefined;reject(fail('Запуск OCR не удался.'))}
      });
    };
    try {
      worker=spawn(new URL('guarded-worker.js',base));
      worker.addEventListener('message',onMessage as EventListener);
      worker.addEventListener('error',onError);
      worker.addEventListener('messageerror',onError);
      opts.signal.addEventListener('abort',abort,{once:true});
      assertCurrent(opts);
      timer=setTimeout(()=>stop(fail('Превышено время распознавания.')),OCR_TIMEOUT_MS);
      fence=setInterval(()=>{try{assertCurrent(opts)}catch{stop(fail('Распознавание отменено: выбор или доступ изменился.'))}},100);
      await send('load',{options:{lstmOnly:true,corePath:new URL('core/',base).href,logging:false}});
      await send('loadLanguage',{langs:'rus+eng',options:{langPath:new URL('lang/',base).href,cacheMethod:'none',gzip:true,lstmOnly:true}});
      await send('initialize',{langs:'rus+eng',oem:1,config:{}});
      await send('setParameters',{params:{tessedit_pageseg_mode:'6'}});
      const result=await send('recognize',{image:input,options:{},output:{text:true}}) as {text?:unknown;confidence?:unknown}|null;
      assertCurrent(opts);
      if(typeof result?.text!=='string'||result.text.length>OCR_MAX_TEXT||typeof result.confidence!=='number'||!Number.isFinite(result.confidence)||result.confidence<0||result.confidence>100)throw fail('Недопустимый результат распознавания.');
      if(!result.text.trim())throw fail('На изображении не удалось распознать текст.');
      const out:OcrResult=Object.freeze({text:result.text,confidence:result.confidence,requiresReview:true});
      reviewed.set(out,opts);return out;
    }finally{
      active=false;
      if(timer!==undefined)clearTimeout(timer);
      if(fence!==undefined)clearInterval(fence);
      opts.signal.removeEventListener('abort',abort);
      worker?.removeEventListener('message',onMessage as EventListener);
      worker?.removeEventListener('error',onError);
      worker?.removeEventListener('messageerror',onError);
      worker?.terminate();busy=false;
    }
  }
  return {recognize};
}
/** Invoke only from a distinct user review/confirm button, NOT OCR completion.
 * The current board fence must still match. Returned text is data for the
 * explicit solver/simulation request only; never route to command planning.
 */
export function acceptReviewedOcr(result:OcrResult,editedText:string,opts:OcrOptions):string{
  const original=reviewed.get(result);
  if(!original||opts.signal!==original.signal||opts.isCurrent!==original.isCurrent)throw fail('Подтвердите проверенный текст.');
  // A stale receipt is permanently invalid, even if a caller later returns
  // to the same selection. Review token is single use.
  try{assertCurrent(original)}catch(error){reviewed.delete(result);throw error;}
  if(typeof editedText!=='string'||!editedText.trim()||editedText.length>OCR_MAX_TEXT)throw fail('Подтвердите проверенный текст.');
  reviewed.delete(result);
  return editedText;
}
