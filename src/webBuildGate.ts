import {Capacitor} from "@capacitor/core";

const RELOAD_PARAM="__lektrus_build";
const BUILD_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type WebBuildResult="current"|"reloading"|"blocked"|"unavailable"|"cancelled";
let reloadStarted=false;

// A web build must match the server's manifest before mounting. Native APKs
// have their own signed update mechanism; development/HMR is not a release.
export async function ensureCurrentWebBuild(
  isCurrent:()=>boolean=()=>true,
  allowOffline=false,
):Promise<WebBuildResult>{
  if(!import.meta.env.PROD||Capacitor.isNativePlatform())return "current";
  if(reloadStarted)return "reloading";
  const loaded=import.meta.env.VITE_LEKTRUS_WEB_BUILD as string;
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),5000);
  let deployed:string;
  try{
    const response=await fetch("/web-build.json",{cache:"no-store",redirect:"error",signal:controller.signal});
    if(!response.ok)throw new Error("Build manifest unavailable");
    const manifest=await response.json();
    if(typeof manifest?.build!=="string"||!BUILD_ID.test(manifest.build))throw new Error("Invalid build manifest");
    deployed=manifest.build;
  }catch{
    if(!isCurrent())return "cancelled";
    // Only the intentionally offline-capable public tools may use a cached
    // build when disconnected. Never enter a shared lesson on an unknown build.
    return allowOffline&&navigator.onLine===false?"current":"unavailable";
  }finally{clearTimeout(timeout)}
  if(!isCurrent())return "cancelled";
  if(reloadStarted)return "reloading";
  const url=new URL(window.location.href);
  if(deployed===loaded){
    if(url.searchParams.has(RELOAD_PARAM)){
      url.searchParams.delete(RELOAD_PARAM);
      window.history.replaceState(window.history.state,"",url.href);
    }
    return "current";
  }
  // One forced, cache-busting navigation. A stale proxy or mixed deployment
  // must show a blocking retry screen, never a reload loop or an old board.
  // The URL guard also works when sessionStorage is disabled or full.
  if(url.searchParams.has(RELOAD_PARAM))return "blocked";
  url.searchParams.set(RELOAD_PARAM,deployed);
  reloadStarted=true;
  window.location.replace(url.href);
  return "reloading";
}

export function retryWebBuild(){
  const url=new URL(window.location.href);
  url.searchParams.delete(RELOAD_PARAM);
  window.history.replaceState(window.history.state,"",url.href);
  window.location.reload();
}

// No React application is mounted until this check succeeds. Keep the
// existing recovery template and preserve authentication and local drafts.
export function showWebBuildUnavailable(root:HTMLElement,result:WebBuildResult){
  const template=document.getElementById("lektrus-unavailable-template") as HTMLTemplateElement|null;
  if(!template){root.textContent="Не удалось проверить актуальность Lektrus. Обновите страницу.";return;}
  root.replaceChildren(template.content.cloneNode(true));
  const set=(selector:string,value:string)=>{const el=root.querySelector(selector);if(el)el.textContent=value};
  set("[data-u-status]","Обновление Lektrus");
  set("[data-u-title]",result==="blocked"?"Требуется новая версия":"Проверка версии недоступна");
  set("[data-u-description]","Прежняя сборка не будет запущена. Проверьте подключение и повторите загрузку актуальной версии.");
  set("[data-u-button]","Обновить страницу");
  set("[data-u-note]","Ваш аккаунт и сохранённые записи не удаляются.");
  root.querySelector("[data-u-retry]")?.addEventListener("click",retryWebBuild);
}
