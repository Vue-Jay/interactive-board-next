/** A document is keyed by board UUID, not its title, view or pilot epoch. */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function checkedInkBoard(value:unknown):string|undefined{
  if(value===undefined)return undefined;
  if(typeof value!=="string"||!UUID.test(value))throw Error("invalid_ink_board_scope");
  return value;
}
export function matchesInkBoard(expected:string|undefined,actual:unknown){
  return expected===undefined||actual===expected;
}
export function inkPilotMountKey(scope:{board:string;author:string;writer:string;pilotEpoch:number;legacyVersion:number;url:string;objectMotion?:boolean}){
  return JSON.stringify([scope.board,scope.author,scope.writer,scope.pilotEpoch,scope.legacyVersion,scope.url,...(scope.objectMotion===true?["object_motion"]:[])]);
}
