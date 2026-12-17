/** Ordinary BoardApp connector geometry, shared with authoritative projections. */
import type {Item,Point,ConnectorStyle,ConnectorRouting,ConnectorBinding,ArrowHeadStyle} from "./boardModel";

export const connectorItemFromPoints = (
  start: Point,
  end: Point,
  connectorStyle: ConnectorStyle,
  color: string,
  weight: number,
  id: string,
  connectorRouting: ConnectorRouting = "straight",
  connectorStartBinding?: ConnectorBinding,
  connectorEndBinding?: ConnectorBinding,
  text = "",
  arrowHeadStyle:ArrowHeadStyle="triangle",
  arrowHeadSize=8,
): Item => {
  const pad = Math.max(12, weight * 3);
  const x = Math.min(start.x, end.x) - pad;
  const y = Math.min(start.y, end.y) - pad;
  const width = Math.max(24, Math.abs(end.x - start.x) + pad * 2);
  const height = Math.max(24, Math.abs(end.y - start.y) + pad * 2);
  return {
    id,
    kind: "connector",
    x, y, width, height, text,
    color, weight, connectorStyle, connectorRouting,arrowHeadStyle,arrowHeadSize,
    connectorStart: { x: start.x - x, y: start.y - y },
    connectorEnd: { x: end.x - x, y: end.y - y },
    ...(connectorStartBinding ? { connectorStartBinding: { ...connectorStartBinding } } : {}),
    ...(connectorEndBinding ? { connectorEndBinding: { ...connectorEndBinding } } : {}),
  };
};

/** Map a point in the unrotated world-aligned object box to/from the
 * actual native display. Legacy bindings retain their historical semantics. */
export function nativeAnchorRotation(point:Point,item:Pick<Item,"x"|"y"|"width"|"height"|"rotation">,inverse=false):Point{
  const angle=(item.rotation??0)*(inverse?-1:1)*Math.PI/180;
  if(!angle)return point;
  const cx=item.x+item.width/2,cy=item.y+item.height/2;
  const dx=point.x-cx,dy=point.y-cy;
  return {x:cx+dx*Math.cos(angle)-dy*Math.sin(angle),y:cy+dx*Math.sin(angle)+dy*Math.cos(angle)};
}
const bindingPoint = (binding: ConnectorBinding | undefined, byId: ReadonlyMap<string,Item>,native=false): Point | null => {
  if (!binding) return null;
  const target = byId.get(binding.itemId);
  if (!target) return null;
  const point={
    x: target.x + target.width * binding.nx,
    y: target.y + target.height * binding.ny,
  };
  return native?nativeAnchorRotation(point,target):point;
};

export const syncBoundConnectors = (source: Item[],preserveNativeBindings=false): Item[] => {
  // Neither connector-free boards nor standalone arrows need any anchor
  // rebuild. Preserve object identities so heavy subject widgets don't
  // rerender just because somebody rotates or resizes an unrelated item.
  if(!source.some(item=>item.kind==="connector"&&
    (item.connectorStartBinding||item.connectorEndBinding)))return source;
  // Anchors share one lookup index. Rebuild ONLY when the resolved geometry
  // actually changes, not every connector on every pointermove.
  const byId=new Map(source.filter(item=>!preserveNativeBindings||!item.hidden&&(isNativeConnectorTarget(item)||item.kind==="pen"||item.kind==="marker")).map(item=>[item.id,item] as const));
  let changed=false;
  const next=source.map((item) => {
    if(item.kind!=="connector"||
      (!item.connectorStartBinding&&!item.connectorEndBinding))return item;
    const startFallback = { x: item.x + (item.connectorStart?.x ?? 0), y: item.y + (item.connectorStart?.y ?? item.height / 2) };
    const endFallback = { x: item.x + (item.connectorEnd?.x ?? item.width), y: item.y + (item.connectorEnd?.y ?? item.height / 2) };
    const boundStart = bindingPoint(item.connectorStartBinding, byId,preserveNativeBindings);
    const boundEnd = bindingPoint(item.connectorEndBinding, byId,preserveNativeBindings);
    const start = boundStart ?? startFallback;
    const end = boundEnd ?? endFallback;
    const startBinding = boundStart||preserveNativeBindings ? item.connectorStartBinding : undefined;
    const endBinding = boundEnd||preserveNativeBindings ? item.connectorEndBinding : undefined;
    const rebuilt = connectorItemFromPoints(
      start,
      end,
      item.connectorStyle ?? "arrow",
      item.color ?? "#5355c9",
      item.weight ?? 3,
      item.id,
      item.connectorRouting ?? "straight",
      startBinding,
      endBinding,
      item.text,
      item.arrowHeadStyle ?? "triangle",
      item.arrowHeadSize ?? 8,
    );
    const samePoint=(a:Point|undefined,b:Point|undefined)=>
      a?.x===b?.x&&a?.y===b?.y;
    if(item.x===rebuilt.x&&item.y===rebuilt.y&&
      item.width===rebuilt.width&&item.height===rebuilt.height&&
      samePoint(item.connectorStart,rebuilt.connectorStart)&&
      samePoint(item.connectorEnd,rebuilt.connectorEnd)&&
      item.connectorStartBinding===startBinding&&
      item.connectorEndBinding===endBinding)return item;
    changed=true;
    // Preserve authorship, arrow-head styling and future metadata. Only the
    // computed geometry/bindings are replaced, and a missing anchor is cleared.
    return {...item,...rebuilt,connectorStartBinding:startBinding,
      connectorEndBinding:endBinding};
  });
  return changed?next:source;
};

