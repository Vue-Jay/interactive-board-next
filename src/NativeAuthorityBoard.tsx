import {lazy,Suspense,useEffect,useState} from "react";
import type {ApplicationInkEntry} from "./applicationInkEntry";
import type {BoardInkPilotProps} from "./BoardInkPilotApp";
import {selfhostDownloadAsset,selfhostUploadAsset} from "./selfhostApi";
import {getCurrentUser} from "./authStore";
import {getAccountAccess} from "./accountRoleStore";
import {getBoardForUser} from "./boardStore";
import {parseDocument,type Item} from "./boardModel";
import {openOwnedInkSession,createInkSession} from "./inkVNextSession";
import {classifyApplicationEntry,controlledAdmissionUrl} from "./controlledWriterEntry";
import {createMixedLiveOrder,type MixedOrderFrame} from "./inkVNextMixedLiveOrder";
import {projectAuthorityStroke} from "./boardAppAuthorityProjection";
import type {ConfirmedStroke} from "./inkVNextStore";
import type {AuthorityEditorProps} from "./BoardApp";
const Board=lazy(()=>import("./BoardApp"));
type Config=BoardInkPilotProps & Pick<ApplicationInkEntry,"applicationOrigin"|"nativeBoard">;
type Owned=Awaited<ReturnType<typeof openOwnedInkSession>>;
type Session=ReturnType<typeof createInkSession>;
function canonical(v:unknown){return JSON.stringify(v,(_key,value)=>value&&typeof value==="object"&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value)}
export default function NativeAuthorityBoard({config}:{config:Config}){
  const [props,setProps]=useState<AuthorityEditorProps|null>(null);
  const [status,setStatus]=useState("connecting");
  const [ready,setReady]=useState(false),[editReady,setEditReady]=useState(false);
  const [error,setError]=useState("");
  const [recover,setRecover]=useState<(()=>Promise<void>)|null>(null);
  useEffect(()=>{
    setProps(null);setRecover(null);setStatus("connecting");setError("");setReady(false);setEditReady(false);
    let cancelled=false,session:Session|Owned|undefined,admitted=false,frameId=0;
    let stop=()=>{};
    const listeners=new Set<()=>void>();
    const order=createMixedLiveOrder(true);
    const cache=new WeakMap<ConfirmedStroke,Item>();
    const localPreviewIds=new Set<string>();
    let accepted:MixedOrderFrame|null=null,current:Item[]|null=null;
    const publish=()=>{for(const listener of listeners)listener()};
    function project(){
      if(cancelled||!session)return;
      const state=session.status();
      setStatus(state.state);
      setReady(admitted&&state.state==="online"&&state.recovered&&(!config.canWrite||state.writable));
      setEditReady(admitted&&config.canWrite&&session.canStartGesture("move"));
      if(!admitted||!accepted||state.state==="blocked"||state.state==="closed"||state.state!=="online"){
        current=null;publish();return;
      }
      const view=session.mixedConfirmedView();
      if(!view||!view.hasSnapshot()){current=null;publish();return;}
      const confirmed=new Set(view.getIds());
      const ids=session.getIds();
      const items:Item[]=[];
      // A membership update waits for the server order frame. Existing
      // confirmed geometry and local preview can keep painting in between.
      const ordered=accepted.entries.map(e=>e.id),orderedSet=new Set(ordered),liveIds=new Set(ids);
      for(const id of localPreviewIds)if(orderedSet.has(id)||!liveIds.has(id))localPreviewIds.delete(id);
      for(const id of ids)if(!orderedSet.has(id)&&(!confirmed.has(id)||session.mixedLocalDraw()?.getPending(id)))localPreviewIds.add(id);
      const keys=[...ordered,...localPreviewIds];
      for(const id of new Set(keys)){
        const pose=session.mixedObjectMove()?.getProjected(id)??view.getObjectPose(id);
        if(pose?.body){
          if(!pose.body.hidden)items.push({...pose.body,id,x:pose.x,y:pose.y} as Item);
          continue;
        }
        const stroke=session.get(id);if(!stroke)continue;
        let item=cache.get(stroke);
        if(!item){item=projectAuthorityStroke(stroke);cache.set(stroke,item)}
        items.push(item);
      }
      current=items;publish();
    }
    function schedule(){
      if(cancelled||frameId)return;
      frameId=requestAnimationFrame(()=>{frameId=0;try{project()}catch(e){setError(String(e));current=null;publish()}});
    }
    const report=(e:unknown)=>{if(!cancelled)setError(String(e))};
    void (async()=>{try{
      if(!config.nativeBoard||!config.objectMotion||!config.rasterGrant||config.rasterGrant.assets.length||
        config.pdfAttachmentGrant||config.importedInkIds?.length)throw Error("native_source_not_empty");
      const source=parseDocument(JSON.stringify(config.legacyDocument));
      if(source.items.length||source.ink?.length)throw Error("native_source_not_empty");
      const user=await getCurrentUser();
      if(!user||user.id!==config.author)throw Error("native_account_scope");
      const [board,access]=await Promise.all([getBoardForUser(user,config.board),getAccountAccess()]);
      if(cancelled)return;
      if(!board||board.id!==config.board)throw Error("native_board_scope");
      const canWrite=board.role!=="viewer"&&board.participantRole!=="observer"&&!board.planReadOnly;
      if(config.canWrite!==canWrite)throw Error("native_role_scope");
      const connectionAdmission={
        async prepare(secret:string,signal:AbortSignal){
          admitted=false;accepted=null;current=null;localPreviewIds.clear();setReady(false);setEditReady(false);publish();
          const response=await fetch(controlledAdmissionUrl(config.url,location.hostname,config.board,config.applicationOrigin),
            {headers:{Authorization:"Bearer "+secret},credentials:"omit",redirect:"error",cache:"no-store",signal});
          if(!response.ok||signal.aborted)throw Error("native_reauthorization");
          const fresh=classifyApplicationEntry(await response.json(),config.board,config.author,config.applicationOrigin);
          if(signal.aborted||!fresh.nativeBoard||fresh.canWrite!==config.canWrite||fresh.pilotEpoch!==config.pilotEpoch||
            fresh.legacyVersion!==config.legacyVersion||fresh.sourceDigest!==config.sourceDigest||
            canonical(fresh.legacyDocument)!==canonical(config.legacyDocument)||
            canonical(fresh.importedInkIds)!==canonical(config.importedInkIds))throw Error("native_reauthorization");
        },
        revoke(){admitted=false;accepted=null;current=null;localPreviewIds.clear();if(!cancelled){setReady(false);setEditReady(false);publish()}}
      };
      const options={
        author:config.author,board:config.board,writer:config.writer,url:config.url,token:config.token,
        credentialLease:config.credentialLease,pilotEpoch:config.pilotEpoch,expectedBoard:config.board,
        objectMotion:true,nativeObjects:true,
        objectBounds:(id:string)=>{
          const body=session?.getConfirmedObjectPose(id)?.body;
          return body?{width:Number(body.width),height:Number(body.height),locked:false}:undefined;
        },canDraw:()=>config.canWrite,canEdit:()=>config.canWrite,guardMetadata:{},
        connectionAdmission,mixedOrder:{requireAcceptedFrame:true,onFrame:(frame:MixedOrderFrame|null)=>{
          if(cancelled||!session)return false;
          if(!frame){admitted=false;accepted=null;current=null;localPreviewIds.clear();setReady(false);setEditReady(false);publish();return false}
          const view=session.mixedConfirmedView();
          if(!view||!view.hasSnapshot()||view.getSequence()<frame.inkSequence||
            frame.legacyVersion!==config.legacyVersion)return false;
          const legacyIds=view.getObjectPoseIds();
          if(legacyIds.some(id=>!view.getObjectPose(id)?.body))return false;
          const ids=view.getIds(),set=new Set([...ids,...legacyIds]);
          if(set.size!==frame.entries.length||frame.entries.some(e=>!set.has(e.id)))return false;
          try{
            accepted=order.install({...frame,inkSequence:view.getSequence()},
              {inkSequence:view.getSequence(),legacyVersion:config.legacyVersion,inkIds:ids,legacyIds});
            admitted=true;schedule();return true;
          }catch(e){report(e);return false}
        }},
        onChange:schedule,onError:report
      };
      const opened=config.canWrite?await openOwnedInkSession(options):createInkSession(options);
      if(cancelled){await opened.close(true);return}
      session=opened;
      if(config.canWrite){
        const active=opened as Owned;
        setRecover(()=>async()=>{
          const data=await active.exportBlockedRecovery();
          const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
          const link=document.createElement("a");link.href=url;link.download="lektrus-vnext-recovery.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        });
      }
      stop=opened.subscribeChanges(schedule);
      const authorityEditor:AuthorityEditorProps["authorityEditor"]={
        board:config.board,author:config.author,epoch:config.pilotEpoch,canWrite:config.canWrite,
        initialDocument:source,session:opened,getItems:()=>current,
        subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
        async uploadAsset(id,file){
          if(cancelled||!admitted||!opened.status().writable||board.role!=="owner")throw Error("Нет прав на загрузку");
          await selfhostUploadAsset(config.board,id,file,false);
          if(cancelled||!admitted||!opened.status().writable)throw Error("Соединение прервано");
          return file.type;
        },
        async readAsset(id,signal){
          const allowed=()=>!cancelled&&!signal?.aborted&&admitted&&opened.status().state==="online"&&
            current?.some(item=>(item.kind==="image"||item.kind==="pdf")&&item.assetId===id);
          if(!allowed())throw Error("native_attachment_not_admitted");
          const data=await selfhostDownloadAsset(config.board,id);
          if(!data||!allowed())throw Error("native_attachment_not_admitted");
          return data;
        }
      };
      setProps({authorityEditor,editor:{authUser:user,boardSummary:board,accountRole:access.role,
        onBackToBoards:config.onExit,onLogout:config.onExit,onBoardChanged:()=>{}}});
      opened.start();schedule();
    }catch(e){report(e);setStatus("blocked")}})();
    return()=>{cancelled=true;if(frameId)cancelAnimationFrame(frameId);stop();listeners.clear();void session?.close(true).catch(()=>{})};
  },[config]);
  // The same BoardApp remains mounted while reconnecting. Never reveal a
  // frozen fallback or open another writer. Explicit recovery is available.
  return <div data-board-authority="vnext" data-authority-state={status} data-authority-ready={ready} data-authority-edit-ready={editReady} style={{display:"contents"}}>
    {status!=="online"&&<div role="status">{status==="blocked"?"Доступ закрыт":"Подключаем новый движок…"}</div>}
    {error&&<div role="alert">{error}</div>}
    {status==="blocked"&&<div role="alert" style={{position:"fixed",top:8,left:8,zIndex:10000,background:"white",padding:8}}>
      {recover&&<button onClick={()=>void recover().catch(e=>setError(String(e)))}>Выгрузить несохранённые операции</button>}
      <button onClick={()=>{if(!config.canWrite||window.confirm("Выйти? Неподтверждённые операции останутся в локальном журнале."))config.onExit()}}>К доскам</button>
    </div>}
    {props?<Suspense fallback={<div role="status">Загружаем доску…</div>}><Board {...props}/></Suspense>:<button onClick={config.onExit}>К доскам</button>}
  </div>;
}
