import {checkOcrRaster} from './aiBoardOcr';
type WorkerLike=Pick<Worker,'postMessage'|'terminate'|'addEventListener'|'removeEventListener'>;
export const ILLUMINATION_TIMEOUT_MS=25000;
/** Optional comparison only, source crop never replaced. */
export async function proposeIllumination(png:Uint8Array,opts:{signal:AbortSignal;isCurrent:()=>boolean},spawn:()=>WorkerLike=()=>new Worker(new URL('./aiBoardIlluminationWorker.mjs',import.meta.url),{type:'module'})):Promise<Uint8Array|null>{
 const size=checkOcrRaster(png),current=()=>!opts.signal.aborted&&opts.isCurrent();if(!current())throw Error('Выбор изменился.');if(size.width<160||size.height<160)return null;
 const buffer=Uint8Array.from(png).buffer;let worker:WorkerLike|undefined;
 return new Promise((resolve,reject)=>{
  let done=false;let timer:ReturnType<typeof setTimeout>|undefined,fence:ReturnType<typeof setInterval>|undefined;
  const finish=(error?:Error,value?:Uint8Array|null)=>{if(done)return;done=true;clearTimeout(timer);clearInterval(fence);opts.signal.removeEventListener('abort',cancel);worker?.terminate();if(error)reject(error);else resolve(value??null);};
  const cancel=()=>finish(Error('Сравнение отменено.'));
  const receive=(e:MessageEvent)=>{if(!current()){cancel();return;}const p=e.data;if(p?.kind==='none'){finish(undefined,null);return;}if(p?.kind!=='proposal'||!(p.bytes instanceof ArrayBuffer)){finish(Error('Не удалось подготовить вариант.'));return;}try{const bytes=new Uint8Array(p.bytes),dims=checkOcrRaster(bytes);if(dims.width!==size.width||dims.height!==size.height)throw Error();finish(undefined,bytes);}catch{finish(Error('Некорректный вариант изображения.'));}};
  try{worker=spawn();worker.addEventListener('message',receive as EventListener);worker.addEventListener('error',cancel);worker.addEventListener('messageerror',cancel);opts.signal.addEventListener('abort',cancel,{once:true});if(!current()){cancel();return;}timer=setTimeout(()=>finish(Error('Превышено время сравнения.')),ILLUMINATION_TIMEOUT_MS);fence=setInterval(()=>{if(!current())cancel();},100);worker.postMessage(buffer,[buffer]);}catch{finish(Error('Локальное сравнение недоступно.'));}
 });
}
