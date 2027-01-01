import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from "typescript";
import {createServer} from 'vite';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
let n=0;const ok=()=>n++;
try{
 const {boardAiPanelLayout:layout}=await server.ssrLoadModule('/src/boardAiPanelLayout.ts');
 const m=(width,height,coarse=false,visualHeight=height,workspaceTop=coarse?48:64)=>({width,height,coarse,visualLeft:0,visualTop:0,visualWidth:width,visualHeight,workspaceTop,workspaceBottom:height});
 const check=(v,collapse=false,w=350,h=280)=>{const a=layout(v,collapse,w,h);assert.ok(a.left>=0&&a.top>=v.workspaceTop-1&&a.width>0&&a.height>0&&a.left+a.width<=v.visualLeft+v.visualWidth+1&&a.top+a.height<=v.visualTop+v.visualHeight+1,JSON.stringify({v,a}));assert.ok(a.size>=a.minSize&&a.size<=a.maxSize);if(!collapse){if(a.mode==='side')assert.ok(v.width-a.reserveRight<=a.left+1);else assert.ok(v.workspaceBottom-a.reserveBottom<=a.top+1);}return a;};
 const desk=m(1440,900),d=check(desk);assert.equal(d.mode,'side');assert.equal(d.width,350);assert.ok(d.width<desk.width/2&&desk.width-d.reserveRight>1000);ok();
 const dc=check(desk,true);assert.equal(dc.reserveRight,50);assert.equal(dc.height,50);ok();
 const low=check(desk,false,10),high=check(desk,false,3000);assert.equal(low.size,280);assert.equal(high.size,520);ok();
 for(const [w,h,coarse] of [[390,844,true],[320,640,true],[844,390,true],[768,1024,true],[390,360,true],[800,600,false],[1024,768,false],[1440,460,false]]){const a=check(m(w,h,coarse));assert.ok(a.mode==='side'?a.width<w/2:a.height<h);ok();}
 for(const w of [320,360,390,430]){const v=m(w,320,true),a=check(v,false,350,420);assert.ok(v.workspaceBottom-a.reserveBottom-v.workspaceTop>=72);ok();}
 const portrait=check(m(390,844,true));assert.equal(portrait.mode,'bottom');assert.ok(844-portrait.reserveBottom>=portrait.top-1);assert.equal(check(m(390,844,true),true).reserveBottom,0);ok();
 const landscape=check(m(844,390,true));assert.equal(landscape.mode,'side');assert.ok(844-landscape.reserveRight>=400);ok();
 const actualLandscape=check(m(844,390,true,390,84));assert.equal(actualLandscape.height,302);assert.equal(actualLandscape.top+actualLandscape.height,386);assert.equal(check(m(844,390,true,240,84)).top+check(m(844,390,true,240,84)).height,236);ok();
 const keyboard=check(m(390,844,true,360));assert.equal(keyboard.mode,'bottom');assert.ok(keyboard.top+keyboard.height<=360);assert.ok(keyboard.height>=120);ok();
 const short=check(m(390,844,true,200));assert.ok(short.height<=200-48);ok();
 const badPref=check(desk,false,NaN,Infinity);assert.equal(badPref.width,350);ok();
 const app=readFileSync('src/BoardApp.tsx','utf8'),css=readFileSync('src/App.css','utf8'),hook=readFileSync('src/boardAiPanelLayout.ts','utf8');
 assert.match(app,/role="complementary" aria-label="AI-помощник по доске"/);assert.doesNotMatch(app,/board-ai-panel[^\n]*aria-modal="true"/);assert.doesNotMatch(app,/board-ai-overlay[^\n]*onPointerDown/);ok();
 assert.match(css,/board-ai-open\.board-ai-side\{width:calc\(100% - var\(--board-ai-reserve-right/);assert.match(css,/board-ai-bottom:not\(\.board-ai-collapsed\)>\.board\{bottom:var\(--board-ai-reserve-bottom/);assert.match(css,/pointer-events:none;background:transparent;backdrop-filter:none/);assert.doesNotMatch(css,/board-ai-open[^\n]*selection-toolbar-screen[^\n]*display:none/);ok();
 const collapse=app.slice(app.indexOf('const collapseBoardAi='),app.indexOf('const openBoardAi='));assert.doesNotMatch(collapse,/pendingBoardAgentPlan\.current=null|pendingObjectResponse\.current=null|discardAiDraft\(|setBoardAssistantMessages\(/);assert.match(collapse,/clearBoardOcr/);assert.match(collapse,/pendingExperiment\.current\?\.imageFence/);assert.match(app,/ocrSourceKey=boardAiOpen&&!boardAiCollapsed/);ok();
 assert.match(app,/target\?\.closest\("\.board-ai-panel,\.board-ai-resize-handle"\)/);assert.match(app,/aiFocus\.closest\("\.board-ai-panel"\)\)aiFocus\.blur\(\)/);assert.match(app,/selectedItems\.length > 0 && !objectEditorOpen && \(/);ok();
 assert.match(app,/aria-label="Размер панели помощника"[^\n]*aria-orientation/);assert.match(hook,/setPointerCapture/);assert.match(hook,/requestAnimationFrame\(\(\)=>setSize/);assert.match(hook,/ArrowLeft/);assert.doesNotMatch(hook,/\b(commit|setView|setSelected)\(/);ok();
 assert.match(app,/showBoardAi&&boardAiOpen&&aiRenderedScope\.current===aiScope/);assert.match(app,/aiNativeModalOpen&&!aiAssistantInFlight\.current\)closeBoardAi\(\);},\[boardAiOpen,aiNativeModalOpen,boardAssistantBusy\]/);assert.match(app,/board-ai-plan-actions/);assert.ok(app.indexOf('board-ai-plan-actions',app.indexOf('board-ai-history-scroll'))<app.indexOf('board-ai-chat-compose',app.indexOf('board-ai-history-scroll')));ok();
 const parsed=ts.createSourceFile('BoardApp.tsx',app,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);assert.equal(parsed.parseDiagnostics.length,0);ok();
 console.log('Compact assistant layout and interaction guards:',n);
}finally{await server.close()}
