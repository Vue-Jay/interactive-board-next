import type {Item} from "./boardModel";
import {getCachedSelfhostAccountId,selfhostFormulaOcrRequest} from "./selfhostApi";
export const FORMULA_PHOTO_ENABLED=import.meta.env.VITE_LEKTRUS_FORMULA_OCR==="true";
export type FormulaRegion=Readonly<{x:number;y:number;width:number;height:number}>;
export type FormulaPhotoSource=Readonly<{boardId:string;actorId:string;objectId:string;assetId:string;assetSha256:string;sourceRevision:number;configuredCrop:FormulaRegion;sourceGeometry:Readonly<{x:number;y:number;width:number;height:number;rotation:number}>}>;
const PINS={S:"23dbffb631c0c2c2609b88f95a4edd1f00966e3f",U:"e8f55f72013d544cbd6c27c576946ac63da247ed"};
const HEX=/^[0-9a-f]{64}$/;const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
export function validFormulaRegion(r:FormulaRegion):boolean{return [r.x,r.y,r.width,r.height].every(finite)&&r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.x+r.width<=1.000000001&&r.y+r.height<=1.000000001;}
export function formulaRegionFromPoints(a:{x:number;y:number},b:{x:number;y:number}):FormulaRegion|null{
 if(![a.x,a.y,b.x,b.y].every(v=>finite(v)&&v>=0&&v<=1))return null;
 const r={x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};
 return r.width>=.01&&r.height>=.01&&validFormulaRegion(r)?Object.freeze(r):null;
}
export async function makeFormulaPhotoSource(item:Item,boardId:string,actorId:string,revision:number|null,blob:Blob):Promise<FormulaPhotoSource|null>{
 if(!FORMULA_PHOTO_ENABLED||!UUID.test(boardId)||!UUID.test(actorId)||!Number.isSafeInteger(revision)||!revision||revision<1||item.kind!=="image"||!item.assetId||item.hidden||item.locked||(item.rotation??0)!==0||!crypto.subtle||blob.size>20*1024*1024)return null;
 const configuredCrop=item.imageCrop??{x:0,y:0,width:1,height:1};if(!validFormulaRegion(configuredCrop))return null;
 const sourceGeometry={x:item.x,y:item.y,width:item.width,height:item.height,rotation:item.rotation??0};if(!Object.values(sourceGeometry).every(finite)||sourceGeometry.width<=0||sourceGeometry.height<=0)return null;
 const digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
 const assetSha256=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
 return Object.freeze({boardId,actorId,objectId:item.id,assetId:item.assetId,assetSha256,sourceRevision:revision,configuredCrop:Object.freeze({...configuredCrop}),sourceGeometry:Object.freeze(sourceGeometry)});
}
export type FormulaCandidate=Readonly<{status:"candidate"|"blocked";raw:string|null;actual:string|null;eos:boolean|null;warnings:readonly string[]}>;
export type FormulaPhotoReply=Readonly<{status:"ok"|"blocked";identity:Readonly<{requestNonce:string;boardId:string;objectId:string;assetSha256:string;sourceRevision:number;cropSha256:string;byteLength:number;width:number;height:number}>;candidates:Readonly<{S:FormulaCandidate;U:FormulaCandidate}>;agreement:"agreement"|"disagreement"|"blocked";rawDisagreement:boolean;requiresReview:true;automaticAccept:false;warnings:readonly string[]}>;
function record(v:unknown):Record<string,unknown>|null{return v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;}
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function warnings(v:unknown):readonly string[]|null{return Array.isArray(v)&&v.length<=8&&v.every(s=>typeof s==="string"&&/^[A-Za-z0-9_.:-]{1,64}$/.test(s))?Object.freeze([...v]):null;}
function requiredOperand(text:string,start:number):number|null{
 while(start<text.length&&/\s/.test(text[start]))start++;if(start>=text.length)return null;
 if(text[start]==="{"){let level=1,i=start+1;while(i<text.length&&level){if(text[i]==="{")level++;else if(text[i]==="}")level--;i++;}return level||!text.slice(start+1,i-1).replace(/[{}\s]/g,"")?null:i;}
 if(text[start]==="\\"){const m=text.slice(start).match(/^\\(?:[A-Za-z]+|[^\s\\])/);return m?start+m[0].length:null;}
 return "}=,+-*/<>_^[]".includes(text[start])?null:start+1;
}
function validFormulaOperands(text:string):boolean{
 for(const m of text.matchAll(/\\(?:frac|cfrac|dfrac|tfrac|sqrt)(?![A-Za-z])/g)){
  let i=m.index+m[0].length;while(i<text.length&&/\s/.test(text[i]))i++;const sqrt=m[0]==="\\sqrt";
  if(sqrt&&text[i]==="["){const end=text.indexOf("]",i+1);if(end<=i+1||!text.slice(i+1,end).trim())return false;i=end+1;}
  const first=requiredOperand(text,i);if(first===null||!sqrt&&requiredOperand(text,first)===null)return false;
 }
 for(let i=0;i<text.length;i++)if((text[i]==="^"||text[i]==="_")&&(i===0||text[i-1]!=="\\")&&requiredOperand(text,i+1)===null)return false;
 return true;
}
function validFormulaText(s:unknown):s is string{
 if(typeof s!=="string"||!s.trim()||new TextEncoder().encode(s).length>8192||/<[^>]*(?:unk|TRUNCATED|\|sn\|)[^>]*>|\ufffd|\uffff|<\||<\/?(?:fragments|work|s|pad)>|\[(?:START_[A-Z_]+|END_[A-Z_]+|IMAGE)\]/i.test(s)||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)||/\\(?:write|input|include|includegraphics|href|url|html\w*|def|gdef|edef|xdef|newcommand|renewcommand|catcode|csname|openout|read|special|usepackage)(?![A-Za-z])/i.test(s))return false;
 let level=0;for(const c of s){if(c==="{")level++;else if(c==="}")level--;if(level<0||level>64)return false;}if(level||/[\\_^]$/.test(s.trimEnd()))return false;
 const env=[...s.matchAll(/\\(begin|end)\{([^{}]+)\}/g)],stack:string[]=[];if(env.length!==[...s.matchAll(/\\(?:begin|end)(?![A-Za-z])/g)].length)return false;
 for(const m of env){if(m[1]==="begin")stack.push(m[2]);else if(stack.pop()!==m[2])return false;}if(stack.length)return false;
 let depth=0;for(const m of s.matchAll(/\\(left|right)(?![A-Za-z])/g)){depth+=m[1]==="left"?1:-1;if(depth<0)return false;}return depth===0&&validFormulaOperands(s);
}
function structuralAgreementKey(value:string):string{
 let s=value.replace(/\\(?:cfrac|dfrac|tfrac)(?![A-Za-z])/g,"\\frac").replace(/\\(?:left|right)(?![A-Za-z])/g,"").replaceAll("{,}",",").replaceAll("~","").replace(/\s+/g,"");
 const pattern=/\\(?:mathrm|mathsf|mathbf|mathit|mathnormal|mathop|operatorname)\{/;
 while(true){const m=pattern.exec(s);if(!m)break;const start=m.index+m[0].length;let i=start,level=1;while(i<s.length&&level){if(s[i]==="{")level++;else if(s[i]==="}")level--;i++;}if(level)break;s=s.slice(0,m.index)+s.slice(start,i-1)+s.slice(i);}
 return s;
}
function candidate(value:unknown):FormulaCandidate|null{
 const v=record(value);if(!v||!exact(v,["status","raw","actual","eos","warnings"]))return null;const ws=warnings(v.warnings);if(!ws)return null;
 if(v.status==="candidate"&&v.eos===true&&validFormulaText(v.raw)&&validFormulaText(v.actual))return Object.freeze({status:v.status,raw:v.raw,actual:v.actual,eos:true,warnings:ws});
 if(v.status==="blocked"&&v.raw===null&&v.actual===null&&(v.eos===null||typeof v.eos==="boolean"))return Object.freeze({status:v.status,raw:null,actual:null,eos:v.eos,warnings:ws});
 return null;
}
export function validateFormulaPhotoReply(raw:unknown,source:FormulaPhotoSource,nonce:string):FormulaPhotoReply|null{
 const v=record(raw);if(!v||!exact(v,["v","status","identity","models","candidates","agreement","requiresReview","automaticAccept","warnings","rawDisagreement"])||v.v!==1||v.requiresReview!==true||v.automaticAccept!==false||(v.status!=="ok"&&v.status!=="blocked")||(v.agreement!=="agreement"&&v.agreement!=="disagreement"&&v.agreement!=="blocked")||typeof v.rawDisagreement!=="boolean")return null;
 const i=record(v.identity),models=record(v.models),cs=record(v.candidates),ws=warnings(v.warnings);if(!i||!models||!cs||!ws||!exact(i,["requestNonce","boardId","objectId","assetSha256","sourceRevision","cropSha256","byteLength","width","height"])||!exact(models,["S","U"])||models.S!==PINS.S||models.U!==PINS.U||!exact(cs,["S","U"]))return null;
 if(i.requestNonce!==nonce||i.boardId!==source.boardId||i.objectId!==source.objectId||i.assetSha256!==source.assetSha256||i.sourceRevision!==source.sourceRevision||typeof i.cropSha256!=="string"||!HEX.test(i.cropSha256)||!finite(i.byteLength)||!Number.isInteger(i.byteLength)||i.byteLength<1||i.byteLength>5*1024*1024||!finite(i.width)||!finite(i.height)||!Number.isInteger(i.width)||!Number.isInteger(i.height)||i.width<1||i.height<1||i.width>2048||i.height>2048||i.width*i.height>3_000_000)return null;
 const S=candidate(cs.S),U=candidate(cs.U);if(!S||!U||(v.status==="ok")!==(S.status==="candidate"||U.status==="candidate")||v.rawDisagreement!==(S.status==="candidate"&&U.status==="candidate"&&S.raw!==U.raw))return null;
 const expectedAgreement=S.status==="candidate"&&U.status==="candidate"?(structuralAgreementKey(S.actual!)===structuralAgreementKey(U.actual!)?"agreement":"disagreement"):"blocked";if(v.agreement!==expectedAgreement)return null;
 return Object.freeze({status:v.status,identity:Object.freeze({requestNonce:nonce,boardId:source.boardId,objectId:source.objectId,assetSha256:source.assetSha256,sourceRevision:source.sourceRevision,cropSha256:i.cropSha256,byteLength:i.byteLength,width:i.width,height:i.height}),candidates:Object.freeze({S,U}),agreement:v.agreement,rawDisagreement:v.rawDisagreement,requiresReview:true,automaticAccept:false,warnings:ws});
}
export async function requestFormulaPhoto(source:FormulaPhotoSource,region:FormulaRegion,signal:AbortSignal,isCurrent:()=>boolean):Promise<FormulaPhotoReply>{
 const current=()=>FORMULA_PHOTO_ENABLED&&!signal.aborted&&isCurrent()&&getCachedSelfhostAccountId()===source.actorId;
 if(!current()||!validFormulaRegion(region))throw Error("Источник формулы изменился.");
 const nonce=crypto.randomUUID();const body={requestNonce:nonce,objectId:source.objectId,assetId:source.assetId,assetSha256:source.assetSha256,sourceRevision:source.sourceRevision,configuredCrop:source.configuredCrop,sourceGeometry:source.sourceGeometry,region:{...region}};
 const raw=await selfhostFormulaOcrRequest(source.boardId,source.actorId,JSON.stringify(body),signal,current);
 if(!current())throw Error("Источник формулы изменился.");const result=validateFormulaPhotoReply(raw,source,nonce);if(!result)throw Error("Результат модели не подтверждён.");return result;
}
