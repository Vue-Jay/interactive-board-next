// Only internal, explicitly enumerated administration destinations.
export const ADMIN_TABS=["users","boards","feedback","news","finance","storage","maintenance","migration"] as const;
export type AdminTab=typeof ADMIN_TABS[number];
export type AdminBoardContext={tab:AdminTab;userId:string|null;userQuery:string;boardQuery:string;migrationQuery:string;migrationFilter:string};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function adminTab(value:unknown):AdminTab{
 return typeof value==="string"&&(ADMIN_TABS as readonly string[]).includes(value)?value as AdminTab:"users";
}
export function adminBoardContext(search:string,saved?:unknown):AdminBoardContext{
 const p=new URLSearchParams(search);
 const tab=adminTab(p.get("admin-tab")??(p.get("mail")==="1"?"feedback":"users"));
 const user=p.get("admin-user");
 const userId=tab==="users"&&user&&uuid.test(user)?user:null;
 const prior=saved&&typeof saved==="object"?saved as Partial<AdminBoardContext>:null;
 const same=prior?.tab===tab&&prior.userId===userId;
 return {tab,userId,userQuery:same&&typeof prior?.userQuery==="string"?prior.userQuery.slice(0,300):"",boardQuery:same&&typeof prior?.boardQuery==="string"?prior.boardQuery.slice(0,300):"",migrationQuery:same&&typeof prior?.migrationQuery==="string"?prior.migrationQuery.slice(0,300):"",migrationFilter:same&&typeof prior?.migrationFilter==="string"&&["all","legacy","native","imported","frozen","unknown"].includes(prior.migrationFilter)?prior.migrationFilter:"all"};
}
export function adminHomePath(context:Pick<AdminBoardContext,"tab"|"userId">):string{
 const p=new URLSearchParams({section:"admin","admin-tab":adminTab(context.tab)});
 if(context.tab==="users"&&context.userId&&uuid.test(context.userId))p.set("admin-user",context.userId);
 return "/app?"+p.toString();
}
export function adminBoardPath(boardId:string,context:AdminBoardContext):string{
 if(!uuid.test(boardId))throw Error("Некорректный ID доски");
 const p=new URLSearchParams(adminHomePath(context).split("?")[1]);
 p.delete("section");p.set("admin-inspect","1");
 return "/board/"+boardId.toLowerCase()+"?"+p.toString();
}
export function adminBoardReturnPath(search:string):string|null{
 const p=new URLSearchParams(search);
 return p.get("admin-inspect")==="1"?adminHomePath(adminBoardContext(search)):null;
}
