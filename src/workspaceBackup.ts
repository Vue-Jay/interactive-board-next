import type { AuthUser } from "./authStore";
import { importAsNewBoard } from "./dashboardImport";
import { getAsset } from "./assetStore";
import { getUserBoards, boardStorageKey, type BoardSummary } from "./boardStore";
import { getRemoteBoardDocument, isRemoteBackendEnabled } from "./backend";
import { parseDocument, type DocumentData } from "./boardModel";
import {accountBoardStorageKey} from "./boardDraftStorage";
import {isSelfhostBackendEnabled,selfhostReadDocument,selfhostDownloadAsset} from "./selfhostApi";
import { validatePortableBundle, type PortableAsset, portableContents } from "./backupStore";

export type WorkspaceBoard={title:string;document:DocumentData;assets:PortableAsset[]};
export type WorkspaceBackup={format:"onlinerepetitor-workspace";version:1;app:"OnlineRepetitor";exportedAt:string;boards:WorkspaceBoard[]};
async function loadDocument(board:BoardSummary,actorId:string):Promise<DocumentData>{
 if(isSelfhostBackendEnabled()){
  const row=await selfhostReadDocument(board.id);
  if(row.document)return parseDocument(JSON.stringify(row.document));
 }
 if(isRemoteBackendEnabled()){
  const row=await getRemoteBoardDocument(board.id);
  if(row?.document)return parseDocument(JSON.stringify(row.document));
 }
 const key=boardStorageKey(board.id);
 const raw=localStorage.getItem(isSelfhostBackendEnabled()?accountBoardStorageKey(key,actorId):key);
 if(raw)return parseDocument(raw);
 return {version:1,title:board.title,view:{x:0,y:0,zoom:1},items:[]};
}
export async function exportWorkspace(user:AuthUser,onProgress?:(s:string)=>void):Promise<WorkspaceBackup>{
 const owned=(await getUserBoards(user)).filter(b=>b.role==="owner");
 const result:WorkspaceBoard[]=[];
 for(let bi=0;bi<owned.length;bi++){
  const board=owned[bi];onProgress?.(`Доска ${bi+1}/${owned.length}: ${board.title}`);
  const source=await loadDocument(board,user.id);
  const {document,assets}=await portableContents(source,id=>isSelfhostBackendEnabled()?selfhostDownloadAsset(board.id,id):getAsset(id,board.id));
  result.push({title:document.title||board.title,document,assets});
 }
 return{format:"onlinerepetitor-workspace",version:1,app:"OnlineRepetitor",exportedAt:new Date().toISOString(),boards:result};
}
export function validateWorkspaceBackup(value:unknown):WorkspaceBackup{
 if(!value||typeof value!=="object")throw new Error("Некорректная копия пространства");
 const w=value as Partial<WorkspaceBackup>;
 if(w.format!=="onlinerepetitor-workspace"||w.version!==1||!Array.isArray(w.boards)||w.boards.length>200)throw new Error("Неподдерживаемая копия пространства");
 for(const b of w.boards){
  if(!b||typeof b.title!=="string"||!b.document||!Array.isArray(b.assets))throw new Error("Повреждена одна из досок");
  validatePortableBundle({format:"onlinerepetitor-board",version:2,app:"OnlineRepetitor",exportedAt:w.exportedAt??new Date().toISOString(),document:b.document,assets:b.assets});
 }
 return w as WorkspaceBackup;
}
export async function importWorkspace(user:AuthUser,workspace:WorkspaceBackup,onProgress?:(s:string)=>void):Promise<{created:BoardSummary[];failed:string[]}>{
 const created:BoardSummary[]=[],failed:string[]=[];
 for(let bi=0;bi<workspace.boards.length;bi++){
  const source=workspace.boards[bi];onProgress?.(`Восстановление ${bi+1}/${workspace.boards.length}: ${source.title}`);
  try{
   const data=parseDocument(JSON.stringify(source.document));
   created.push(await importAsNewBoard(user,{
    title:source.title,data,format:"orboard",objects:data.items.length,
    assets:source.assets.length,bundledAssets:source.assets,
   }));
  }catch(e){failed.push(`${source.title}: ${e instanceof Error?e.message:"ошибка"}`)}
 }
 return{created,failed};
}
export const workspaceFileName=()=>`OnlineRepetitor_backup_${new Date().toISOString().slice(0,10)}.orworkspace`;
