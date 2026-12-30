import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for(const path of ["../src/App.tsx","../src/BrowserBoardLandscape.tsx","../src/BoardApp.tsx"]){
 const source=readFileSync(new URL(path,import.meta.url),"utf8");
 assert.doesNotMatch(source,/ApplicationInkBoard|NativeAuthorityBoard|BoardInkPilotApp|ControlledAuthorityBoard|authorityEditor/);
}
console.log("Retired authority app mount and editor parameter absent");