/** Rebuild only connector geometry and endpoint bindings. Existing style,
 * author, group, lock and other persisted metadata belong to the same item. */
export function rebuildBoardConnector(base:Item,start:Point,end:Point,startBinding?:ConnectorBinding,endBinding?:ConnectorBinding):Item{
  if(base.kind!=="connector")throw Error("board_connector_kind");
  const geometry=connectorItemFromPoints(start,end,base.connectorStyle??"arrow",base.color??"#5355c9",
    base.weight??3,base.id,base.connectorRouting??"straight",startBinding,endBinding,base.text,
    base.arrowHeadStyle??"triangle",base.arrowHeadSize??8);
  return {...base,...geometry,connectorStartBinding:startBinding,connectorEndBinding:endBinding};
}

/** Fresh magnets use ordinary objects. An imported connector can also
 * retain a historical binding to a stroke, including across cut/undo. */
export function isNativeConnectorTarget(item:Pick<Item,"kind">):boolean{
  return ["text","shape","image","pdf","formula","sticky","table"].includes(item.kind);
}
export function projectNativeConnectors(source:Item[]):Item[]{
  return syncBoundConnectors(source,true);
}
function canonicalConnectorValue(value:unknown){
  return JSON.stringify(value,(_key,v)=>v&&typeof v==="object"&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v);
}
/** Convert an explicit UI edit of a derived connector back to its durable
 * body. Moving or hiding an anchor is NOT a connector edit. Style changes
 * keep the original fallback coordinates; endpoint/detach commands replace
 * them intentionally. Deletion must hide the exact canonical body. */
export function nativeConnectorEdit(raw:Item,old:Item,next:Item|undefined,source:Item[]):Item|null{
  const projected=projectNativeConnectors(source.map(item=>item.id===raw.id?raw:item)).find(item=>item.id===raw.id);
  if(!projected||canonicalConnectorValue(projected)!==canonicalConnectorValue(old))return null;
  if(!next)return {...raw,hidden:true};
  const geometry=["x","y","width","height","connectorStart","connectorEnd","connectorStartBinding","connectorEndBinding"] as const;
  const geometryChanged=geometry.some(key=>canonicalConnectorValue(old[key])!==canonicalConnectorValue(next[key]));
  const updated={...raw};
  for(const key of new Set([...Object.keys(old),...Object.keys(next)])){
    if(key==="id"||geometry.includes(key as typeof geometry[number]))continue;
    const field=key as keyof Item;
    if(canonicalConnectorValue(old[field])!==canonicalConnectorValue(next[field]))
      Object.assign(updated,{[key]:next[field]});
  }
  if(geometryChanged)for(const key of geometry)Object.assign(updated,{[key]:next[key]});
  return updated;
}

/** Index only the confirmed connector bindings for this imported session.
 * A stroke can be shared by multiple arrows or by both ends of a line. */
export function createConnectorDependencies(){
  const byLine=new Map<string,string[]>(),references=new Map<string,number>();
  return {
    update(keys:ReadonlySet<string>,snapshot:boolean,read:(key:string)=>Readonly<Record<string,unknown>>|undefined){
      if(snapshot){byLine.clear();references.clear()}
      for(const key of keys){
        for(const target of byLine.get(key)??[]){
          const count=references.get(target)!;
          if(count===1)references.delete(target);
          else references.set(target,count-1);
        }
        byLine.delete(key);
        const body=read(key);
        if(body?.kind!=="connector"||body.hidden)continue;
        const targets:string[]=[];
        for(const field of ["connectorStartBinding","connectorEndBinding"]){
          const binding=body[field] as ConnectorBinding|undefined;
          if(binding){
            targets.push(binding.itemId);
            references.set(binding.itemId,(references.get(binding.itemId)??0)+1);
          }
        }
        if(targets.length)byLine.set(key,targets);
      }
    },
    touches(keys:ReadonlySet<string>){
      for(const id of keys)if(references.has(id))return true;
      return false;
    }
  };
}
