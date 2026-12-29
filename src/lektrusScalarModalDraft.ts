import type {Item} from "./boardModel";

// A historical object can omit optional fields which an editor must display
// as defaults. Opening the form does not authorize writing those defaults.
export type FormulaModalDraft={text:string;fontSize:number;color:string};
export const formulaModalDraft=(item:Item):FormulaModalDraft=>({
 text:item.text,fontSize:Math.max(12,Math.min(96,item.fontSize??28)),color:item.color??"#20242c"
});
export const normalizedFormulaDraft=(draft:FormulaModalDraft):FormulaModalDraft=>({
 text:draft.text.slice(0,10000),fontSize:Math.max(12,Math.min(96,Math.round(draft.fontSize))),color:draft.color
});
export function formulaModalPatch(base:Item,draft:FormulaModalDraft):Partial<FormulaModalDraft>{
 const before=normalizedFormulaDraft(formulaModalDraft(base)),after=normalizedFormulaDraft(draft);
 return {...(before.text!==after.text?{text:after.text}:{}),
  ...(before.fontSize!==after.fontSize?{fontSize:after.fontSize}:{}),
  ...(before.color!==after.color?{color:after.color}:{})};
}
export function frameNotesModalPatch(base:Item,draft:string):{notes?:string}{
 const notes=draft.slice(0,20000);
 return (base.notes??"").slice(0,20000)===notes?{}:{notes};
}
