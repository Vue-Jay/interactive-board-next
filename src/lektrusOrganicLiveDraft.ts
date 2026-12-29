import type {Item} from "./boardModel";
import {mergeEditedValue} from "./lektrusLiveEditorMerge";

export type OrganicDraftEdit={before:Item;next:Item};
export type OrganicLiveDraft={value:Item;remote:Item;pending:readonly OrganicDraftEdit[]};

export function createOrganicDraftState(value:Item,remote:Item):OrganicLiveDraft{
  return {value,remote,pending:[]};
}

// Receiving a peer edit changes the displayed draft and its remote base,
// never the queue of local intent. React may evaluate a state updater before
// other effects from the older render have completed; inferring local edits
// by comparing that render with a ref updated inside the updater can send
// the inverse of the just-received change.
export function receiveOrganicDraft(state:OrganicLiveDraft,remote:Item):OrganicLiveDraft{
  if(remote===state.remote)return state;
  return {value:mergeEditedValue(state.remote,state.value,remote),remote,pending:state.pending};
}

/** Only an explicit user action can enqueue a publication. Coalesce successive
 * local actions before the next render, without mixing a remote merge into
 * their outgoing diff. New unsaved molecules remain local until Save. */
export function editOrganicDraft(state:OrganicLiveDraft,update:(value:Item)=>Item,shared:boolean):OrganicLiveDraft{
  const next=update(state.value);
  if(next===state.value)return state;
  if(!shared)return {...state,value:next};
  const last=state.pending.at(-1);
  const pending=last?.next===state.value?
    [...state.pending.slice(0,-1),{before:last.before,next}]:
    [...state.pending,{before:state.value,next}];
  return {...state,value:next,pending};
}

export function drainOrganicDraft(state:OrganicLiveDraft):{state:OrganicLiveDraft;edits:readonly OrganicDraftEdit[]}{
  if(!state.pending.length)return {state,edits:[]};
  return {state:{...state,pending:[]},edits:state.pending};
}

const organicBoardKeys=["graphPoints","graphSegments","scienceOrganicAnnotations","scienceOrganicShowSystematic","scienceOrganicShowTrivial","text"] as const;
type OrganicBoardKey=typeof organicBoardKeys[number];
function organicBoardFields(item:Item):Partial<Pick<Item,OrganicBoardKey>>{
  const fields:Record<string,unknown>={};
  for(const key of organicBoardKeys)if(item[key]!==undefined)fields[key]=item[key];
  return fields as Partial<Pick<Item,OrganicBoardKey>>;
}

/** A normal pupil atom move must not manufacture teacher-only annotations or
 * naming flags on an older molecule. Project only fields actually present,
 * merge the explicit edit against the latest item, and preserve untouched
 * field presence. The existing permission gate still decides whether any
 * actual field change is allowed. */
export function mergeOrganicBoardEdit(before:Item,next:Item,latest:Item):Item{
  const merged=mergeEditedValue(organicBoardFields(before),organicBoardFields(next),organicBoardFields(latest));
  const updated={...latest},target=updated as unknown as Record<string,unknown>;
  for(const key of organicBoardKeys){
    if(Object.hasOwn(merged,key))target[key]=merged[key];
    else delete target[key];
  }
  return JSON.stringify(updated)===JSON.stringify(latest)?latest:updated;
}

export type OrganicHistorySnapshot={
  points:NonNullable<Item["graphPoints"]>;segments:NonNullable<Item["graphSegments"]>;
  notes?:NonNullable<Item["scienceOrganicAnnotations"]>;
};
export function captureOrganicHistory(item:Item):OrganicHistorySnapshot{
  return {points:structuredClone(item.graphPoints??[]),segments:structuredClone(item.graphSegments??[]),
    ...(item.scienceOrganicAnnotations===undefined?{}:{notes:structuredClone(item.scienceOrganicAnnotations)})};
}
export function restoreOrganicHistory(item:Item,history:OrganicHistorySnapshot):Item{
  const next={...item,graphPoints:history.points,graphSegments:history.segments};
  if(history.notes===undefined)delete next.scienceOrganicAnnotations;
  else next.scienceOrganicAnnotations=history.notes;
  return next;
}
