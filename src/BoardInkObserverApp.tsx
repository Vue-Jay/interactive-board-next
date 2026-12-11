/** Explicit receive-only pilot. No writer session, IndexedDB, Web Lock,
 * optimistic projection, history or pointer adapter. Server read authority
 * and epoch checks remain mandatory on the existing experimental socket. */
import {useEffect,useRef,useState} from "react";
import type {BoardInkPilotProps} from "./BoardInkPilotApp";
import {createInkTransport} from "./inkVNextTransport";
import {createConfirmedInkStore} from "./inkVNextStore";
import {mountMixedInkRenderer} from "./inkVNextMixedRenderer";
import {prepareBoardInkLegacy,renderBoardInkLegacy,visiblePilotRasterIds} from "./BoardInkLegacyVisuals";
import {createPilotRasterAssets} from "./inkPilotRasterAssets";
import {controlledAdmissionUrl} from "./controlledWriterEntry";
import {mountInkPilotCamera,readInkPilotControls} from "./inkPilotCamera";
import "./App.css";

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
    let raster:ReturnType<typeof createPilotRasterAssets>|undefined;
    function fail(){
      if(cancelled||failed)return;
      failed=true;
      target.style.visibility="hidden";
      camera?.dispose();camera=undefined;
      renderer?.dispose();renderer=undefined;
      raster?.dispose();raster=undefined;
      setStatus("blocked");
      transport?.close();
    }
    void (async()=>{try{
      controlledAdmissionUrl(config.url,window.location.hostname);
      if(!Number.isSafeInteger(config.pilotEpoch)||config.pilotEpoch<1)throw Error("invalid_pilot_epoch");
      const legacy=prepareBoardInkLegacy(config.legacyVersion,config.legacyDocument,config.importedInkIds);
      // Controlled admission binds the public inventory to this mount.
      // The source partition still refuses images until visual acceptance.
      const assets=createPilotRasterAssets(config,window.location.hostname,config.rasterGrant);raster=assets;
      await assets.prepare(visiblePilotRasterIds(legacy));
      if(cancelled||failed)return;
      const store=createConfirmedInkStore(fail);
      renderer=mountMixedInkRenderer(target,store,{renderLegacy:(body,doc)=>renderBoardInkLegacy(body,doc,assets.url),onError:fail});
      camera=mountInkPilotCamera(svg.current!,target,legacy.view,{canNavigate:()=>!failed&&!cancelled,touchNavigate:()=>true,controls:readInkPilotControls(config.author),onError:fail});
      transport=createInkTransport({url:config.url,token:config.token,pilotEpoch:config.pilotEpoch,expectedBoard:config.board,store,
        mixedOrder:{requireAcceptedFrame:true,onFrame:frame=>{
          if(cancelled||failed||!renderer)return false;
          if(!frame){renderer.suspend();target.style.visibility="hidden";setStatus("syncing");return false}
          try{renderer.install(frame,legacy);target.style.visibility="visible";setStatus("online");return true}
          catch{fail();return false}
        }},
        onState(next){
          if(cancelled||failed)return;
          if(next==="blocked"||next==="closed"){fail();return}
          if(next!=="online"){target.style.visibility="hidden";setStatus(next)}
        }});
      transport.start();
    }catch{fail()}})();
    return ()=>{cancelled=true;camera?.dispose();transport?.close();renderer?.dispose();raster?.dispose();target.style.visibility="hidden"};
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
