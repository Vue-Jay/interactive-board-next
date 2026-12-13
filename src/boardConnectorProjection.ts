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

const bindingPoint = (binding: ConnectorBinding | undefined, byId: ReadonlyMap<string,Item>): Point | null => {
  if (!binding) return null;
  const target = byId.get(binding.itemId);
  if (!target) return null;
  return {
    x: target.x + target.width * binding.nx,
    y: target.y + target.height * binding.ny,
  };
};

export const syncBoundConnectors = (source: Item[]): Item[] => {
  // Neither connector-free boards nor standalone arrows need any anchor
  // rebuild. Preserve object identities so heavy subject widgets don't
  // rerender just because somebody rotates or resizes an unrelated item.
  if(!source.some(item=>item.kind==="connector"&&
    (item.connectorStartBinding||item.connectorEndBinding)))return source;
  // Anchors share one lookup index. Rebuild ONLY when the resolved geometry
  // actually changes, not every connector on every pointermove.
  const byId=new Map(source.map(item=>[item.id,item] as const));
  let changed=false;
  const next=source.map((item) => {
    if(item.kind!=="connector"||
      (!item.connectorStartBinding&&!item.connectorEndBinding))return item;
    const startFallback = { x: item.x + (item.connectorStart?.x ?? 0), y: item.y + (item.connectorStart?.y ?? item.height / 2) };
    const endFallback = { x: item.x + (item.connectorEnd?.x ?? item.width), y: item.y + (item.connectorEnd?.y ?? item.height / 2) };
    const boundStart = bindingPoint(item.connectorStartBinding, byId);
    const boundEnd = bindingPoint(item.connectorEndBinding, byId);
    const start = boundStart ?? startFallback;
    const end = boundEnd ?? endFallback;
    const startBinding = boundStart ? item.connectorStartBinding : undefined;
    const endBinding = boundEnd ? item.connectorEndBinding : undefined;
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
