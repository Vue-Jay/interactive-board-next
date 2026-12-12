/** Explicit loopback-only BoardApp entry for the experimental mixed writer.
 * The current App router never supplies this prop. It is not a production
 * protocol switch, and it cannot open an arbitrary remote board endpoint.
 */
import {useEffect,useRef,useState} from "react";
import {controlledAdmissionUrl} from "./controlledWriterEntry";
import {openOwnedInkSession} from "./inkVNextSession";
import BoardInkObserverApp from "./BoardInkObserverApp";
import {mountBoardInkPilotSurface} from "./BoardInkPilotSurface";
import {prepareBoardInkLegacy,prepareBoardInkPdfPreviewLegacy,renderBoardInkLegacy,visiblePilotRasterIds} from "./BoardInkLegacyVisuals";
import {createPilotPdfConnection} from "./inkPilotPdfConnection";
import type {PilotRasterGrant} from "./inkPilotRasterAssets";
import {createPilotRasterConnection} from "./inkPilotRasterConnection";
import {mountInkPilotCamera,readInkPilotControls} from "./inkPilotCamera";
import {inkPilotMountKey} from "./inkPilotBoardScope";
import type {InkSurfaceTool} from "./inkVNextSurface";
import type {RetainedInkOutbox} from "./inkVNextOutbox";
import "./App.css";

export type BoardInkPilotProps={
  board:string;author:string;writer:string;url:string;token:()=>Promise<string>;applicationOrigin?:string;
  legacyVersion:number;legacyDocument:unknown;importedInkIds?:readonly string[];sourceDigest?:string;rasterGrant?:PilotRasterGrant;pdfAttachmentGrant?:unknown;pilotEpoch:number;canWrite:boolean;onExit:()=>void;
};
type Owned=Awaited<ReturnType<typeof openOwnedInkSession>>;
type Host=ReturnType<typeof mountBoardInkPilotSurface>;

