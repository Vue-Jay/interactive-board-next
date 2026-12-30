import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const exports={};
new Function("exports",ts.transpileModule(readFileSync(new URL("../src/touchTapTiming.ts",import.meta.url),"utf8"),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports);
const {captureTouchTapClock:c,touchTapWithin:within}=exports;
const check=(time1,time2,handled1,handled2,expected)=>
 assert.equal(within(c({timeStamp:time1},handled1),c({timeStamp:time2},handled2),420),expected);
check(100,190,500,1400,true); // physical gesture survives a blocked UI
check(100,521,500,590,false); // genuinely slow taps remain separate
check(100,520,500,590,false); // threshold unchanged
check(0,0,500,590,true); // old WebView without timestamps
check(NaN,100,500,930,false);
check(100,50,500,590,true); // nonmonotonic event clock: fallback
check(100,50,500,1000,false);
check(100,100,500,1000,false);
check(0,0,500,499,false);
console.log("Touch timing PASS: physical event intervals, unchanged threshold, legacy fallback");
