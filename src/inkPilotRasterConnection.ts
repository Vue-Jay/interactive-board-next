/** Connection-scoped raster authorization. Never reuse a previous socket's URLs. */
import {readControlledEntry,controlledAdmissionUrl,type EntryScope} from "./controlledWriterEntry";
import {createPilotRasterAssets,type PilotRasterGrant} from "./inkPilotRasterAssets";
import {checkedInkBoard} from "./inkPilotBoardScope";
type Config=EntryScope&{url:string;sourceDigest?:string;rasterGrant?:PilotRasterGrant;canWrite:boolean;applicationOrigin?:string;legacyDocument?:unknown;importedInkIds?:readonly string[]};
export function createPilotRasterConnection(config:Config,root:SVGGElement,ids:readonly string[],pageHost:string){
  controlledAdmissionUrl(config.url,pageHost,config.board,config.applicationOrigin);
  if(!checkedInkBoard(config.board)||!checkedInkBoard(config.author)||
    !Number.isSafeInteger(config.pilotEpoch)||config.pilotEpoch<1||
    !Number.isSafeInteger(config.legacyVersion)||config.legacyVersion<1)throw Error("pilot_raster_connection_scope");
  const grant=config.rasterGrant;
  if(config.applicationOrigin===undefined&&!grant?.assets.length&&!ids.length)return undefined;
  if(!grant||grant.board!==config.board||grant.author!==config.author||
    grant.pilotEpoch!==config.pilotEpoch||grant.legacyVersion!==config.legacyVersion||
    !config.sourceDigest||!(/^[a-f0-9]{64}$/).test(config.sourceDigest))throw Error("pilot_raster_connection_scope");
  const expected=new Map(grant.assets.map(e=>[e.id,{...e}]));
  if(expected.size!==grant.assets.length||ids.some(id=>!expected.has(id)))throw Error("pilot_raster_connection_scope");
  const digest=config.sourceDigest;
  const canonical=(v:unknown)=>JSON.stringify(v,(_key,value)=>value&&typeof value==="object"&&!Array.isArray(value)?
    Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
  const source=config.applicationOrigin!==undefined?canonical(config.legacyDocument):undefined;
  const imported=config.applicationOrigin!==undefined?JSON.stringify(config.importedInkIds??[]):undefined;
  const images=()=>root.querySelectorAll("[data-pilot-raster-id]");
  let generation=0,assets:ReturnType<typeof createPilotRasterAssets>|undefined,prepared=false,revealed=false;
  root.style.visibility="hidden";
  function revoke(){
    ++generation;prepared=revealed=false;
    root.style.visibility="hidden";
    try{for(const node of Array.from(images()))node.removeAttribute("src")}
    finally{assets?.dispose();assets=undefined}
  }
  function url(id:string){
    if(!prepared||!assets)throw Error("pilot_raster_connection_unavailable");
    return assets.url(id);
  }
  async function prepare(secret:string,signal:AbortSignal){
    revoke();const current=generation;
    const valid=()=>!signal.aborted&&current===generation;
    if(!valid())throw Error("pilot_raster_connection_cancelled");
    const abort=()=>{if(current===generation)revoke()};
    signal.addEventListener("abort",abort,{once:true});
    try{
      // The exact same credential is used by admission, asset GET and socket hello.
      const token=async()=>secret;
      const decision=await readControlledEntry(config,config.url,pageHost,token,signal,undefined,config.applicationOrigin);
      if(!valid())throw Error("pilot_raster_connection_cancelled");
      if(decision.kind==="recovery"||(config.canWrite&&decision.kind!=="pilot")||
        (config.applicationOrigin!==undefined&&!config.canWrite&&decision.kind!=="observer")||
        decision.source.sourceDigest!==digest||
        (config.applicationOrigin!==undefined&&(canonical(decision.source.document)!==source||
          JSON.stringify(decision.source.importedInkIds)!==imported))||
        decision.source.rasterAssets.length!==expected.size||
        decision.source.rasterAssets.some(e=>{
          const prior=expected.get(e.id);
          return !prior||prior.mime!==e.mime||prior.size!==e.size||prior.sha256!==e.sha256;
        }))throw Error("pilot_raster_connection_denied");
      const fresh=createPilotRasterAssets({...config,token},pageHost,{board:config.board,author:config.author,pilotEpoch:config.pilotEpoch,legacyVersion:config.legacyVersion,assets:decision.source.rasterAssets});
      assets=fresh;
      await fresh.prepare(ids);
      if(!valid())throw Error("pilot_raster_connection_cancelled");
      prepared=true;
    }catch(error){if(current===generation)revoke();throw error}
    finally{signal.removeEventListener("abort",abort)}
  }
  function reveal(){
    if(!prepared)throw Error("pilot_raster_connection_unavailable");
    if(!revealed){
      try{
        // Reused immutable mixed slots still point to the previous URL. Restore
        // their sources only after an accepted frame from the new socket.
        const nodes=Array.from(images()).map(node=>({node,src:url(node.getAttribute("data-pilot-raster-id")!)}));
        for(const {node,src} of nodes)node.setAttribute("src",src);
        revealed=true;
      }catch(error){revoke();throw error}
    }
    root.style.visibility="visible";
  }
  return {prepare,revoke,url,reveal};
}
