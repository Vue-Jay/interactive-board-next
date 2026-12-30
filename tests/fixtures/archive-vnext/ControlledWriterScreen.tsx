import {useEffect,useState} from "react";
import BoardInkPilotApp,{type BoardInkPilotProps} from "./BoardInkPilotApp";
import LegacyRetainedRecoveryMenu from "../../../src/LegacyRetainedRecoveryMenu";
import InkRetainedRecoveryMenu from "../../../src/InkRetainedRecoveryMenu";
import {readControlledEntry,type EntryDecision} from "../../../src/controlledWriterEntry";

type Resolved={config:BoardInkPilotProps;decision:EntryDecision;pilot?:BoardInkPilotProps};
// This explicit disposable entry is not used by the production App router.
// Do not mount either writer for an unrecognized or unavailable admission.
export default function ControlledWriterEntry({config}:{config:BoardInkPilotProps}){
  const [resolved,setResolved]=useState<Resolved|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void readControlledEntry(config,config.url,window.location.hostname,config.token,controller.signal).then(decision=>{
      if(controller.signal.aborted)return;
      const pilot=decision.kind!=="recovery"?{...config,canWrite:config.canWrite&&decision.kind==="pilot",pilotEpoch:decision.source.epoch,
        legacyVersion:decision.source.version,legacyDocument:decision.source.document,
        importedInkIds:decision.source.importedInkIds,sourceDigest:decision.source.sourceDigest,rasterGrant:{board:config.board,author:config.author,
          pilotEpoch:decision.source.epoch,legacyVersion:decision.source.version,assets:decision.source.rasterAssets}}:undefined;
      setResolved({config,decision,pilot});
    });
    return ()=>controller.abort();
  },[config]);
  if(!resolved||resolved.config!==config)return <main data-controlled-entry="loading" role="status">Проверка допуска…</main>;
  if(resolved.pilot)return <BoardInkPilotApp config={resolved.pilot}/>;
  const d=resolved.decision;
  return <main data-controlled-entry="recovery" style={{padding:16}}>
    <h2>Редактор не открыт</h2>
    <p role="status">Доступ к записи не подтверждён. Повторно откройте доску.</p>
    {d.kind==="recovery"&&d.authenticated&&<>
      <LegacyRetainedRecoveryMenu key={config.board+":"+config.author} board={config.board} account={config.author}/>
      <InkRetainedRecoveryMenu key={JSON.stringify([config.author,config.board,config.writer])}
        account={config.author} board={config.board} writer={config.writer}/>
    </>}
    <button type="button" onClick={config.onExit}>Выйти</button>
  </main>;
}
