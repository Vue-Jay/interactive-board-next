/** Drawing tool is a PER-VIEWER/PER-TAB control, never shared board data.
 * Persisting it in sessionStorage makes it survive a React workspace remount
 * (such as reloading board metadata during a second participant's session).
 * Two peers must be able to draw with the pen at the same time.
 */
export const BOARD_SESSION_TOOLS=[
 "select","hand","lasso","sticky","text","shape","pen","marker","eraser",
 "connector","frame","comment","table","formula","graph","checklist",
 "quiz","flashcard","cover","media","linkmedia"
] as const;
export type BoardSessionTool=typeof BOARD_SESSION_TOOLS[number];
const AUTHORITY_BASE_TOOLS=new Set<string>(["select","hand","lasso","pen","marker","eraser"]);
const AUTHORITY_NATIVE_TOOLS=new Set<string>(["text","shape","formula","sticky","media","table","frame","connector","cover","checklist","quiz","flashcard","graph","linkmedia"]);
/** The imported writer supports geometry and ink only. Native creation has
 * a separately validated object schema; do not arm an unsupported tool
 * through a shortcut, saved preference or toolbar. */
export function canUseAuthoritySessionTool(tool:string,nativeObjects:boolean,isStudent:boolean):boolean{
 return AUTHORITY_BASE_TOOLS.has(tool)||(nativeObjects&&AUTHORITY_NATIVE_TOOLS.has(tool)&&(!isStudent||!["formula","table","frame","cover","checklist","quiz","flashcard","graph","linkmedia"].includes(tool)));
}
export function boardSessionToolKey(boardId:string,userId:string,epoch?:number):string{
 const key="lektrus.viewer-tool.v1."+encodeURIComponent(userId)+"."+encodeURIComponent(boardId);
 return epoch===undefined?key:key+".vnext."+epoch;
}
export function normalizeBoardSessionTool(raw:unknown):BoardSessionTool{
 return typeof raw==="string"&&(BOARD_SESSION_TOOLS as readonly string[]).includes(raw)
  ?raw as BoardSessionTool:"select";
}
export function readBoardSessionTool(boardId:string,userId:string,epoch?:number):BoardSessionTool{
 try{return normalizeBoardSessionTool(sessionStorage.getItem(boardSessionToolKey(boardId,userId,epoch)));}
 catch{return "select";}
}
export function writeBoardSessionTool(boardId:string,userId:string,tool:BoardSessionTool,epoch?:number):void{
 try{sessionStorage.setItem(boardSessionToolKey(boardId,userId,epoch),
  normalizeBoardSessionTool(tool));}catch{/* private mode: keep in React */ }
}
