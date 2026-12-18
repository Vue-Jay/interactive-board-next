export const NATIVE_EQUATION_IDS=["chem-formula-free","chem-formula-water","chem-formula-combustion","chem-formula-neutralization"] as const;
export const isNativeEquation=(id:unknown):boolean=>NATIVE_EQUATION_IDS.some(known=>known===id);
export function validNativeEquation(body:Record<string,unknown>):boolean{
  const text=(value:unknown,max:number):value is string=>typeof value==="string"&&value.length<=max&&!value.includes("\0");
  if(body.graphExpression!==undefined&&!text(body.graphExpression,500)||
    body.scienceReactionConditions!==undefined&&!text(body.scienceReactionConditions,180)||
    body.scienceReactionDomain!==undefined&&body.scienceReactionDomain!=="organic"&&body.scienceReactionDomain!=="inorganic")
    return false;
  const steps=body.scienceReactionSteps;
  if(steps===undefined)return typeof body.graphExpression==="string"&&Boolean(body.graphExpression.trim());
  if(!Array.isArray(steps)||!steps.length||steps.length>8||!steps.every(step=>
    step!==null&&typeof step==="object"&&!Array.isArray(step)&&
    Object.keys(step).length===2&&text(step.expression,500)&&Boolean(step.expression.trim())&&text(step.conditions,180)))return false;
  return (body.graphExpression===undefined||body.graphExpression===steps[0].expression)&&
    (body.scienceReactionConditions===undefined||body.scienceReactionConditions===steps[0].conditions);
}