export default function BoardInkPilotApp({config}:{config:BoardInkPilotProps}){
  const key=inkPilotMountKey(config);
  return config.canWrite?<BoardInkPilotWriter key={key} config={config}/>:<BoardInkObserverApp key={key} config={config}/>;
}
function BoardInkPilotWriter({config}:{config:BoardInkPilotProps}){
  const svg=useRef<SVGSVGElement>(null),world=useRef<SVGGElement>(null);
  const sessionRef=useRef<Owned|null>(null);
  const toolRef=useRef<InkSurfaceTool>({kind:"draw",style:{kind:"pen",color:"#123456",weight:4}});
  const selected=useRef(new Set<string>());
  const handRef=useRef(false);
  const [hand,setHand]=useState(false);
  const [selectionCount,setSelectionCount]=useState(0);
  const [tool,setTool]=useState("pen"),[status,setStatus]=useState("connecting"),[writable,setWritable]=useState(false);
  const [readiness,setReadiness]=useState({draw:false,edit:false,active:false});
  const [retained,setRetained]=useState<readonly RetainedInkOutbox[]>([]);
  const [error,setError]=useState(""),[history,setHistory]=useState({undo:false,redo:false}),[exitReady,setExitReady]=useState(false);
  useEffect(()=>{
    let cancelled=false,session:Owned|null=null,host:Host|null=null;
    let camera:ReturnType<typeof mountInkPilotCamera>|null=null;
    let raster:ReturnType<typeof createPilotRasterConnection>|ReturnType<typeof createPilotPdfConnection>;
    function disposeSurface(){camera?.dispose();camera=null;host?.dispose();host=null;raster?.revoke();raster=undefined}
    const report=(reason:unknown)=>{if(!cancelled)setError(String(reason))};
    const update=()=>{
      if(cancelled||!session)return;
      const s=session.status();
      setStatus(s.state);setWritable(s.writable&&config.canWrite);
      const draw=session.canStartGesture("draw"),edit=session.canStartGesture("move"),active=!!s.pointer;
      setReadiness(old=>old.draw===draw&&old.edit===edit&&old.active===active?old:{draw,edit,active});
      const undo=session.canUndo(),redo=session.canRedo();
      setHistory(old=>old.undo===undo&&old.redo===redo?old:{undo,redo});
      setExitReady(!s.pointer&&!s.pendingDraw&&!s.move&&!s.erase&&!s.history.pending&&!s.inFlight);
      if(s.state==="blocked"||s.state==="closed")disposeSurface();
    };
    void (async()=>{
      try{
        controlledAdmissionUrl(config.url,window.location.hostname,config.board,config.applicationOrigin);
        if(!Number.isSafeInteger(config.pilotEpoch)||config.pilotEpoch<1)throw Error("invalid_pilot_epoch");
        const pdf=config.pdfAttachmentGrant!==undefined;
        const legacy=(pdf?prepareBoardInkPdfPreviewLegacy:prepareBoardInkLegacy)(config.legacyVersion,config.legacyDocument,config.importedInkIds);
        // Application mounts always reauthorize; isolated empty fixtures may skip it.
        const assets=pdf?createPilotPdfConnection(config,world.current!,window.location.hostname):createPilotRasterConnection(config,world.current!,visiblePilotRasterIds(legacy),window.location.hostname);
        raster=assets;
        if(!assets)world.current!.style.visibility="visible";
        const opened=await openOwnedInkSession({
          author:config.author,board:config.board,writer:config.writer,url:config.url,token:config.token,pilotEpoch:config.pilotEpoch,expectedBoard:config.board,
          canDraw:()=>config.canWrite,canEdit:()=>config.canWrite,guardMetadata:{},
          connectionAdmission:assets,
          mixedOrder:{requireAcceptedFrame:true,onFrame:frame=>{
            const accepted=host?.accept(frame)??false;
            if(accepted&&frame)try{assets?.reveal()}catch(error){report(error);return false}
            return config.canWrite&&accepted
          }},
          onChange:update,onError:report
        });
        if(cancelled){await opened.close(true);return}
        session=opened;sessionRef.current=opened;
        const previous=await opened.listRetainedOutboxes();
        if(cancelled)return;
        setRetained(previous);
        host=mountBoardInkPilotSurface(svg.current!,world.current!,opened,legacy,
          event=>{
            if(!opened.status().writable||!config.canWrite||camera?.panning()||(event.pointerType==="touch"&&handRef.current))return null;
            if(toolRef.current.kind!=="move")
              return opened.canStartGesture(toolRef.current.kind)?toolRef.current:null;
            const target=event.target instanceof Element?event.target.closest("[data-ink-id]"):null;
            const id=target?.getAttribute("data-ink-id");
            const view=opened.mixedConfirmedView();
            if(!id||!view?.get(id)||opened.isLockedInk(id))return null;
            if(event.shiftKey){
              if(selected.current.has(id))selected.current.delete(id);else selected.current.add(id);
              setSelectionCount(selected.current.size);return null;
            }
            if(!opened.canStartGesture("move"))return null;
            if(!selected.current.has(id)){selected.current.clear();selected.current.add(id)}
            const ids=[...selected.current].filter(key=>!!view.get(key)&&!opened.isLockedInk(key));
            selected.current=new Set(ids);setSelectionCount(ids.length);
            return ids.length?{kind:"move",ids}:null;
          },report,(body,doc)=>renderBoardInkLegacy(body,doc,assets&&("rasterUrl" in assets?assets.rasterUrl:assets.url),assets&&"pdfUrl" in assets?assets.pdfUrl:undefined));
        camera=mountInkPilotCamera(svg.current!,world.current!,legacy.view,{
          canNavigate:()=>!!host&&!host.adapter.pointerActive()&&opened.status().state!=="blocked",
          touchNavigate:()=>handRef.current,controls:readInkPilotControls(config.author),
          apply:v=>host!.adapter.setCamera(v.x,v.y,v.zoom),onError:report});
        opened.start();update();
      }catch(reason){
        report(reason);disposeSurface();
        if(session){try{await session.close(true)}catch(closeError){report(closeError)}}
        if(!cancelled){sessionRef.current=null;setStatus("blocked");setWritable(false);setReadiness({draw:false,edit:false,active:false})}
      }
    })();
    return ()=>{
      cancelled=true;sessionRef.current=null;disposeSurface();
      if(session)void session.close(true).catch(()=>{/* persistent outbox remains */});
    };
  },[config]);
  function choose(kind:"pen"|"marker"|"cut"|"move"){
    setTool(kind);
    if(kind!=="move"){selected.current.clear();setSelectionCount(0)}
    toolRef.current=kind==="move"?{kind:"move",ids:[]}:kind==="cut"?{kind:"cut",radius:8}:{kind:"draw",style:{kind,color:"#123456",weight:kind==="marker"?12:4}};
  }
  function downloadRecovery(data:unknown,filename:string){
    const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download=filename;
    try{link.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
  }
  async function exportBlocked(){
    const session=sessionRef.current;if(!session)return;
    try{
      const data=await session.exportBlockedRecovery();
      if(sessionRef.current!==session)return;
      downloadRecovery(data,"lektrus-recovery-blocked-"+data.epoch+".json");
      if(data.durable.status==="unavailable")
        setError("Выгружены данные из памяти; локальная очередь недоступна.");
    }catch(error){if(sessionRef.current===session)setError(String(error))}
  }
  async function exportRetained(epoch:number|null){
    const session=sessionRef.current;if(!session)return;
    try{
      const data=await session.readRetainedOutbox(epoch);
      if(sessionRef.current!==session)return;
      downloadRecovery(data,"lektrus-recovery-"+(epoch??"unversioned")+".json");
    }catch(error){if(sessionRef.current===session)setError(String(error))}
  }
  function historyAction(redo:boolean){
    const session=sessionRef.current;if(!session)return;
    void (redo?session.redo():session.undo()).catch(e=>setError(String(e)));
  }
  const toolReady=writable&&(tool==="pen"||tool==="marker"?readiness.draw:readiness.edit);
  const finishing=writable&&!readiness.active&&!toolReady;
  return <main data-board-ink-pilot="true" data-ink-pilot-state={status}
    data-ink-draw-ready={writable&&readiness.draw} data-ink-edit-ready={writable&&readiness.edit} style={{display:"flex",flexDirection:"column",height:"100dvh",background:"#f7f7f8"}}>
    <header style={{display:"flex",alignItems:"center",gap:8,padding:8,flexWrap:"wrap"}}>
      <strong>Доска Lektrus · {config.applicationOrigin?"новый движок (пилот)":"тестовый движок"}</strong>
      {config.applicationOrigin&&<span>Доступны инструменты штрихов; остальные объекты только для просмотра.</span>}
      <span role="status" style={{minWidth:190}}>{finishing?"Сохранение действия…":writable?"Готово":status==="blocked"?"Доступ закрыт":!config.canWrite&&status==="online"?"Только просмотр":"Ожидание синхронизации"}</span>
      {(["pen","marker","cut","move"] as const).map((kind,i)=><button type="button" key={kind} aria-pressed={tool===kind}
        disabled={!writable} onClick={()=>choose(kind)}>{["Карандаш","Маркер","Ластик","Перемещение"][i]}</button>)}
      <button type="button" aria-pressed={hand} disabled={!writable||!exitReady}
        onClick={()=>{handRef.current=!handRef.current;setHand(handRef.current)}}>Рука (касания)</button>
      {tool==="move"&&<span data-pilot-selection-count={selectionCount}>Выбрано: {selectionCount}. Shift + щелчок для группы</span>}
      <button type="button" disabled={!writable||!history.undo} onClick={()=>historyAction(false)}>Отменить</button>
      <button type="button" disabled={!writable||!history.redo} onClick={()=>historyAction(true)}>Повторить</button>
      <button type="button" disabled={!exitReady&&!(config.applicationOrigin&&status==="blocked"&&!sessionRef.current)} onClick={config.onExit}>Выйти</button>
      {status==="blocked"&&sessionRef.current&&<button type="button" onClick={()=>void exportBlocked()}>Выгрузить несохранённые операции</button>}
      {retained.map(row=><span key={row.epoch??"unversioned"}>Сохранены операции другой версии: {row.count}. <button type="button" onClick={()=>void exportRetained(row.epoch)}>Выгрузить JSON</button></span>)}
      {error&&<span role="alert">{error}</span>}
    </header>
    {tool==="move"&&<style>{`[data-board-ink-pilot] [data-mixed-layer="ink"] > [data-ink-id] { pointer-events: visibleStroke; }`}</style>}
    <svg ref={svg} aria-label="Тестовая доска" style={{width:"100%",flex:1,minHeight:0,background:"#fff",cursor:finishing?"wait":undefined}}><g ref={world}/></svg>
  </main>;
}
