import type {Item} from "./boardModel";

export type OrganicAtom=NonNullable<Item["graphPoints"]>[number];
export type OrganicAtomPosition=Pick<OrganicAtom,"x"|"y">;
export type OrganicAtomAnchor={origin:readonly OrganicAtom[];index:number};

// The saved organic atom list and every bond use positional references.
// Keep anchors local to the editor; do not attach IDs to historical atoms or
// change how a stored molecule is interpreted by an older client.
export function captureOrganicAtom(points:readonly OrganicAtom[],index:number):OrganicAtomAnchor|null{
  return Number.isInteger(index)&&index>=0&&index<points.length?{origin:points,index}:null;
}
function sameAtom(a:OrganicAtom,b:OrganicAtom,ignorePosition=false):boolean{
  if(a===b)return true;
  const keys=new Set([...Object.keys(a),...Object.keys(b)]) as Set<keyof OrganicAtom>;
  return [...keys].every(key=>ignorePosition&&(key==="x"||key==="y")||a[key]===b[key]);
}
const samePosition=(a:OrganicAtomPosition,b:OrganicAtomPosition)=>a.x===b.x&&a.y===b.y;

export function resolveOrganicAtom(anchor:OrganicAtomAnchor|null,latest:readonly OrganicAtom[],issued:readonly OrganicAtomPosition[]=[]):number|null{
  if(!anchor)return null;
  const {origin,index}=anchor,atom=origin[index];if(!atom)return null;
  if(origin.length===latest.length&&origin.every((value,i)=>sameAtom(value,latest[i])))return index;
  if(atom.id){
    const matches=latest.flatMap((p,i)=>p.id===atom.id?[i]:[]);
    return origin.filter(p=>p.id===atom.id).length===1&&matches.length===1?matches[0]:null;
  }
  // Old carbon atoms often share the same label. Neither the label nor a
  // shifted index is identity. Accept only a unique exact atom, or a known
  // coordinate from this same local drag with the same remaining fields.
  if(origin.filter(p=>sameAtom(p,atom)).length!==1)return null;
  const matches=latest.flatMap((p,i)=>{
    if(p.id||!sameAtom(p,atom,true))return [];
    if(samePosition(p,atom))return [i];
    if(!issued.some(pos=>samePosition(p,pos)))return [];
    // A previous drag sample could coincide with another atom's original
    // position. Never mistake that surviving neighbour for a deleted target.
    if(origin.some((other,j)=>j!==index&&sameAtom(p,other)))return [];
    return [i];
  });
  return matches.length===1?matches[0]:null;
}

/** Resolve against the actual state passed to the React updater, not a
 * render-time index. A concurrent deletion or ambiguous identity is a no-op. */
export function moveAnchoredOrganicAtom(item:Item,anchor:OrganicAtomAnchor,issued:readonly OrganicAtomPosition[],position:OrganicAtomPosition):Item{
  const points=item.graphPoints??[],index=resolveOrganicAtom(anchor,points,issued);
  if(index===null||samePosition(points[index],position))return item;
  return {...item,graphPoints:points.map((point,i)=>i===index?{...point,...position}:point)};
}
