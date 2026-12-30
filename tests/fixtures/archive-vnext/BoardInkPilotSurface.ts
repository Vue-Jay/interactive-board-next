/** Shared isolated BoardApp pilot surface. It never mounts the legacy
 * document writer. The embedding owner MUST obtain an exclusive server grant.
 */
import type {createInkSession} from "../../../src/inkVNextSession";
import {mountInkSurface,type InkSurfaceTool} from "./inkVNextSurface";
import {mountMixedInkRenderer} from "./inkVNextMixedRenderer";
import {renderBoardInkLegacy,type prepareBoardInkLegacy} from "./BoardInkLegacyVisuals";
import type {MixedOrderFrame} from "../../../src/inkVNextMixedLiveOrder";
type Session=ReturnType<typeof createInkSession>;
type Legacy=ReturnType<typeof prepareBoardInkLegacy>;

export function mountBoardInkPilotSurface(surface:SVGSVGElement,world:SVGGElement,session:Session,legacy:Legacy,
    tool:(event:PointerEvent)=>InkSurfaceTool|null,onError:(error:unknown)=>void,renderLegacy=renderBoardInkLegacy){
  const confirmed=session.mixedConfirmedView();
  if(!confirmed)throw Error("pilot_mixed_session_required");
  let renderer:ReturnType<typeof mountMixedInkRenderer>|undefined;
  const adapter=mountInkSurface(surface,world,session,{tool,onError,mountRenderer(target){
    const mounted=mountMixedInkRenderer(target,confirmed,{localDraw:session.mixedLocalDraw()??undefined,
      localGestures:session.mixedLocalGestures()??undefined,localObjectMove:session.mixedObjectMove()??undefined,renderLegacy,onError});
    renderer=mounted;
    return {metrics:mounted.metrics,dispose:mounted.dispose,setCamera(x,y,zoom){
      if(![x,y,zoom].every(Number.isFinite)||zoom<=0)throw Error("invalid_camera");
      target.setAttribute("transform","translate("+x+" "+y+") scale("+zoom+")");
    }};
  }});
  if(!renderer){adapter.dispose();throw Error("pilot_renderer_missing")}
  const mounted=renderer;
  let disposed=false;
  return {adapter,renderer:mounted,accept(frame:MixedOrderFrame|null){
    if(disposed)return false;
    try{if(frame){mounted.install(frame,legacy);return true}mounted.suspend()}
    catch(error){onError(error)}
    return false;
  },dispose(){if(!disposed){disposed=true;adapter.dispose()}}};
}
