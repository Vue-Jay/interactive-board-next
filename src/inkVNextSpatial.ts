/**
 * Incremental conservative broad phase for the ink-only projection.
 * A stroke occupies at most four cells of one scale. Very long strokes
 * use larger cells instead of populating a huge fine-grained grid.
 * Queries never truncate results; exact clipping remains the narrow phase.
 */
import {worldInkPoint} from "./inkVNextStore";
import type {ConfirmedInkStore,ConfirmedStroke,InkChunk,InkPoint} from "./inkVNextStore";
export type InkBounds=readonly [number,number,number,number];
type View=Pick<ConfirmedInkStore,"get"|"getIds"|"subscribeChanges">;
type Sweep=Readonly<{start:InkPoint;end:InkPoint;radius:number}>;
type Cell={x:number;y:number;ids:Set<string>};
type Entry={stroke:ConfirmedStroke;bounds:InkBounds;level:number;cells:string[]};
const BASE=128, LEVELS=21, MAX_QUERY_CELLS=4096;
function sizeAt(level:number){return BASE*2**level}
function cellKey(x:number,y:number){return x+":"+y}
function intersects(a:InkBounds,b:InkBounds){
  return a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
}
function range(b:InkBounds,size:number):InkBounds{
  return [Math.floor(b[0]/size),Math.floor(b[1]/size),Math.floor(b[2]/size),Math.floor(b[3]/size)];
}
export function createInkSpatialIndex(store:View){
  const entries=new Map<string,Entry>();
  const levels=Array.from({length:LEVELS},()=>new Map<string,Cell>());
  let rawCache=new WeakMap<InkChunk,InkBounds>();
  let disposed=false,geometryPoints=0,updates=0,lastCandidates=0,lastCells=0;
  function rawBounds(tail:InkChunk):InkBounds{
    const pending:InkChunk[]=[];
    let cursor:InkChunk|null=tail;
    let known:InkBounds|undefined;
    while(cursor){
      known=rawCache.get(cursor);
      if(known)break;
      pending.push(cursor);cursor=cursor.previous;
    }
    let left=known?.[0]??Infinity,top=known?.[1]??Infinity;
    let right=known?.[2]??-Infinity,bottom=known?.[3]??-Infinity;
    for(let i=pending.length-1;i>=0;i--){
      for(const p of pending[i].points){
        left=Math.min(left,p[0]);top=Math.min(top,p[1]);
        right=Math.max(right,p[0]);bottom=Math.max(bottom,p[1]);geometryPoints++;
      }
      rawCache.set(pending[i],[left,top,right,bottom]);
    }
    return rawCache.get(tail)!;
  }
  function worldBounds(s:ConfirmedStroke):InkBounds{
    const [l,t,r,b]=rawBounds(s.tail);
    const corners=([[l,t],[l,b],[r,t],[r,b]] as InkPoint[]).map(p=>worldInkPoint(s,p));
    // Include round caps and floating-point rounding near cell boundaries.
    const pad=s.weight/2+1e-7;
    return [Math.min(...corners.map(p=>p[0]))-pad,Math.min(...corners.map(p=>p[1]))-pad,
            Math.max(...corners.map(p=>p[0]))+pad,Math.max(...corners.map(p=>p[1]))+pad];
  }
  function remove(id:string,entry:Entry){
    const map=levels[entry.level];
    for(const key of entry.cells){
      const cell=map.get(key);
      if(cell){cell.ids.delete(id);if(!cell.ids.size)map.delete(key)}
    }
    entries.delete(id);
  }
  function update(id:string){
    const old=entries.get(id),stroke=store.get(id);
    if(old?.stroke===stroke)return;
    if(old)remove(id,old);
    updates++;
    if(!stroke)return;
    const bounds=worldBounds(stroke);
    let level=0,span=range(bounds,sizeAt(level));
    while(level<LEVELS-1&&(span[2]-span[0]>1||span[3]-span[1]>1)){
      level++;span=range(bounds,sizeAt(level));
    }
    // Validated world coordinates fit the largest level. Fail closed if
    // an invalid external projection would violate this resource bound.
    if(!span.every(Number.isFinite)||span[2]-span[0]>1||span[3]-span[1]>1)
      throw new Error("ink_spatial_bounds");
    const cells:string[]=[],map=levels[level];
    for(let x=span[0];x<=span[2];x++)for(let y=span[1];y<=span[3];y++){
      const key=cellKey(x,y);
      let cell=map.get(key);
      if(!cell){cell={x,y,ids:new Set()};map.set(key,cell)}
      cell.ids.add(id);cells.push(key);
    }
    entries.set(id,{stroke,bounds,level,cells});
  }
  for(const id of store.getIds())update(id);
  const unsubscribe=store.subscribeChanges((keys,snapshot)=>{
    if(disposed)return;
    if(snapshot){
      // A replacement may omit old IDs; rebuild once, not on normal pages.
      entries.clear();for(const level of levels)level.clear();
      for(const id of store.getIds())update(id);
    }else for(const id of keys)update(id);
  });
  function query(bounds:InkBounds):string[]{
    if(disposed)throw new Error("ink_spatial_disposed");
    if(!bounds.every(Number.isFinite)||bounds[0]>bounds[2]||bounds[1]>bounds[3]||
      bounds.some(v=>Math.abs(v)>100_000_000))throw new Error("ink_spatial_query");
    const seen=new Set<string>(),result:string[]=[];
    lastCandidates=0;lastCells=0;
    function inspect(cell:Cell){
      for(const id of cell.ids){
        if(seen.has(id))continue;
        seen.add(id);lastCandidates++;
        if(intersects(entries.get(id)!.bounds,bounds))result.push(id);
      }
    }
    for(let level=0;level<LEVELS;level++){
      const map=levels[level];if(!map.size)continue;
      const [l,t,r,b]=range(bounds,sizeAt(level)),area=(r-l+1)*(b-t+1);
      // Large viewport/sweep: visit occupied cells, never billions of empty
      // coordinates. No false negatives and no silent candidate cap.
      if(area>MAX_QUERY_CELLS||area>map.size){
        for(const cell of map.values()){
          lastCells++;
          if(cell.x>=l&&cell.x<=r&&cell.y>=t&&cell.y<=b)inspect(cell);
        }
      }else{
        for(let x=l;x<=r;x++)for(let y=t;y<=b;y++){
          lastCells++;
          const cell=map.get(cellKey(x,y));if(cell)inspect(cell);
        }
      }
    }
    return result;
  }
  function candidates(sweep:Sweep){
    const {start,end,radius}=sweep;
    if(!Number.isFinite(radius)||radius<0||radius>10000)throw new Error("ink_spatial_radius");
    return query([Math.min(start[0],end[0])-radius,Math.min(start[1],end[1])-radius,
      Math.max(start[0],end[0])+radius,Math.max(start[1],end[1])+radius]);
  }
  return {query,candidates,bounds:(id:string)=>entries.get(id)?.bounds,
    metrics:()=>({strokes:entries.size,cells:levels.reduce((n,m)=>n+m.size,0),
      memberships:[...entries.values()].reduce((n,e)=>n+e.cells.length,0),
      geometryPoints,updates,lastCandidates,lastCells}),
    dispose(){
      if(disposed)return;
      disposed=true;unsubscribe();entries.clear();for(const map of levels)map.clear();
      rawCache=new WeakMap();
    },
  };
}
