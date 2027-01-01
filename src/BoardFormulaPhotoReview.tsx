import {useEffect,useRef,useState,type PointerEvent} from "react";
import {formulaRegionFromPoints,requestFormulaPhoto,type FormulaRegion,type FormulaPhotoSource,type FormulaPhotoReply} from "./aiBoardFormulaPhoto";
type Props={cropUrl:string;source:FormulaPhotoSource;isCurrent:()=>boolean;onUse:(text:string)=>void};
export default function BoardFormulaPhotoReview({cropUrl,source,isCurrent,onUse}:Props){
 const [open,setOpen]=useState(false),[region,setRegion]=useState<FormulaRegion|null>(null),[busy,setBusy]=useState(false),[reply,setReply]=useState<FormulaPhotoReply|null>(null),[text,setText]=useState(""),[checked,setChecked]=useState(false),[error,setError]=useState("");
 const drag=useRef<{x:number;y:number}|null>(null),job=useRef<AbortController|null>(null),generation=useRef(0);
 const currentRef=useRef(isCurrent);currentRef.current=isCurrent;
 const invalidate=()=>{generation.current++;job.current?.abort();job.current=null;setBusy(false);setReply(null);setText("");setChecked(false);setError("");};
 useEffect(()=>()=>{generation.current++;job.current?.abort();job.current=null;},[]);
 useEffect(()=>{if(!open)return;const timer=setInterval(()=>{if(!currentRef.current()){invalidate();setOpen(false);setRegion(null);}},100);return()=>clearInterval(timer);},[open]);
 const point=(e:PointerEvent<HTMLDivElement>)=>{const box=e.currentTarget.getBoundingClientRect();return {x:Math.max(0,Math.min(1,(e.clientX-box.left)/box.width)),y:Math.max(0,Math.min(1,(e.clientY-box.top)/box.height))};};
 const begin=(e:PointerEvent<HTMLDivElement>)=>{if(busy||job.current||!currentRef.current())return;invalidate();drag.current=point(e);setRegion(null);e.currentTarget.setPointerCapture(e.pointerId);};
 const move=(e:PointerEvent<HTMLDivElement>)=>{if(drag.current)setRegion(formulaRegionFromPoints(drag.current,point(e)));};
 const end=(e:PointerEvent<HTMLDivElement>)=>{if(drag.current){setRegion(formulaRegionFromPoints(drag.current,point(e)));drag.current=null;}};
 const send=async()=>{if(!region||busy||job.current||!currentRef.current())return;invalidate();const run=generation.current,controller=new AbortController();job.current=controller;setBusy(true);
  const current=()=>generation.current===run&&!controller.signal.aborted&&currentRef.current();
  try{const result=await requestFormulaPhoto(source,region,controller.signal,current);if(current())setReply(result);}
  catch{if(current())setError("Распознавание формулы отключено, недоступно или источник изменился. Результат не выдан.");}
  finally{if(generation.current===run){job.current=null;setBusy(false);}}
 };
 return <div className="board-formula-photo-review">
  {!open?<button type="button" className="secondary" onClick={()=>{if(currentRef.current())setOpen(true);}}>Выбрать отдельную формулу на изображении</button>:<>
   <strong>Отдельная формула · экспериментальный режим</strong><small>Выделите прямоугольником одну полную напечатанную формулу. Не включайте соседний текст. Область будет обработана только на собственном сервере; обе модели могут ошибаться.</small>
   <div className="board-formula-photo-crop" onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={()=>{drag.current=null;setRegion(null);}}><img src={cropUrl} alt="Видимая область для выделения формулы" draggable={false}/>{region&&<div className="board-formula-photo-selection" style={{left:`${region.x*100}%`,top:`${region.y*100}%`,width:`${region.width*100}%`,height:`${region.height*100}%`}}/>}</div>
   <div><button type="button" disabled={busy} onClick={()=>{invalidate();setRegion(Object.freeze({x:0,y:0,width:1,height:1}));}}>Вся видимая область — одна формула</button><button type="button" disabled={!region||busy} onClick={()=>void send()}>Распознать выбранную формулу</button><button type="button" onClick={()=>{invalidate();setOpen(false);setRegion(null);}}>Отмена</button></div>
   {busy&&<p role="status">Локальная модель на собственном сервере…</p>}{error&&<p role="alert">{error}</p>}
   {reply&&<><strong>{reply.status==="blocked"?"Модели не выдали допустимых кандидатов.":reply.rawDisagreement||reply.agreement==="disagreement"?"Варианты отличаются. Проверьте каждый символ.":"Автоматического выбора нет. Даже совпадающие варианты могут быть ошибочны."}</strong>
    {(["S","U"] as const).map(name=>{const c=reply.candidates[name];return <div className="board-formula-photo-candidate" key={name}><b>Модель {name}</b>{c.status==="candidate"?<><pre>{c.raw}</pre>{c.actual!==c.raw&&<><small>Вывод модели:</small><pre>{c.actual}</pre></>}<button type="button" onClick={()=>{setText(c.actual!);setChecked(false);}}>В поле сверки</button></>:<small>Нет допустимого кандидата.</small>}{c.warnings.length>0&&<small>Предупреждения: {c.warnings.join(" · ")}</small>}</div>})}
    <textarea aria-label="Проверенный текст формулы" value={text} maxLength={8192} onChange={e=>{setText(e.target.value);setChecked(false);}}/>
    <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> Сверил формулу с выбранной областью изображения</label>
    <button type="button" disabled={!checked||!text.trim()||!currentRef.current()} onClick={()=>{if(checked&&text.trim()&&currentRef.current()){onUse(text);invalidate();setOpen(false);setRegion(null);}}}>Перенести проверенную формулу в поле условия (заменит текст)</button>
    <small>Это только текст для последующей сверки. Проверка формата не доказывает правильность формулы. Команды не выполняются, доска не изменяется.</small></>}
  </>}
 </div>;
}
