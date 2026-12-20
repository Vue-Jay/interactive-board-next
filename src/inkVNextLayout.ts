import type {Item} from "./boardModel";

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
  let current:BoardLayout|undefined,groups=new Map<string,string>(),hidden=new Set<string>(),ordered=new Set<string>();
  let decorated=new WeakMap<Item,Item>();
  return (items:Item[],layout:BoardLayout)=>{
    if(!layout.revision)return items;
    if(current!==layout){
      current=layout;
      groups=new Map(layout.data.groups);hidden=new Set(layout.data.hidden);
      ordered=new Set(layout.data.order);decorated=new WeakMap();
    }
    const byId=new Map<string,Item>(),positions:number[]=[];
    const result=items.map((item,i)=>{
      const groupId=groups.get(item.id),concealed=hidden.has(item.id);
      if(groupId||concealed){
        const source=item;
        item=decorated.get(source)??{...source,...(groupId?{groupId}:{}),...(concealed?{hidden:true}:{})};
        decorated.set(source,item);
      }
      if(ordered.has(item.id)){positions.push(i);byId.set(item.id,item)}
      return item;
    });
    let cursor=0;
    for(const key of layout.data.order){
      const item=byId.get(key);
      if(item)result[positions[cursor++]]=item;
    }
    return result;
  };
}
