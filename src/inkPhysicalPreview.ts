import type {PhysicalTarget} from "./lektrusPhysicalBoardMove";

export type PhysicalSample={
  id:string;generation:number;kind:PhysicalTarget["kind"];part:string;position:[number,number]|null;
};
export type PhysicalPreviews={
  generation:(id:string)=>number|undefined;
  send:(sample:PhysicalSample)=>void;
  subscribe:(id:string,fn:(sample:PhysicalSample|null)=>void)=>()=>void;
};
const key=/^[A-Za-z0-9_-]{1,128}$/;
export function isPhysicalSample(sample:unknown):sample is PhysicalSample{
  if(!sample||typeof sample!=="object")return false;
  const {id,generation,kind,part,position}=sample as PhysicalSample;
  return typeof id==="string"&&key.test(id)&&typeof part==="string"&&key.test(part)&&
    Number.isSafeInteger(generation)&&generation>0&&
    ["body","support","force","optical","component","junction"].includes(kind)&&
    (position===null||Array.isArray(position)&&position.length===2&&position.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e5));
}

// Each mounted diagram listens only to its own ID. No React board state,
// document history, durable outbox or layout revision for pointer frames.
export function createPhysicalPreviews(generation:PhysicalPreviews["generation"],send:PhysicalPreviews["send"]){
  const listeners=new Map<string,Set<(sample:PhysicalSample|null)=>void>>();
  const channel:PhysicalPreviews={
    generation,
    send(sample){if(generation(sample.id)===sample.generation)send(sample)},
    subscribe(id,fn){
      const group=listeners.get(id)??new Set();
      listeners.set(id,group);group.add(fn);
      return ()=>{group.delete(fn);if(!group.size)listeners.delete(id)};
    }
  };
  return {channel,receive(sample:PhysicalSample|null){
    if(!sample){for(const group of listeners.values())for(const fn of group)fn(null);return}
    const group=listeners.get(sample.id);
    if(group&&generation(sample.id)===sample.generation)for(const fn of group)fn(sample);
  }};
}
