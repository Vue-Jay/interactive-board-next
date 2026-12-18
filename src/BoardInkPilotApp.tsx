/** Explicit loopback-only BoardApp entry for the experimental mixed writer.
 * The current App router never supplies this prop. It is not a production
 * protocol switch, and it cannot open an arbitrary remote board endpoint.
 */
import {useEffect,useRef,useState} from "react";
import {controlledAdmissionUrl} from "./controlledWriterEntry";
import {openOwnedInkSession} from "./inkVNextSession";
import type {InkCredentialLease} from "./inkVNextTransport";
import BoardInkObserverApp from "./BoardInkObserverApp";
import {mountBoardInkPilotSurface} from "./BoardInkPilotSurface";
import {prepareBoardInkLegacy,prepareBoardInkPdfPreviewLegacy,renderBoardInkLegacy,visiblePilotRasterIds} from "./BoardInkLegacyVisuals";
import {createPilotPdfConnection} from "./inkPilotPdfConnection";
import type {PilotRasterGrant} from "./inkPilotRasterAssets";
import {createPilotRasterConnection} from "./inkPilotRasterConnection";
import {mountInkPilotCamera,readInkPilotControls} from "./inkPilotCamera";
import {inkPilotMountKey} from "./inkPilotBoardScope";
import type {InkSurfaceTool} from "./inkVNextSurface";
import {EraserInterruption,type StreamingEraserMode} from "./inkVNextStreamErase";
import {BoardMotionInterruption} from "./inkVNextMotionNotice";
import type {RetainedInkOutbox} from "./inkVNextOutbox";
import {inkStrokeStyle,readInkPreferences,withInkSetting,writeInkPreferences,type InkTool,type InkToolSettings,
  DEFAULT_ERASER_DIAMETER,PILOT_ERASER_DIAMETERS,eraserWorldRadius} from "./inkPreferences";
import "./App.css";

