import type {Item} from "../../../src/boardModel";

export type LayerData=Readonly<{
  order:readonly string[];
  groups:readonly (readonly [string,string])[];
  hidden:readonly string[];
}>;
export type BoardLayout=Readonly<{revision:number;data:LayerData}>;

function identifiers(raw:unknown){
  if(!Array.isArray(raw)||raw.length>10000||new Set(raw).size!==raw.length||
    raw.some(key=>typeof key!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(key)))throw Error("invalid_layer_ids");
  return Object.freeze([...raw] as string[]);
}
export function readLayout(value:unknown,sequence:number):BoardLayout{
  const layout=value as BoardLayout;
  if(!Number.isSafeInteger(layout?.revision)||layout.revision<0||layout.revision>sequence||
    !Array.isArray(layout.data?.groups)||layout.data.groups.length>10000)throw Error("invalid_layout");
  const groups=layout.data.groups.map(pair=>{
    if(!Array.isArray(pair)||pair.length!==2)throw Error("invalid_layer_group");
    identifiers([pair[1]]);
    return Object.freeze([pair[0],pair[1]] as const);
  });
  const grouped=identifiers(groups.map(pair=>pair[0]));
  const order=identifiers(layout.data.order),hidden=identifiers(layout.data.hidden);
  const data=Object.freeze({order,hidden,groups:Object.freeze(groups)});
  if(new Set([...grouped,...order,...hidden]).size>10000||JSON.stringify(data).length>480*1024)
    throw Error("Слишком много объектов в слоях.");
  return Object.freeze({revision:layout.revision,data});
}
export const emptyLayout=readLayout({revision:0,data:{order:[],hidden:[],groups:[]}},0);

export function layoutFor(items:readonly Item[]):LayerData{
  return {order:items.map(item=>item.id),hidden:items.filter(i=>i.hidden).map(i=>i.id),
    groups:items.flatMap(item=>item.groupId?[[item.id,item.groupId] as const]:[])};
}

// The original slots still own membership. Reorder only the surviving
// named slots. A later addition stays at its new slot, a deletion stays gone.
export function createLayerProjection(){
  let current:BoardLayout|undefined;
  type Slot={id:string;destination:number;groupId?:string;hidden:boolean};
  let slots:Slot[]=[],identity=false;
  let decorated=new WeakMap<Item,Item>();
  return (items:Item[],layout:BoardLayout)=>{
    const {order,groups,hidden}=layout.data;
    if(!layout.revision||(!order.length&&!groups.length&&!hidden.length))return items;
    // Moving, typing or appending samples keeps the same permutation.
    // Rebuild only on layer changes or when the input membership/order changes.
    if(current!==layout||items.length!==slots.length||items.some((item,i)=>item.id!==slots[i].id)){
      if(current!==layout)decorated=new WeakMap();
      current=layout;
      const groupById=new Map(groups),concealed=new Set(hidden),ordered=new Set(order);
      const positions:number[]=[],byId=new Map<string,Slot>();
      slots=items.map(({id},destination)=>{
        const slot={id,destination,groupId:groupById.get(id),hidden:concealed.has(id)};
        if(ordered.has(id)){positions.push(destination);byId.set(id,slot)}
        return slot;
      });
      let cursor=0;
      for(const key of order){
        const slot=byId.get(key);
        if(slot)slot.destination=positions[cursor++];
      }
      identity=slots.every((slot,i)=>slot.destination===i&&!slot.groupId&&!slot.hidden);
    }
    // Preserve the authority frame when no visible item changes. Its
    // identity is also used to avoid rebuilding the live ink overlay.
    if(identity)return items;
    const result=new Array<Item>(items.length);
    for(let i=0;i<items.length;i++){
      const {destination,groupId,hidden}=slots[i],source=items[i];
      if(!groupId&&!hidden){result[destination]=source;continue}
      let item=decorated.get(source);
      if(!item){
        item={...source,...(groupId?{groupId}:{}),...(hidden?{hidden:true}:{})};
        decorated.set(source,item);
      }
      result[destination]=item;
    }
    return result;
  };
}
