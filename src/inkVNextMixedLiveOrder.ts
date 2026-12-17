/** Experimental order fence. Call only with authenticated, committed inventories.
 * No network protocol, permission grant, or production writer is introduced.
 */
export type MixedOwner="ink"|"legacy";
export type OrderedIdentity=Readonly<{id:string;layer:MixedOwner}>;
export type MixedOrderFrame=Readonly<{revision:number;inkSequence:number;legacyVersion:number;entries:readonly OrderedIdentity[]}>;
export type MixedInventory=Readonly<{inkSequence:number;legacyVersion:number;inkIds:readonly string[];legacyIds:readonly string[]}>;
const MAX=10000,IDENT=/^[A-Za-z0-9_-]{1,128}$/;
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
function version(value:number,min:number){return Number.isSafeInteger(value)&&value>=min}
function sameEntries(a:readonly OrderedIdentity[],b:readonly OrderedIdentity[]){
  return a.length===b.length&&a.every((e,i)=>e.id===b[i].id&&e.layer===b[i].layer);
}
function sameSet(a:ReadonlySet<string>,b:ReadonlySet<string>){return a.size===b.size&&[...a].every(id=>b.has(id))}
/** Full ordered membership at a committed fence; never infer stacking from arrival order.
 * Reconcile on membership/order changes, not on every point or transform.
 */
export function createMixedLiveOrder(nativeObjects=false){
  let current:MixedOrderFrame|null=null;
  let owners=new Map<string,MixedOwner>();
  let ink=new Set<string>(),legacy=new Set<string>();
  let preparing=false;
  function install(frame:MixedOrderFrame,inventory:MixedInventory,beforePublish?:(next:MixedOrderFrame)=>void):MixedOrderFrame{
    check(!preparing,"mixed_order_reentrant");
    check(version(frame.revision,1)&&version(frame.inkSequence,0)&&version(frame.legacyVersion,1),"mixed_invalid_fence");
    check(frame.inkSequence===inventory.inkSequence&&frame.legacyVersion===inventory.legacyVersion,"mixed_inventory_fence");
    check(Array.isArray(frame.entries)&&Array.isArray(inventory.inkIds)&&Array.isArray(inventory.legacyIds)&&
      frame.entries.length<=MAX&&inventory.inkIds.length+inventory.legacyIds.length===frame.entries.length,"mixed_inventory_size");
    if(current)check(frame.revision>=current.revision&&frame.inkSequence>=current.inkSequence&&frame.legacyVersion>=current.legacyVersion,"mixed_fence_regressed");
    const nextOwners=new Map<string,MixedOwner>();
    const nextInk=new Set<string>(),nextLegacy=new Set<string>();
    for(const [layer,ids,set] of [["ink",inventory.inkIds,nextInk],["legacy",inventory.legacyIds,nextLegacy]] as const){
      for(const id of ids){
        check(typeof id==="string"&&IDENT.test(id)&&!nextOwners.has(id),"mixed_inventory_identity");
        check(!owners.has(id)||owners.get(id)===layer,"mixed_owner_transfer");
        nextOwners.set(id,layer);set.add(id);
      }
    }
    const seen=new Set<string>();
    const entries:OrderedIdentity[]=[];
    for(const entry of frame.entries){
      check(entry&&typeof entry.id==="string"&&!seen.has(entry.id)&&nextOwners.has(entry.id)&&nextOwners.get(entry.id)===entry.layer,"mixed_order_identity");
      seen.add(entry.id);
      // Reuse only identities previously validated and frozen here.
      const prior:OrderedIdentity|undefined=current?.entries[entries.length];
      entries.push(prior&&prior.id===entry.id&&prior.layer===entry.layer?
        prior:Object.freeze({id:entry.id,layer:entry.layer}));
    }
    if(current){
      if(frame.inkSequence===current.inkSequence)check(sameSet(ink,nextInk),"mixed_ink_membership_conflict");
      if(frame.legacyVersion===current.legacyVersion)check(nativeObjects&&frame.inkSequence>current.inkSequence?[...legacy].every(id=>nextLegacy.has(id)):sameSet(legacy,nextLegacy),"mixed_legacy_membership_conflict");
      if(frame.revision===current.revision)check(sameEntries(current.entries,entries),"mixed_order_revision_conflict");
      if(frame.revision===current.revision&&frame.inkSequence===current.inkSequence&&frame.legacyVersion===current.legacyVersion)return current;
    }
    const next=Object.freeze({revision:frame.revision,inkSequence:frame.inkSequence,legacyVersion:frame.legacyVersion,
      entries:current&&sameEntries(current.entries,entries)?current.entries:Object.freeze(entries)});
    // Publish only after validating the entire candidate; a rejected page changes nothing.
    preparing=true;
    try{beforePublish?.(next)}finally{preparing=false}
    current=next;owners=nextOwners;ink=nextInk;legacy=nextLegacy;return next;
  }
  return {install,get:()=>current};
}
