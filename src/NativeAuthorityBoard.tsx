import {InkAdmissionUnavailable} from "./inkVNextTransport";
import {createLayerProjection} from "./inkVNextLayout";
import {lazy,Suspense,useEffect,useMemo,useRef,useState} from "react";
import {useAdminInvisiblePreference} from "./adminInvisiblePreference";
import type {ApplicationInkEntry} from "./applicationInkEntry";
import type {BoardInkPilotProps} from "./BoardInkPilotApp";
import {selfhostDownloadAsset,selfhostUploadAsset} from "./selfhostApi";
import {getCurrentUser} from "./authStore";
import {getAccountAccess} from "./accountRoleStore";
import {getBoardForUser} from "./boardStore";
import {parseDocument,type Item} from "./boardModel";
import {EraserLimit} from "./inkVNextStreamErase";
import {openOwnedInkSession,createInkSession,isResourceRefusal} from "./inkVNextSession";
import {classifyApplicationEntry,controlledAdmissionUrl} from "./controlledWriterEntry";
import {createMixedLiveOrder,type MixedOrderFrame} from "./inkVNextMixedLiveOrder";
import {previewCuts,splitLiveFrame} from "./boardLiveInkFrame";
import {createConnectorDependencies} from "./boardConnectorProjection";
import {createAuthorityFrame} from "./authorityFrame";
import {createPilotRasterAssets} from "./inkPilotRasterAssets";
import type {AuthorityEditorProps} from "./BoardApp";
import {BoardLoadingScreen} from "./BrowserBoardLandscape";
const Board=lazy(()=>import("./BoardApp"));
const LegacyRecovery=lazy(()=>import("./LegacyRetainedRecoveryMenu"));
type Config=BoardInkPilotProps & Pick<ApplicationInkEntry,"applicationOrigin"|"nativeBoard"|"importedEditor"|"editableImport">;
type Owned=Awaited<ReturnType<typeof openOwnedInkSession>>;
type Session=ReturnType<typeof createInkSession>;
function canonical(v:unknown){return JSON.stringify(v,(_key,value)=>value&&typeof value==="object"&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value)}
function eraserNotice(error:EraserLimit){
  switch(error.message){
    case "cut_fragment_capacity":return "Штрих делится на слишком много частей. Уменьшите ластик или выберите режим «Штрих».";
    case "ink_mask_capacity":return "Достигнут предел частичных вырезов одного штриха. Удалите штрих целиком или измените размер ластика.";
    default:return "После разреза в штрихе слишком много точек. Попробуйте стереть его другим движением или целиком.";
  }
}
export default function NativeAuthorityBoard({config}:{config:Config}){
  const [revision,restart]=useState(0);
  const [paused,setPaused]=useState<{key:IDBValidKey;paused:boolean}[]>([]);
  const [showPaused,setShowPaused]=useState(false);
  function download(data:unknown){
    const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="lektrus-vnext-recovery.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function pausedAction(key:IDBValidKey,resume:boolean){
    const active=presenceSession.current;
    if(!active||!("readParked" in active))return;
    if(!resume){download(await active.readParked(key));return}
    if(!window.confirm("Повторить отправку сохранённой очереди? Это действие снова откроет доску. Движения вне очереди останутся в файле восстановления."))return;
    try{await active.resumeParked(key)}
    finally{
      if(active.status().state==="closed"){
        await active.close(true);
        restart(v=>v+1);
      }
    }
  }
  const [props,setProps]=useState<AuthorityEditorProps|null>(null);
  const [adminInvisible,changeAdminInvisible]=useAdminInvisiblePreference();
  const invisibleRef=useRef(adminInvisible);invisibleRef.current=adminInvisible;
  const presenceSession=useRef<Session|Owned|undefined>(undefined);
  useEffect(()=>presenceSession.current?.setPresenceVisible(),[adminInvisible]);
  const [status,setStatus]=useState("connecting");
  const [ready,setReady]=useState(false),[editReady,setEditReady]=useState(false);
  const [error,setError]=useState("");
  const [limit,setLimit]=useState<EraserLimit|null>(null);
  useEffect(()=>{
    if(!limit)return;
    const timeout=window.setTimeout(()=>setLimit(null),5000);
    return ()=>window.clearTimeout(timeout);
  },[limit]);
  const [recover,setRecover]=useState<(()=>Promise<void>)|null>(null);
  useEffect(()=>{
    setPaused([]);setShowPaused(false);setProps(null);setRecover(null);setStatus("connecting");setError("");setLimit(null);setReady(false);setEditReady(false);
    let cancelled=false,session:Session|Owned|undefined,admitted=false,frameId=0;
    type Timing=import("./inkVNextTransport").InkTimingEvent&{atMs:number};
    const timing:Timing[]=[];
    let projected:{items:Item[];sequence:number;started:number}|undefined;
    const timingCapacity=4096;
    let timingIndex=0;
    const trace=(event:import("./inkVNextTransport").InkTimingEvent)=>{
      timing[timingIndex]={...event,atMs:performance.now()};
      timingIndex=(timingIndex+1)%timingCapacity;
    };
    let stop=()=>{};
    const listeners=new Set<()=>void>();
    const native=config.nativeBoard===true;
    const editable=native||config.editableImport===true;
    const order=createMixedLiveOrder(editable);
    const frozenItems=new Map<string,Item>();
    let verifiedAssets:ReturnType<typeof createPilotRasterAssets>|undefined;
    function disposeAssets(){verifiedAssets?.dispose();verifiedAssets=undefined}
    const projection=createAuthorityFrame(frozenItems);
    const layers=createLayerProjection();
    let layoutRevision=-1;
    // Membership and final geometry go through the ordinary projection.
    // Append-only changes are consumed by the mounted stroke itself.
    const streaming=new Set<string>();
    const cuts=new Map<string,readonly string[]>();
    let controls="",lastPainted:Item[]|undefined;
    let accepted:MixedOrderFrame|null=null,current:Item[]|null=null;
    const publish=()=>{for(const listener of listeners)listener()};
    let pausing=false;
    function project(){
      if(cancelled||!session)return;
      const state=session.status();
      if(state.state==="blocked"&&isResourceRefusal(state.blockedReason)&&"pauseRejected" in session){
        if(pausing)return;
        pausing=true;
        const active=session;
        void active.pauseRejected().then(async()=>{
          await active.close(true);
          if(!cancelled)restart(v=>v+1);
        }).catch(()=>{if(!cancelled){setError("Не удалось сохранить отдельную копию очереди. Выгрузите изменения перед выходом.");setStatus("blocked")}});
        return;
      }
      setStatus(state.state);
      setReady(admitted&&state.state==="online"&&state.recovered&&(!config.canWrite||state.writable));
      setEditReady(admitted&&config.canWrite&&session.canStartGesture("move"));
      if(!admitted||!accepted||state.state==="blocked"||state.state==="closed"||state.state!=="online"){
        current=null;publish();return;
      }
      const view=session.mixedConfirmedView();
      if(!view||!view.hasSnapshot()){current=null;publish();return;}
      const moves=session.mixedObjectMove(),draw=session.mixedLocalDraw();
      const previous=current;
      const painted=projection.paint(previewCuts(accepted,cuts),{
        pose:id=>moves?.getProjected(id)??view.getObjectPose(id),
        stroke:session.get,ids:session.getIds,confirmed:view.get,pending:id=>draw?.getPending(id)
      });
      const layout=session.getLayout();
      if(lastPainted!==painted||!previous||layoutRevision!==layout.revision){
        layoutRevision=layout.revision;
        current=splitLiveFrame(layers(painted,layout),previous,streaming);
        lastPainted=painted;
      }
      const nextControls=[session.canUndo(),session.canRedo(),state.writable,state.state,session.canStartGesture("draw"),session.canStartGesture("cut")].join("/");
      if(previous!==current&&current)projected={items:current,sequence:state.sequence,started:performance.now()};
      if(previous!==current||controls!==nextControls){controls=nextControls;publish()}
    }
    function schedule(){
      if(cancelled||frameId)return;
      frameId=requestAnimationFrame(()=>{
        frameId=0;
        const start=performance.now();
        try{
          project();
          const sequence=session?.status().sequence;
          if(current&&sequence!==undefined)trace({phase:"projection",sequence,elapsedMs:performance.now()-start});
        }catch(e){projection.reset();setError(String(e));current=null;publish()}
      });
    }
    const report=(e:unknown)=>{
      if(cancelled)return;
      if(e instanceof EraserLimit)setLimit(e);
      else setError(String(e));
    };
    void (async()=>{try{
      const grant=config.rasterGrant;
      if(native===Boolean(config.importedEditor)||!config.objectMotion||!grant||
        (native&&grant.assets.length!==0)||config.pdfAttachmentGrant)throw Error("authority_source_scope");
      const source=parseDocument(JSON.stringify(config.legacyDocument));
      if(native){
        if(source.items.length||source.ink?.length||config.importedInkIds?.length)throw Error("native_source_not_empty");
      }else{
        const imported=new Set(config.importedInkIds??[]);
        const assetIds=new Set<string>();
        const grantedAssets=new Map(grant.assets.map(entry=>[entry.id,entry.mime]));
        for(const item of source.items){
          if(item.hidden||item.groupId)throw Error("imported_source_scope");
          if(item.kind==="pen"||item.kind==="marker"){
            if(!imported.delete(item.id))throw Error("imported_source_identity");
          }else{
            if((!editable&&!["text","shape","image"].includes(item.kind))||imported.has(item.id)||frozenItems.has(item.id))
              throw Error("imported_source_scope");
            if(item.kind==="image"){
              if(!item.assetId||grantedAssets.get(item.assetId)!==item.mime)
                throw Error("imported_asset_scope");
              assetIds.add(item.assetId);
            }
            frozenItems.set(item.id,item);
          }
        }
        if(imported.size||assetIds.size!==grant.assets.length)throw Error("imported_source_identity");
      }
      const user=await getCurrentUser();
      if(!user||user.id!==config.author)throw Error("native_account_scope");
      const [board,access]=await Promise.all([getBoardForUser(user,config.board),getAccountAccess()]);
      if(cancelled)return;
      if(!board||board.id!==config.board)throw Error("native_board_scope");
      const canWrite=board.role!=="viewer"&&board.participantRole!=="observer"&&!board.planReadOnly;
      if(config.canWrite!==canWrite)throw Error("native_role_scope");
      const connectionAdmission={
        async prepare(secret:string,signal:AbortSignal){
          disposeAssets();admitted=false;accepted=null;current=null;projection.reset();setReady(false);setEditReady(false);publish();
          const url=controlledAdmissionUrl(config.url,location.hostname,config.board,config.applicationOrigin);
          let payload:unknown;
          try{
            const response=await fetch(url,{headers:{Authorization:"Bearer "+secret},
              credentials:"omit",redirect:"error",cache:"no-store",signal});
            if([408,502,503,504].includes(response.status))throw new InkAdmissionUnavailable();
            if(!response.ok||signal.aborted)throw Error("native_reauthorization");
            payload=await response.json();
          }catch(error){
            if(!signal.aborted&&error instanceof TypeError)throw new InkAdmissionUnavailable();
            throw error;
          }
          const fresh=classifyApplicationEntry(payload,config.board,config.author,config.applicationOrigin);
          if(signal.aborted||fresh.nativeBoard!==config.nativeBoard||fresh.importedEditor!==config.importedEditor||fresh.editableImport!==config.editableImport||
            fresh.objectMotion!==true||!("rasterGrant" in fresh)||canonical(fresh.rasterGrant)!==canonical(grant)||
            fresh.canWrite!==config.canWrite||fresh.pilotEpoch!==config.pilotEpoch||
            fresh.legacyVersion!==config.legacyVersion||fresh.sourceDigest!==config.sourceDigest||
            canonical(fresh.legacyDocument)!==canonical(config.legacyDocument)||
            canonical(fresh.importedInkIds)!==canonical(config.importedInkIds))throw Error("native_reauthorization");
          if(!native&&grant.assets.length){
            // Exact credential and frozen inventory used for this socket's
            // verified bytes. Normal BoardApp gets a Blob, never a source URL.
            const loader=createPilotRasterAssets({...config,token:async()=>secret},
              location.hostname,grant,true);
            verifiedAssets=loader;
            const abort=()=>loader.dispose();
            signal.addEventListener("abort",abort,{once:true});
            try{
              await loader.prepare(grant.assets.map(e=>e.id));
              if(cancelled||signal.aborted||verifiedAssets!==loader)throw Error("imported_asset_cancelled");
            }catch(e){loader.dispose();if(verifiedAssets===loader)verifiedAssets=undefined;throw e}
            finally{signal.removeEventListener("abort",abort)}
          }
        },
        revoke(){disposeAssets();admitted=false;accepted=null;current=null;projection.reset();if(!cancelled){setReady(false);setEditReady(false);publish()}}
      };
      const options={
        author:config.author,board:config.board,writer:config.writer,url:config.url,token:config.token,
        credentialLease:config.credentialLease,pilotEpoch:config.pilotEpoch,expectedBoard:config.board,
        objectMotion:true,nativeObjects:editable,areaErase:true,
        presenceVisibility:access.isAdmin?()=>!invisibleRef.current:undefined,cursorExchange:true,
        objectBounds:(id:string)=>{
          const body=session?.getConfirmedObjectPose(id)?.body??frozenItems.get(id);
          return body?{width:Number(body.width),height:Number(body.height),locked:body.locked===true}:undefined;
        },canDraw:()=>config.canWrite,canEdit:()=>config.canWrite,guardMetadata:{},
        connectionAdmission,mixedOrder:{requireAcceptedFrame:true,onFrame:(frame:MixedOrderFrame|null)=>{
          if(cancelled||!session)return false;
          if(!frame){admitted=false;accepted=null;current=null;projection.reset();setReady(false);setEditReady(false);publish();return false}
          const view=session.mixedConfirmedView();
          if(!view||!view.hasSnapshot()||view.getSequence()<frame.inkSequence||
            frame.legacyVersion!==config.legacyVersion)return false;
          const legacyIds=view.getObjectPoseIds();
          if(editable?legacyIds.some(id=>!view.getObjectPose(id)?.body)||
            [...frozenItems].some(([id,item])=>{
              const pose=view.getObjectPose(id);
              return !pose?.body||pose.body.kind!==item.kind||pose.body.createdBy!==item.createdBy||
                pose.body.assetId!==item.assetId||(pose.generation===1&&(pose.x!==item.x||pose.y!==item.y));
            }):
            legacyIds.length!==frozenItems.size||legacyIds.some(id=>{
              const item=frozenItems.get(id),pose=view.getObjectPose(id);
              return !item||!pose||pose.body!==undefined||(!item.locked?false:pose.generation!==1)||
                (pose.generation===1&&(pose.x!==item.x||pose.y!==item.y));
            }))return false;
          // install validates every ID, owner and position with the exact
          // inventory. Don't allocate another combined set for each begin.
          const ids=view.getIds();
          if(ids.length+legacyIds.length!==frame.entries.length)return false;
          try{
            accepted=order.install({...frame,inkSequence:view.getSequence()},
              {inkSequence:view.getSequence(),legacyVersion:config.legacyVersion,inkIds:ids,legacyIds});
            admitted=true;schedule();return true;
          }catch(e){report(e);return false}
        }},
        onChange:schedule,onError:report,onTiming:trace
      };
      const opened=config.canWrite?await openOwnedInkSession(options):createInkSession(options);
      if(cancelled){await opened.close(true);return}
      session=opened;presenceSession.current=opened;
      if(config.canWrite){
        const active=opened as Owned;
        void active.parked().then(keys=>{if(!cancelled)setPaused(keys)}).catch(report);
        setRecover(()=>async()=>download(await active.exportBlockedRecovery()));
      }
      const changed=(keys:ReadonlySet<string>,snapshot:boolean)=>{projection.change(keys,snapshot);schedule()};
      // Imported arrows may depend on finished ink as well as ordinary
      // objects. Rebuild the ordered frame only for these dependencies.
      // No scan of the board on ordinary draws or pointer samples.
      const linked=editable&&!native?createConnectorDependencies():undefined;
      const posesChanged=(keys:ReadonlySet<string>,snapshot:boolean)=>{
        if(linked)linked.update(keys,snapshot,id=>opened.getConfirmedObjectPose(id)?.body);
        changed(keys,snapshot);
      };
      const gestures=opened.mixedLocalGestures();
      const inkChanged=(keys:ReadonlySet<string>,snapshot:boolean)=>{
        if(snapshot){streaming.clear();cuts.clear()}
        const dirty=new Set<string>();
        for(const id of keys){
          const fragments=gestures?.getCut(id);
          if(fragments)cuts.set(id,fragments.map(child=>child.id));
          else cuts.delete(id);
          const stroke=opened.get(id);
          if(stroke&&!stroke.finished&&!stroke.masks?.length&&(streaming.size<32||streaming.has(id))){
            if(streaming.has(id))continue;
            streaming.add(id);
          }else streaming.delete(id);
          dirty.add(id);
        }
        if(snapshot||dirty.size)changed(dirty,snapshot||!!linked?.touches(dirty));
      };
      const subscriptions=[opened.subscribeChanges(inkChanged),
        opened.mixedConfirmedView()?.subscribeChanges(()=>{if(layoutRevision!==opened.getLayout().revision)schedule()}),
        opened.mixedConfirmedView()?.subscribeObjectPoses(posesChanged),
        opened.mixedObjectMove()?.subscribeChanges(changed)];
      stop=()=>subscriptions.forEach(unsubscribe=>unsubscribe?.());
      const authorityEditor:AuthorityEditorProps["authorityEditor"]={
        board:config.board,author:config.author,epoch:config.pilotEpoch,canWrite:config.canWrite,nativeObjects:editable,imported:!native,applicationServices:true,
        initialDocument:source,session:opened,getItems:()=>current,
        liveInk:{get:opened.get,subscribeChanges:opened.subscribeChanges},
        physicalPreviews:editable?opened.physicalPreviews:undefined,
        cursors:{send:opened.sendCursor,subscribe:opened.subscribeCursors},
        rendered(items){
          if(projected?.items!==items)return;
          const {sequence,started}=projected;
          projected=undefined;
          trace({phase:"render_commit",sequence,elapsedMs:performance.now()-started});
          if(!document.hidden)requestAnimationFrame(()=>{
            if(!cancelled&&!document.hidden)trace({phase:"next_frame",sequence,elapsedMs:performance.now()-started});
          });
        },
        async recoverPath(file){
          if(!config.canWrite||!config.pilotEpoch||file.size>8*1024*1024)throw Error("Проверьте размер файла и доступ к доске.");
          const {readRecoveryPath}=await import("./inkVNextRecoveryPath");
          const path=readRecoveryPath(await file.text(),config.author,config.board,config.writer,config.pilotEpoch);
          if(cancelled||!admitted||!opened.status().writable)throw Error("Дождитесь подключения к доске.");
          if(window.confirm("Применить движения ластика ("+path.sweeps.length+") только к оставшемуся фрагменту? Другие штрихи не будут затронуты."))
            opened.resumePath(path.id,path.sweeps);
        },
        readTiming:()=>({timeOrigin:performance.timeOrigin,events:timing.length<timingCapacity?timing.slice():
          [...timing.slice(timingIndex),...timing.slice(0,timingIndex)]}),
        focus:{available:opened.canFocus,send:opened.sendFocus,subscribe:opened.subscribeFocus},
        subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
        async uploadAsset(id,file){
          if(!editable||cancelled||!admitted||!opened.status().writable||!config.canWrite)throw Error("Нет прав на загрузку");
          await selfhostUploadAsset(config.board,id,file,false);
          if(cancelled||!admitted||!opened.status().writable)throw Error("Соединение прервано");
          return file.type;
        },
        async readAsset(id,signal){
          const allowed=()=>!cancelled&&!signal?.aborted&&admitted&&opened.status().state==="online"&&
            current?.some(item=>(item.kind==="image"||item.kind==="pdf")&&item.assetId===id);
          if(!allowed())throw Error("native_attachment_not_admitted");
          const data=grant.assets.some(entry=>entry.id===id)?verifiedAssets?.source(id).blob:
            editable?await selfhostDownloadAsset(config.board,id):undefined;
          if(!data||!allowed())throw Error("native_attachment_not_admitted");
          return data;
        }
      };
      setProps({authorityEditor,editor:{authUser:user,boardSummary:board,accountRole:access.role,isAppAdmin:access.isAdmin,
        onBackToBoards:config.onExit,onLogout:config.onExit,onBoardChanged:()=>{},
        onAdminInvisibleChange:access.isAdmin?changeAdminInvisible:undefined}});
      opened.start();schedule();
    }catch(e){report(e);setStatus("blocked")}})();
    return()=>{cancelled=true;if(presenceSession.current===session)presenceSession.current=undefined;disposeAssets();if(frameId)cancelAnimationFrame(frameId);stop();listeners.clear();void session?.close(true).catch(()=>{})};
  },[config,revision]);
  // Session readiness changes on every pen down/up. Keep that status local
  // to the host. BoardApp subscribes to document and command changes itself.
  const editor=useMemo(()=>props?<Board {...props} editor={{...props.editor,adminInvisible}}/>:null,[props,adminInvisible]);
  // The same BoardApp remains mounted while reconnecting. Never reveal a
  // frozen fallback or open another writer. Explicit recovery is available.
  return <div data-board-authority="vnext" data-authority-state={status} data-authority-ready={ready} data-authority-edit-ready={editReady} style={{display:"contents"}}>
    {/* Only the normal board loader before the editor mounts. Reconnection
        and diagnostics must not insert boxes ahead of the full-screen app. */}
    {status!=="blocked"&&!props&&<BoardLoadingScreen/>}
    {paused.length>0&&status==="online"&&<div className="board-authority-error" role="status" style={{maxHeight:"35vh",overflow:"auto",pointerEvents:"auto"}}>
      <button onClick={()=>setShowPaused(v=>!v)}>{paused.some(row=>row.paused)?"Отложенные изменения":"Копии восстановления"} ({paused.length})</button>
      {showPaused&&<><p>Копии сохранены в этом браузере. {paused.some(row=>row.paused)&&"Достигнут предел ресурсов. Повторите отправку после освобождения места."}</p>
        {paused.map(({key,paused:canResume},i)=><div key={String(key)}>
          <button onClick={()=>void pausedAction(key,false).catch(e=>setError(String(e)))}>Выгрузить копию {i+1}</button>
          {canResume&&<button disabled={!editReady} onClick={()=>void pausedAction(key,true).catch(e=>setError(String(e)))}>Повторить отправку</button>}
        </div>)}</>}
    </div>}
    {limit&&!error&&status!=="blocked"&&<div className="board-authority-error" role="status" style={{pointerEvents:"none"}}>{eraserNotice(limit)}</div>}
    {error&&status!=="blocked"&&<div className="board-authority-error" role="alert">{error}</div>}
    {status==="blocked"&&<div className="board-server-overlay board-recovery-overlay"><section className="board-server-card board-recovery-card" role="alertdialog" aria-modal="true" aria-label="Не удалось подключиться к доске">
      <h1>Не удалось подключиться к доске</h1>
      <p>{error||"Соединение недоступно. Ваши неподтверждённые операции сохраняются отдельно."}</p>
      <div className="board-recovery-actions">
      {recover&&<button onClick={()=>void recover().catch(e=>setError(String(e)))}>Выгрузить несохранённые операции</button>}
      {config.importedEditor&&!props&&<Suspense fallback={null}><LegacyRecovery key={config.board+":"+config.author} board={config.board} account={config.author} migration/></Suspense>}
      <button onClick={()=>{if(!config.canWrite||window.confirm("Выйти? Неподтверждённые операции останутся в локальном журнале."))config.onExit()}}>К доскам</button>
      </div>
    </section></div>}
    {editor&&<Suspense fallback={status==="blocked"?null:<BoardLoadingScreen/>}>{editor}</Suspense>}
  </div>;
}

