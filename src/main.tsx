// Keep the public-site styles in the initial HTML stylesheet bundle.
// TatNet serves the landing page through a lazy route; CSS must not depend on that route loading.
import "./nativeCompatibility";
import "./pwaInstall";
import "./lektrusMarketing.css";
import "./lektrusMarketingTypography.css";
// Download is a hash route, so its styles must also be in the initial CSS.
import "./lektrusMarketingDownload.css";
import "./lektrusMarketingNews.css";

import { Capacitor } from "@capacitor/core";
import { pendingSharePath, parseRoute } from "./routes";
import { ensureCurrentWebBuild,showWebBuildUnavailable } from "./webBuildGate";
import { recoverOutdatedChunk } from "./chunkRecovery";
import {mountStartupUnavailable} from "./ServiceUnavailableScreen";
import {installInterfacePreviewEnvironment} from "./lektrusInterfacePreview";
import { installMobileKeyboardDismissal } from "./dismissMobileKeyboard";
installInterfacePreviewEnvironment();
installMobileKeyboardDismissal(Capacitor.isNativePlatform());

// A native iOS app must retain the device viewport when the keyboard focuses
// a compact input. Board pinch gestures use the board camera, independently
// of WebKit's page zoom. Keep browser/PWA accessibility settings unchanged.
if (Capacitor.getPlatform() === "ios") {
  document.querySelector('meta[name="viewport"]')?.setAttribute("content", "width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover");
}

const query=new URLSearchParams(window.location.search);
const pendingInvite=Boolean(pendingSharePath());
const appRoute=query.has("section")||query.has("email_confirmation")||query.has("join")||pendingInvite||query.get("source")==="pwa";
const isPublicSite=window.location.pathname==="/"&&!appRoute&&!Capacitor.isNativePlatform();
// One application entry for every authenticated route, including email confirmation.
// The public site and site builder remain separate public-facing entry points only.
async function start(){
  const route=parseRoute(window.location.pathname);
  const result=await ensureCurrentWebBuild(()=>true,route.kind==="demo"||route.kind==="tool");
  if(result!=="current"){
    const root=document.getElementById("root");
    if(root&&result!=="reloading")showWebBuildUnavailable(root,result);
    return;
  }
  await (window.location.pathname==="/site-builder"&&!Capacitor.isNativePlatform()?import("./LektrusSiteBuilderEntry"):
    isPublicSite?import("./LektrusSiteEntry"):import("./appEntry"));
  // BFCache can restore the old document without requesting HTML. Check on
  // such an explicit return to the site, but never refresh a running lesson.
  window.addEventListener("pageshow",event=>{
    if(!event.persisted||parseRoute(window.location.pathname).kind==="board")return;
    // A real navigation repeats the startup gate (including blocking UI).
    // Do not manipulate a mounted React root or destroy its local state.
    if(import.meta.env.PROD&&!Capacitor.isNativePlatform()&&navigator.onLine!==false)
      window.location.reload();
  });
}
void start().then(()=>{
  // Successful startup releases the fallback document's persistent loop guard.
  try{sessionStorage.removeItem("lektrus.document-recovery.v1")}catch{/* Storage may be unavailable. */}
}).catch(async error=>{
  if (await recoverOutdatedChunk(error, !Capacitor.isNativePlatform())) return;
  const root=document.getElementById("root");
  if (!root) return;
  mountStartupUnavailable(root);
  console.error("Lektrus startup failed",error);
});
