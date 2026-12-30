/** Explicit receive-only pilot. No writer session, IndexedDB, Web Lock,
 * optimistic projection, history or pointer adapter. Server read authority
 * and epoch checks remain mandatory on the existing experimental socket. */
import {useEffect,useRef,useState} from "react";
import type {BoardInkPilotProps} from "./BoardInkPilotApp";
import {createInkTransport} from "../../../src/inkVNextTransport";
import {createConfirmedInkStore} from "../../../src/inkVNextStore";
import {mountMixedInkRenderer} from "../../../src/inkVNextMixedRenderer";
import {prepareBoardInkLegacy,prepareBoardInkPdfPreviewLegacy,renderBoardInkLegacy,visiblePilotRasterIds} from "../../../src/BoardInkLegacyVisuals";
import {createPilotPdfConnection} from "../../../src/inkPilotPdfConnection";
import {createPilotRasterConnection} from "../../../src/inkPilotRasterConnection";
import {controlledAdmissionUrl} from "../../../src/controlledWriterEntry";
import {mountInkPilotCamera,readInkPilotControls} from "../../../src/inkPilotCamera";
import "../../../src/App.css";

export default function BoardInkObserverApp({config}:{config:BoardInkPilotProps}){
  const world=useRef<SVGGElement>(null),svg=useRef<SVGSVGElement>(null);
  const [status,setStatus]=useState("connecting");
  useEffect(()=>{
    let cancelled=false,failed=false;
    const target=world.current!;
    target.style.visibility="hidden";
    let renderer:ReturnType<typeof mountMixedInkRenderer>|undefined;
    let transport:ReturnType<typeof createInkTransport>|undefined;
    let camera:ReturnType<typeof mountInkPilotCamera>|undefined;
    let raster:ReturnType<typeof createPilotRasterConnection>|ReturnType<typeof createPilotPdfConnection>;
    function fail(){
      if(cancelled||failed)return;
      failed=true;
      target.style.visibility="hidden";
      camera?.dispose();camera=undefined;
      renderer?.dispose();renderer=undefined;
      raster?.revoke();raster=undefined;
      setStatus("blocked");
      transport?.close();
    }
    void (async()=>{try{
      controlledAdmissionUrl(config.url,window.location.hostname,config.board,config.applicationOrigin);
      if(!Number.isSafeInteger(config.pilotEpoch)||config.pilotEpoch<1)throw Error("invalid_pilot_epoch");
      const pdf=config.pdfAttachmentGrant!==undefined;
      const legacy=(pdf?prepareBoardInkPdfPreviewLegacy:prepareBoardInkLegacy)(config.legacyVersion,config.legacyDocument,config.importedInkIds);
      const assets=pdf?createPilotPdfConnection(config,target,window.location.hostname):createPilotRasterConnection(config,target,visiblePilotRasterIds(legacy),window.location.hostname,fail);
      raster=assets;
      const store=createConfirmedInkStore(fail,config.objectMotion===true);
      renderer=mountMixedInkRenderer(target,store,{renderLegacy:(body,doc)=>renderBoardInkLegacy(body,doc,assets&&("rasterUrl" in assets?assets.rasterUrl:assets.url),assets&&"pdfUrl" in assets?assets.pdfUrl:undefined,!pdf&&!!assets),onError:fail});
      camera=mountInkPilotCamera(svg.current!,target,legacy.view,{canNavigate:()=>!failed&&!cancelled,touchNavigate:()=>true,controls:readInkPilotControls(config.author),onError:fail});
      transport=createInkTransport({url:config.url,token:config.token,credentialLease:config.credentialLease,pilotEpoch:config.pilotEpoch,expectedBoard:config.board,objectMotion:config.objectMotion,store,connectionAdmission:assets,
        mixedOrder:{requireAcceptedFrame:true,onFrame:frame=>{
          if(cancelled||failed||!renderer)return false;
          if(!frame){renderer.suspend();target.style.visibility="hidden";setStatus("syncing");return false}
          try{renderer.install(frame,legacy);assets?.reveal();target.style.visibility="visible";setStatus("online");return true}
          catch{fail();return false}
        }},
        onState(next){
          if(cancelled||failed)return;
          if(next==="blocked"||next==="closed"){fail();return}
          if(next!=="online"){target.style.visibility="hidden";setStatus(next)}
        }});
      transport.start();
    }catch{fail()}})();
    return ()=>{cancelled=true;camera?.dispose();transport?.close();renderer?.dispose();raster?.revoke();target.style.visibility="hidden"};
  },[config]);
  return <main data-board-ink-observer="true" data-ink-observer-state={status}
    style={{display:"flex",flexDirection:"column",height:"100dvh",background:"#f7f7f8"}}>
    <header style={{display:"flex",alignItems:"center",gap:8,padding:8}}>
      <strong>Доска Lektrus · наблюдатель</strong>
      <span role="status">{status==="online"?"Только просмотр":status==="blocked"?"Доступ закрыт":"Ожидание синхронизации"}</span>
      <button type="button" onClick={config.onExit}>Выйти</button>
    </header>
    <svg ref={svg} aria-label="Тестовая доска" style={{width:"100%",flex:1,minHeight:0,background:"#fff"}}><g ref={world}/></svg>
  </main>;
}