export type BoardInkPilotProps={
  board:string;author:string;writer:string;url:string;token:()=>Promise<string>;credentialLease?:InkCredentialLease;applicationOrigin?:string;
  legacyVersion:number;legacyDocument:unknown;importedInkIds?:readonly string[];sourceDigest?:string;rasterGrant?:PilotRasterGrant;pdfAttachmentGrant?:unknown;pilotEpoch:number;canWrite:boolean;objectMotion?:boolean;onExit:()=>void;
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
  // Keep matched isolated fixture settings; the normal route shares the
  // account's existing legacy-board pen and marker preferences.
  const [inkPreferences,setInkPreferences]=useState(()=>config.applicationOrigin?readInkPreferences(config.author):
    {pen:{color:"#123456",size:4},marker:{color:"#123456",size:12}});
  const preferencesRef=useRef(inkPreferences);
  const toolRef=useRef<InkSurfaceTool>({kind:"draw",style:inkStrokeStyle(inkPreferences,"pen")});
  const [eraserDiameter,setEraserDiameter]=useState(DEFAULT_ERASER_DIAMETER);
  const eraserDiameterRef=useRef(DEFAULT_ERASER_DIAMETER);
  const [eraserMode,setEraserMode]=useState<StreamingEraserMode>("partial");
  const eraserModeRef=useRef<StreamingEraserMode>("partial");
  const [brushOpen,setBrushOpen]=useState(false);
  const brushRoot=useRef<HTMLDivElement>(null);
  const selected=useRef(new Set<string>());
  const handRef=useRef(false);
  const [hand,setHand]=useState(false);
  const [selectionCount,setSelectionCount]=useState(0);
  const [tool,setTool]=useState("pen"),[status,setStatus]=useState("connecting"),[writable,setWritable]=useState(false);
  const [readiness,setReadiness]=useState({draw:false,edit:false,active:false});
  const [retained,setRetained]=useState<readonly RetainedInkOutbox[]>([]);
  const [error,setError]=useState(""),[history,setHistory]=useState({undo:false,redo:false}),[exitReady,setExitReady]=useState(false);
  const [interruption,setInterruption]=useState<EraserInterruption|BoardMotionInterruption|null>(null);
  useEffect(()=>{
    if(!interruption)return;
    const timeout=window.setTimeout(()=>setInterruption(null),5000);
    return ()=>window.clearTimeout(timeout);
  },[interruption]);
  useEffect(()=>{
    let cancelled=false,session:Owned|null=null,host:Host|null=null;
    let camera:ReturnType<typeof mountInkPilotCamera>|null=null;
    let raster:ReturnType<typeof createPilotRasterConnection>|ReturnType<typeof createPilotPdfConnection>;
    function disposeSurface(){camera?.dispose();camera=null;host?.dispose();host=null;raster?.revoke();raster=undefined}
    setInterruption(null);
    const report=(reason:unknown)=>{
      if(cancelled)return;
      if(reason instanceof EraserInterruption||reason instanceof BoardMotionInterruption)setInterruption(reason);
      else setError(String(reason));
    };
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
        const assets=pdf?createPilotPdfConnection(config,world.current!,window.location.hostname):createPilotRasterConnection(config,world.current!,visiblePilotRasterIds(legacy),window.location.hostname,report);
        raster=assets;
        if(!assets)world.current!.style.visibility="visible";
        const opened=await openOwnedInkSession({
          author:config.author,board:config.board,writer:config.writer,url:config.url,token:config.token,credentialLease:config.credentialLease,pilotEpoch:config.pilotEpoch,expectedBoard:config.board,
          objectMotion:config.objectMotion,
          objectBounds:id=>{
            const entry=legacy.items.get(id),body=entry?.body as {kind?:string;width?:number;height?:number;locked?:boolean}|undefined;
            if(!entry||entry.hidden||entry.groupId!==null||!body||!(body.kind==="text"||body.kind==="shape"||body.kind==="image")||
              typeof body.width!=="number"||typeof body.height!=="number")return undefined;
            return {width:body.width,height:body.height,locked:body.locked===true};
          },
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
            const chosen=toolRef.current;
            if(chosen.kind!=="move"){
              if(!opened.canStartGesture(chosen.kind))return null;
              // Snapshot the radius once per admitted gesture. The camera
              // cannot change while the surface owns a pointer.
              if(chosen.kind==="cut"&&config.applicationOrigin){
                if(!camera)return null;
                return {kind:"cut",radius:eraserWorldRadius(eraserDiameterRef.current,camera.getView().zoom),mode:eraserModeRef.current};
              }
              return chosen;
            }
            const target=event.target instanceof Element?event.target:null;
            const ink=target?.closest("[data-ink-id]")?.getAttribute("data-ink-id");
            const ordinary=config.objectMotion?target?.closest('[data-mixed-motion="true"]')?.getAttribute("data-mixed-id"):null;
            const id=ink??ordinary;
            const view=opened.mixedConfirmedView();
            if(!id||!view)return null;
            const isObject=!!ordinary&&!ink;
            const eligible=(key:string)=>isObject?!!view.getObjectPose(key)&&
              (legacy.items.get(key)?.body as {locked?:boolean}|undefined)?.locked!==true:
              !!view.get(key)&&!opened.isLockedInk(key);
            if(!eligible(id))return null;
            // Do not mix ink and ordinary targets in one unsupported batch.
            if([...selected.current].some(key=>!eligible(key)))selected.current.clear();
            if(event.shiftKey){
              if(selected.current.has(id))selected.current.delete(id);else selected.current.add(id);
              setSelectionCount(selected.current.size);return null;
            }
            const kind=isObject?"objectMove":"move";
            if(!opened.canStartGesture(kind))return null;
            if(!selected.current.has(id)){selected.current.clear();selected.current.add(id)}
            const ids=[...selected.current].filter(eligible);
            selected.current=new Set(ids);setSelectionCount(ids.length);
            return ids.length?{kind,ids}:null;
          },report,(body,doc)=>renderBoardInkLegacy(body,doc,assets&&("rasterUrl" in assets?assets.rasterUrl:assets.url),assets&&"pdfUrl" in assets?assets.pdfUrl:undefined,!pdf&&!!assets));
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
  // Only install the dismissal listener while the settings popover is open.
  // Never keep a document-wide pointer listener on the drawing hot path.
  useEffect(()=>{
    if(!brushOpen)return;
    if(!writable){setBrushOpen(false);return}
    const dismiss=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!brushRoot.current?.contains(event.target))setBrushOpen(false);
    };
    document.addEventListener("pointerdown",dismiss,true);
    return ()=>document.removeEventListener("pointerdown",dismiss,true);
  },[brushOpen,writable]);
  function choose(kind:"pen"|"marker"|"cut"|"move"){
    setTool(kind);setBrushOpen(false);
    if(kind!=="move"){selected.current.clear();setSelectionCount(0)}
    toolRef.current=kind==="move"?{kind:"move",ids:[]}:kind==="cut"?{kind:"cut",radius:8}:{kind:"draw",style:inkStrokeStyle(preferencesRef.current,kind)};
  }
  function changeBrush(kind:InkTool,patch:Partial<InkToolSettings>){
    if(!config.applicationOrigin||!sessionRef.current?.status().writable)return;
    const next=withInkSetting(preferencesRef.current,kind,patch);
    preferencesRef.current=next;setInkPreferences(next);
    writeInkPreferences(config.author,next);
    if(toolRef.current.kind==="draw"&&toolRef.current.style.kind===kind)
      toolRef.current={kind:"draw",style:inkStrokeStyle(next,kind)};
  }
  function changeEraserDiameter(size:number){
    if(!config.applicationOrigin||!sessionRef.current?.status().writable||
      !PILOT_ERASER_DIAMETERS.some(value=>value===size))return;
    eraserDiameterRef.current=size;setEraserDiameter(size);
  }
  function changeEraserMode(mode:StreamingEraserMode){
    if(!config.applicationOrigin||!sessionRef.current?.status().writable)return;
    eraserModeRef.current=mode;setEraserMode(mode);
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
  const brushKind=tool==="pen"||tool==="marker"?tool:null;
  const erasing=tool==="cut",settingsAvailable=!!brushKind||erasing;
  const toolReady=writable&&(brushKind?readiness.draw:readiness.edit);
  const finishing=writable&&!readiness.active&&!toolReady;
  return <main data-board-ink-pilot="true" data-ink-pilot-state={status}
    data-ink-draw-ready={writable&&readiness.draw} data-ink-edit-ready={writable&&readiness.edit} style={{display:"flex",flexDirection:"column",height:"100dvh",background:"#f7f7f8"}}>
    <header style={{display:"flex",alignItems:"center",gap:8,padding:8,flexWrap:"wrap"}}>
      <strong>Доска Lektrus · {config.applicationOrigin?"новый движок (пилот)":"тестовый движок"}</strong>
      {config.applicationOrigin&&<span>{config.objectMotion?
        "Доступны инструменты штрихов и перемещение поддерживаемых текста и фигур; остальные объекты только для просмотра.":
        "Доступны инструменты штрихов; остальные объекты только для просмотра."}</span>}
      <span role="status" style={{minWidth:190}}>{finishing?"Сохранение действия…":writable?"Готово":status==="blocked"?"Доступ закрыт":!config.canWrite&&status==="online"?"Только просмотр":"Ожидание синхронизации"}</span>
      {(["pen","marker","cut","move"] as const).map((kind,i)=><button type="button" key={kind} aria-pressed={tool===kind}
        disabled={!writable} onClick={()=>choose(kind)}>{["Карандаш","Маркер","Ластик","Перемещение"][i]}</button>)}
      {config.applicationOrigin&&<div ref={brushRoot} style={{position:"relative",flex:"0 0 64px"}}>
        <button type="button" aria-label={erasing?"Настройки ластика":"Настройки штриха"} aria-expanded={settingsAvailable&&brushOpen&&writable}
          disabled={!writable||!settingsAvailable} onClick={()=>setBrushOpen(open=>!open)}
          style={{display:"inline-flex",alignItems:"center",justifyContent:"center",gap:4,width:"100%"}}>
          <span aria-hidden="true" style={{width:12,height:12,border:"1px solid #888",borderRadius:"50%",background:brushKind?inkPreferences[brushKind].color:"transparent"}}/>
          {brushKind?inkPreferences[brushKind].size:erasing?<span data-pilot-eraser-diameter={eraserDiameter} data-pilot-eraser-mode={eraserMode}>{eraserDiameter}</span>:"—"}
        </button>
        {settingsAvailable&&brushOpen&&writable&&<div role="group" aria-label={erasing?"Параметры ластика":"Параметры штриха"}
          onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();setBrushOpen(false)}}}
          style={{position:"absolute",top:"100%",right:0,zIndex:10,width:220,padding:12,background:"#fff",color:"#222",border:"1px solid #bbb",borderRadius:8,boxShadow:"0 4px 12px #0002",display:"grid",gap:8}}>
          {brushKind?<><label>Цвет <input type="color" aria-label="Цвет штриха" value={inkPreferences[brushKind].color}
            onChange={e=>changeBrush(brushKind,{color:e.currentTarget.value})}/></label>
          <label>Толщина: {inkPreferences[brushKind].size}
            <input type="range" aria-label="Толщина штриха" min={brushKind==="pen"?.5:1} max={brushKind==="pen"?22:48} step={.5}
              value={inkPreferences[brushKind].size} onChange={e=>changeBrush(brushKind,{size:e.currentTarget.valueAsNumber})}
              style={{display:"block",width:"100%"}}/>
          </label></>:<>
            <span>Диаметр ластика: {eraserDiameter} px</span>
            <div role="group" aria-label="Размер ластика" style={{display:"flex",flexWrap:"wrap",gap:4}}>
              {PILOT_ERASER_DIAMETERS.map(size=><button type="button" key={size} aria-label={size+" пикселей"}
                aria-pressed={eraserDiameter===size} onClick={()=>changeEraserDiameter(size)}>{size}</button>)}
            </div>
            <div role="group" aria-label="Режим ластика" style={{display:"flex",gap:4}}>
              <button type="button" aria-label="Стирать участок линии" aria-pressed={eraserMode==="partial"}
                onClick={()=>changeEraserMode("partial")}>Часть</button>
              <button type="button" aria-label="Стирать весь штрих одним касанием" aria-pressed={eraserMode==="stroke"}
                onClick={()=>changeEraserMode("stroke")}>Штрих</button>
            </div>
          </>}
          <button type="button" onClick={()=>setBrushOpen(false)}>Готово с настройками</button>
        </div>}
      </div>}
      <button type="button" aria-pressed={hand} disabled={!writable||!exitReady}
        onClick={()=>{handRef.current=!handRef.current;setHand(handRef.current)}}>Рука (касания)</button>
      {tool==="move"&&<span data-pilot-selection-count={selectionCount}>Выбрано: {selectionCount}. Shift + щелчок для группы</span>}
      <button type="button" disabled={!writable||!history.undo} onClick={()=>historyAction(false)}>Отменить</button>
      <button type="button" disabled={!writable||!history.redo} onClick={()=>historyAction(true)}>Повторить</button>
      <button type="button" disabled={!exitReady&&!(config.applicationOrigin&&status==="blocked"&&!sessionRef.current)} onClick={config.onExit}>Выйти</button>
      {status==="blocked"&&sessionRef.current&&<button type="button" onClick={()=>void exportBlocked()}>Выгрузить несохранённые операции</button>}
      {retained.map(row=><span key={row.epoch??"unversioned"}>Сохранены операции другой версии: {row.count}. <button type="button" onClick={()=>void exportRetained(row.epoch)}>Выгрузить JSON</button></span>)}
      {interruption&&!error&&status!=="blocked"&&<span aria-live="polite">{interruption.message}</span>}
      {error&&<span role="alert">{error}</span>}
    </header>
    {tool==="move"&&<style>{`[data-board-ink-pilot] [data-mixed-layer="ink"] > [data-ink-id] { pointer-events: visibleStroke; }
      [data-board-ink-pilot] [data-mixed-motion="true"] > g > foreignObject { pointer-events: all; }`}</style>}
    <svg ref={svg} aria-label="Тестовая доска" style={{width:"100%",flex:1,minHeight:0,background:"#fff",cursor:finishing?"wait":undefined}}><g ref={world}/></svg>
  </main>;
}
