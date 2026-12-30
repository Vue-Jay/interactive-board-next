import {useEffect,useRef,useState} from "react";
import {openInkRecovery,type RetainedInkOutbox} from "./retainedInkRecovery";

type Scope={account:string;board:string;writer:string};
type Reader=Awaited<ReturnType<typeof openInkRecovery>>;
export default function InkRetainedRecoveryMenu({account,board,writer}:Scope){
  const [rows,setRows]=useState<readonly RetainedInkOutbox[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++},[]);
  const clear=()=>{generation.current++;setRows(null);setBusy(false);setError(false)};
  async function runRead<T>(action:(reader:Reader)=>Promise<T>,accept:(data:T)=>void){
    const current=++generation.current;
    setBusy(true);setError(false);
    let reader:Reader|undefined;
    try{
      reader=await openInkRecovery(account,board,writer);
      if(generation.current!==current)return;
      const data=await action(reader);
      if(generation.current===current)accept(data);
    }catch{if(generation.current===current)setError(true)}
    finally{reader?.close();if(generation.current===current)setBusy(false)}
  }
  function inspect(){
    setRows(null);
    void runRead(reader=>reader.list(),setRows);
  }
  function download(epoch:number|null){
    void runRead(reader=>reader.read(epoch),data=>{
      if(!data.batches.length){setRows(null);setError(true);return}
      const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
      const link=document.createElement("a");link.href=url;
      link.download="lektrus-recovery-"+(epoch??"unversioned")+".json";
      try{link.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
    });
  }
  return <details data-ink-retained-recovery onToggle={event=>{if(!event.currentTarget.open)clear()}}>
    <summary aria-label="Несохранённые операции нового движка">Несохранённые операции нового движка</summary>
    <p>Локальные данные этого устройства и редактора. Выгрузка не отправляет операции на сервер.</p>
    <button type="button" disabled={busy} onClick={inspect}>{busy?"Чтение…":"Проверить очереди операций"}</button>
    {error&&<p role="alert">Очередь недоступна или изменилась. Проверьте её повторно.</p>}
    {rows?.length===0&&<p role="status">Несохранённых операций нет.</p>}
    {rows?.map(row=><div key={row.epoch??"unversioned"}>
      {row.epoch===null?"Без эпохи":"Эпоха "+row.epoch}: {row.count} пакетов ({row.bytes} байт).
      <button type="button" disabled={busy} onClick={()=>download(row.epoch)}>
        {row.epoch===null?"Выгрузить очередь без эпохи":"Выгрузить очередь эпохи "+row.epoch}
      </button>
    </div>)}
  </details>;
}
