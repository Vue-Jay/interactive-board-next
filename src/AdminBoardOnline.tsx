import type {SelfhostPresenceUser} from "./selfhostApi";
const roles:Record<string,string>={owner:"владелец",co_teacher:"сопреподаватель",student:"ученик",observer:"наблюдатель"};
export function AdminBoardOnline({users}:{users:SelfhostPresenceUser[]|undefined}){
 if(!users)return <small className="admin-board-online" data-state="unknown">Онлайн: нет данных</small>;
 return <div className="admin-board-online" data-state={users.length?"online":"offline"}>
  <small><i aria-hidden="true"/>{users.length?`Онлайн: ${users.length}`:"Никого онлайн"}</small>
  {users.length>0&&<small className="admin-board-online-names">{users.map(user=><span key={user.user_id}>{user.name} · {roles[user.participant_role??""]??(user.role==="owner"?"владелец":user.role==="viewer"?"наблюдатель":"участник")}</span>)}</small>}
 </div>;
}
