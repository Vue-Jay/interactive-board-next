import { isRemoteBackendEnabled,remoteRequest } from "./backend";
import { isSelfhostBackendEnabled,selfhostRequest,getCachedSelfhostSession } from "./selfhostApi";
export type ProfileSettings={displayName:string;theme:"system"|"light"|"dark";compactUi:boolean;defaultBoardZoom:number};
const KEY="onlinerepetitor.profile-settings.v51";
type StoredProfileSettings={
  display_name:string;theme:ProfileSettings["theme"];compact_ui:boolean;default_board_zoom:number;
};
export async function getProfileSettings(user:{id:string;name:string}):Promise<ProfileSettings>{
  const selfhost=isSelfhostBackendEnabled();
  const defaults:ProfileSettings={displayName:user.name,theme:"system",compactUi:false,defaultBoardZoom:100};
  if(!selfhost&&!isRemoteBackendEnabled()){
    try{return {...defaults,...JSON.parse(localStorage.getItem(KEY)||"{}")}}
    catch{return defaults}
  }
  const row=selfhost
    ? await selfhostRequest<StoredProfileSettings>("/api/v1/account/profile")
    : (await remoteRequest<StoredProfileSettings[]>("/rest/v1/rpc/get_my_profile_settings",{method:"POST",body:"{}"}))[0];
  return {displayName:row?.display_name||user.name,theme:row?.theme||"system",
    compactUi:!!row?.compact_ui,defaultBoardZoom:Number(row?.default_board_zoom||100)};
}
export async function saveProfileSettings(s:ProfileSettings){
  if(isSelfhostBackendEnabled()){
    await selfhostRequest("/api/v1/account/profile/settings",{
      method:"PUT",body:JSON.stringify({display_name:s.displayName,theme:s.theme,
        compact_ui:s.compactUi,default_board_zoom:s.defaultBoardZoom}),
    });
    localStorage.setItem(KEY,JSON.stringify(s));
    return;
  }
  localStorage.setItem(KEY,JSON.stringify(s));
  if(!isRemoteBackendEnabled())return;
  await remoteRequest("/rest/v1/rpc/save_my_profile_settings",{method:"POST",body:JSON.stringify({
    p_display_name:s.displayName,p_theme:s.theme,p_compact_ui:s.compactUi,p_default_board_zoom:s.defaultBoardZoom,
  })});
}
function paintProfileAppearance(_preference:ProfileSettings["theme"]){
  document.documentElement.dataset.theme="light";
  document.documentElement.dataset.themePreference="light";
  // Older clients may still send compact_ui; current layouts are responsive.
  document.documentElement.classList.remove("compact-ui");
}
export function initProfileAppearance(){
  let preference:ProfileSettings["theme"]="system";
  try{
    const saved=JSON.parse(localStorage.getItem(KEY)||"{}") as Partial<ProfileSettings>;
    if(saved.theme==="dark"||saved.theme==="light"||saved.theme==="system")preference=saved.theme;
  }catch{/* Private mode, blocked storage or invalid older settings. */}
  paintProfileAppearance(preference);

}
export function applyProfileAppearance(s:ProfileSettings){
  paintProfileAppearance(s.theme);
  try{localStorage.setItem(KEY,JSON.stringify(s))}catch{/* Visual choice still applies without storage. */}
}


const AVATAR_PREFIX="data:image/jpeg;base64,";
const MAX_AVATAR_CHARS=AVATAR_PREFIX.length+Math.ceil(65536/3)*4;
const avatarKey=(userId:string)=>"lektrus.profile-avatar.v1."+userId;
export function safeProfileAvatar(value:unknown):string|null{
  if(typeof value!=="string"||value.length>MAX_AVATAR_CHARS||
    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return null;
  const length=value.length-AVATAR_PREFIX.length;
  const padding=value.endsWith("==")?2:value.endsWith("=")?1:0;
  return length%4===0&&length/4*3-padding<=65536?value:null;
}
export async function getProfileAvatar(userId:string,signal?:AbortSignal):Promise<string|null>{
  if(isSelfhostBackendEnabled()){
    if(getCachedSelfhostSession()?.user.id!==userId)throw new Error("Сессия изменилась.");
    const row=await selfhostRequest<{account_id:string;avatar:string|null}>("/api/v1/account/profile/avatar",{signal});
    if(row.account_id!==userId||getCachedSelfhostSession()?.user.id!==userId)throw new Error("Сессия изменилась.");
    return safeProfileAvatar(row.avatar);
  }
  try{return safeProfileAvatar(localStorage.getItem(avatarKey(userId)))}catch{return null;}
}
export async function saveProfileAvatar(userId:string,avatar:string|null):Promise<void>{
  if(avatar!==null&&safeProfileAvatar(avatar)!==avatar)throw new Error("Некорректный аватар.");
  if(isSelfhostBackendEnabled()){
    if(getCachedSelfhostSession()?.user.id!==userId)throw new Error("Сессия изменилась.");
    await selfhostRequest("/api/v1/account/profile/avatar",{method:"PUT",body:JSON.stringify({account_id:userId,avatar})});
    if(getCachedSelfhostSession()?.user.id!==userId)throw new Error("Сессия изменилась.");
    return;
  }
  if(avatar===null)localStorage.removeItem(avatarKey(userId));
  else localStorage.setItem(avatarKey(userId),avatar);
}
/** Decode a local photo and store only a small centered square JPEG.
 * Re-encoding removes EXIF metadata and original file contents. */
export async function prepareProfileAvatar(file:File):Promise<string>{
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size<=0||file.size>10*1024*1024)
    throw new Error("Выберите JPG, PNG или WebP размером до 10 МБ.");
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();
    image.src=url;
    await image.decode();
    if(!image.naturalWidth||!image.naturalHeight)throw new Error("Не удалось открыть изображение.");
    if(image.naturalWidth*image.naturalHeight>40_000_000)throw new Error("Слишком большое разрешение фотографии. Выберите изображение до 40 Мп.");
    const size=Math.min(image.naturalWidth,image.naturalHeight),canvas=document.createElement("canvas");
    canvas.width=canvas.height=256;
    const context=canvas.getContext("2d");
    if(!context)throw new Error("Не удалось обработать изображение.");
    context.fillStyle="#fff";context.fillRect(0,0,256,256);
    context.drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,256,256);
    for(const quality of [.86,.72,.55,.4,.25]){
      const avatar=canvas.toDataURL("image/jpeg",quality);
      if(safeProfileAvatar(avatar))return avatar;
    }
    throw new Error("Не удалось уменьшить изображение.");
  }finally{URL.revokeObjectURL(url);}
}
