import type {Item} from "./boardModel";
import {editorDiff,legacyStudyFields,type LiveEditorOp} from "./lektrusLiveEditorMerge";

// Visual edits never grant durable write permission or replace object identity,
// ownership, private assets, ink, or the lab's generation-checked delta stream.
const fields=new Set<string>(["text","x","y","width","height","rotation","color","weight","fontSize","textAlign","fontWeight","fontStyle","textDecoration","textList","lineHeight","shapeType","instrumentScale","imageCrop","imageSourceAspect","pdfPage","connectorStart","connectorEnd","connectorStyle","arrowHeadStyle","arrowHeadSize","connectorRouting","connectorStartBinding","connectorEndBinding","tableRows","tableCols","tableCells","tableRowIds","tableColIds","tableHeader","tableAlign","tableStripe","tableCompact","graphPurpose","graphFigureId","chartStyle","chartEntries","scienceCircuit","scienceOptics","scienceMechanics","scienceAtomModel","sciencePeriodicHighlights","sciencePeriodicShowNames","sciencePeriodicLayout","scienceExperimentStage","scienceReactionDomain","scienceOrganicAnnotations","scienceOrganicShowSystematic","scienceOrganicShowTrivial","scienceReactionConditions","scienceReactionSteps","subjectBoardEntries","subjectBoardStandalone","scienceReagents","scienceEnvironment","schoolDiagram","graphRotationX","graphRotationY","graphParallelMarks","fractionMode","fractionNumerator","fractionDenominator","graphAxisMode","graphIntervalStartClosed","graphIntervalEndClosed","graphType","graphExpression","graphConnectPoints","graphA","graphB","graphC","graphXMin","graphXMax","graphYMin","graphYMax","graphGrid","graphPoints","graphShowLabels","graphSegments","graphAngles","graphCircles","graphPolygons","graphTriangleLines","graphTriangleVertex","graphShowArea","graphGivenSides","graphGivenAngles","graphTriangleInputMode","graphMidpoints","graphConstraints","graphMagneticSnap","graphFreePathStart","graphSnap","graphAxisLabels","graphAxisLabelScale","graphAxisLabelStep","graphGridStep","graphShowCurve","graphProjections","resolved","commentTargetId","presentationOrder","notes","checklistItems","checklistEntryIds","checklistDone","quizOptions","quizCorrect","quizSelected","quizRevealed","quizExplanation","flashcardBack","flashcardFlipped","flashcardMastery","coverOpen","coverOpacity","mediaTitle","instrumentType"]);
export function isLiveBoardObjectField(field:unknown):field is string{
 return typeof field==="string"&&fields.has(field);
}
const gridFields=["tableRows","tableCols","tableCells","tableRowIds","tableColIds"];
function atomicGridOps(after:Item,ops:LiveEditorOp[]):LiveEditorOp[]{
 if(after.kind!=="table"||!Number.isInteger(after.tableRows)||!Number.isInteger(after.tableCols)||
    !ops.some(op=>gridFields.includes(String(op.path[0]))))return ops;
 const data=after as unknown as Record<string,unknown>;
 const grid:LiveEditorOp[]=gridFields.map(field=>data[field]===undefined?{path:[field],kind:"remove"}:{path:[field],kind:"set",value:data[field]});
 return [...ops.filter(op=>!gridFields.includes(String(op.path[0]))),...grid];
}
function atomicStudyOps(after:Item,ops:LiveEditorOp[]):LiveEditorOp[]{
 if(after.kind!=="checklist"&&after.kind!=="quiz"&&after.kind!=="flashcard")return ops;
 // Old unit fixtures may contain a single optional field rather than a
 // complete usable object. Real previews always have the definition.
 if(after.kind==="checklist"&&!after.checklistItems||after.kind==="quiz"&&!after.quizOptions)return ops;
 const group=legacyStudyFields(after.kind);
 if(!ops.some(op=>group.includes(String(op.path[0]))))return ops;
 const data=after as unknown as Record<string,unknown>;
 const absolute:LiveEditorOp[]=group.map(field=>data[field]===undefined?{path:[field],kind:"remove"}:{path:[field],kind:"set",value:data[field]});
 return [...ops.filter(op=>!group.includes(String(op.path[0]))),...absolute];
}
export function boardObjectLiveOps(before:Item,after:Item):LiveEditorOp[]{
 if(before===after||before.id!==after.id||before.kind!==after.kind||
    before.kind==="pen"||before.kind==="marker")return [];
 return atomicStudyOps(after,atomicGridOps(after,editorDiff(before,after).filter(op=>isLiveBoardObjectField(op.path[0]))));
}
// Drafts have not been persisted yet. Send absolute values at the root so a
// repeated or cancelled draft cannot replay an append against another draft.
export function boardDraftLiveOps(before:Item,after:Item):LiveEditorOp[]{
 if(before.id!==after.id||before.kind!==after.kind)return [];
 const a=before as unknown as Record<string,unknown>,b=after as unknown as Record<string,unknown>;
 const ops:LiveEditorOp[]=[];
 for(const field of fields){
  if(a[field]===b[field]||JSON.stringify(a[field])===JSON.stringify(b[field]))continue;
  ops.push(b[field]===undefined?{path:[field],kind:"remove"}:{path:[field],kind:"set",value:b[field]});
 }
 return atomicStudyOps(after,atomicGridOps(after,ops));
}

// Geometry has an independently sequenced, origin-checked stream. Even an
// older live editor snapshot must never override the durable geometry.
export function boardLiveContent(stored:Item,preview:Item|undefined):Item{
 if(!preview||preview.id!==stored.id||preview.kind!==stored.kind)return stored;
 // Attached handwriting is also independently sequenced, and stored may
 // already include the projected ink-motion ledger. A text/color preview
 // must never replace it with an earlier full-sheet snapshot.
 return {...preview,x:stored.x,y:stored.y,width:stored.width,height:stored.height,rotation:stored.rotation,
  connectorStart:stored.connectorStart,connectorEnd:stored.connectorEnd,
  ...(stored.kind==="sticky"?{stickerInk:stored.stickerInk}: {})};
}

/** Absolute draft packets include every unsaved field plus fields reverted
 * since the previous preview. A lost packet or committed peer revision can
 * therefore never leave the next preview dependent on a missing change. */
export function boardModalDraftOps(stored:Item,previous:Item|undefined,next:Item,fields:readonly string[],previouslyPublished:readonly string[]=[]):LiveEditorOp[]{
 const allowed=new Set(fields);
 const ops=new Map<string,LiveEditorOp>();
 for(const op of [...boardDraftLiveOps(stored,next),...(previous?.id===stored.id?boardDraftLiveOps(previous,next):[])]){
  const key=String(op.path[0]);
  if(allowed.has(key))ops.set(key,op);
 }
 // A reset equal to the durable value still matters to a peer that missed
 // the reset frame. Re-assert only fields touched by this modal, not every
 // unrelated property, and always use the latest merged draft value.
 const draft=next as unknown as Record<string,unknown>;
 for(const key of previouslyPublished){
  if(!allowed.has(key)||!isLiveBoardObjectField(key)||ops.has(key))continue;
  ops.set(key,draft[key]===undefined?{path:[key],kind:"remove"}:{path:[key],kind:"set",value:draft[key]});
 }
 return atomicStudyOps(next,atomicGridOps(next,[...ops.values()]));
}
