import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const source=read("src/LektrusMechanicsEditor.tsx");
const program=ts.createSourceFile("LektrusMechanicsEditor.tsx",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const component=program.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==="LektrusMechanicsEditor");
assert.ok(component?.body);
const select=name=>{
 const statement=component.body.statements.find(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(decl=>decl.name.getText(program)===name));
 assert.ok(statement,`production function ${name}`);
 return statement.getText(program);
};
const effects=component.body.statements.filter(node=>ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(program)==="useEffect");
const effect=name=>{
 const statement=effects.find(node=>node.getText(program).includes(name));
 assert.ok(statement,`production effect ${name}`);
 return statement.expression.arguments[0].getText(program);
};
let previewExpression;
const findPreview=node=>{
 if(ts.isJsxSelfClosingElement(node)&&node.tagName.getText(program)==="LektrusMechanicsView"){
  const attr=node.attributes.properties.find(prop=>ts.isJsxAttribute(prop)&&prop.name.getText(program)==="doc");
  previewExpression=attr?.initializer?.expression?.getText(program);
 }
 ts.forEachChild(node,findPreview);
};
findPreview(component);assert.ok(previewExpression,"production JSX preview document");
const transpile=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText.replace(/^\s*export\s*\{.*\};?\s*$/gm,"");
const moduleText=["src/lektrusMechanicsModel.ts","src/lektrusLiveEditorMerge.ts"].map(path=>read(path).replace(/^export\s+/gm,"")).join("\n");
const fixture=()=>{
 const body={kind:"block",y:220,width:90,height:60,mass:2,label:"Тело"};
 return {version:1,bodies:[{...body,id:"A",x:200},{...body,id:"B",x:450}],supports:[],forces:[{id:"F",bodyId:"A",x:0,y:0,angle:0,length:100,magnitude:10,label:"F",showValue:true}],grid:true,labels:true};
};
// Extract real callbacks/effects verbatim from the TSX. Only React's updater,
// SVG coordinate conversion and the live Board callback are represented by
// synchronous substitutes. The latter runs the same production merge as
// BoardApp.livePhysicalEditorUpdate; no guessed domain geometry is used.
const run=new Function(transpile(moduleText+`\nreturn (initial,peer,moveX=80,kind="body",id="A")=>{
 let history={past:[],present:initial,future:[]},doc=initial,preview=null;
 const livePrevious={current:initial},remotePrevious={current:initial};
 const drag={current:{id:1,selection:{type:kind,id},from:{x:200,y:220},start:{x:200,y:220},end:{x:200,y:220},original:initial}};
 const cursor=[];let writes=[],durable=initial;
 const setHistory=update=>{history=update(history)};
 const setPreview=value=>{preview=value};
 const setCursor=value=>cursor.push(value);
 const setSelected=()=>{};
 const mechanicsSvgPoint=(x,y)=>({x,y});
 const svg={hasPointerCapture:()=>true,releasePointerCapture:()=>{}};
 const e={pointerId:1,pointerType:"mouse",clientX:200+moveX,clientY:220,currentTarget:{querySelector:()=>svg},preventDefault:()=>{}};
 const onLiveChange=(before,next)=>{const updated=mergeEditedValue(before,next,durable);if(JSON.stringify(updated)!==JSON.stringify(durable)){writes.push({before,next,after:updated});durable=updated}};
 ${select("commit")}
 ${select("undo")}
 ${select("redo")}
 ${select("onMove")}
 ${select("onUp")}
 let item={scienceMechanics:initial};
 const localEffect=${effect("onLiveChange?.(before,doc)")};
 const remoteEffect=${effect("remotePrevious.current=remote")};
 const paint=(next=history.present)=>{doc=next;localEffect()};
 // The first drag preview is sent before the peer edit.
 onMove(e);durable=peer;
 item={scienceMechanics:peer}; localEffect();remoteEffect();paint();
 const passiveBeforeRelease=writes.length,previewAfterPeer=${previewExpression};
 // A final actual pointermove after the incoming peer update uses the held gesture.
 onMove(e);onUp(e);paint();
 const afterMove=durable;const moveWrites=writes.length;
 undo();paint();const afterUndo=durable;
 redo();paint();const afterRedo=durable;
 return {afterMove,afterUndo,afterRedo,previewAfterPeer,passiveBeforeRelease,moveWrites,writes};
};`))();
const initial=fixture(),movedA=280;
const movedB={...initial.bodies[1],x:555};
const scenarios=[
 {name:"remote B move and grid toggle",peer:{...initial,bodies:[initial.bodies[0],movedB],grid:false},expected:{A:movedA,B:555},undo:{A:200,B:555}},
 {name:"remote B deletion",peer:{...initial,bodies:[initial.bodies[0]]},expected:{A:movedA},undo:{A:200}},
 {name:"remote A deletion",peer:{...initial,bodies:[initial.bodies[1]],forces:[]},expected:{B:450},undo:{B:450}},
 {name:"remote B and force additions",peer:{...initial,bodies:[...initial.bodies,{...initial.bodies[1],id:"C",x:710}],forces:[...initial.forces,{...initial.forces[0],id:"G",bodyId:"B",angle:30}]},expected:{A:movedA,B:450,C:710},undo:{A:200,B:450,C:710}},
];
const positions=doc=>Object.fromEntries(doc.bodies.map(body=>[body.id,body.x]));
for(const {name,peer,expected,undo} of scenarios){
 const result=run(initial,peer);
 console.log(JSON.stringify({name,move:positions(result.afterMove),undo:positions(result.afterUndo),redo:positions(result.afterRedo),grid:result.afterMove.grid,writes:result.writes.length,passiveBeforeRelease:result.passiveBeforeRelease}));
 assert.deepEqual(positions(result.afterMove),expected,`${name}: held drag must not emit a reverse edit of peer geometry`);
 assert.deepEqual(positions(result.previewAfterPeer),expected,`${name}: visible held preview preserves peer geometry`);
 assert.deepEqual(positions(result.afterUndo),undo,`${name}: undo preserves earlier peer revision`);
 assert.deepEqual(positions(result.afterRedo),expected,`${name}: redo preserves earlier peer revision`);
 for(const field of ["grid","labels","forces","supports"]){
  assert.deepEqual(result.afterMove[field],peer[field],`${name}: unrelated ${field} preserved`);
  assert.deepEqual(result.previewAfterPeer[field],peer[field],`${name}: preview preserves peer ${field}`);
 }
 assert.equal(result.passiveBeforeRelease,0,"A passive remote apply sends no edit");
 assert.equal(result.moveWrites,expected.A?1:0,"Only a surviving actual local drag produces a commit");
 assert.equal(result.writes.length,expected.A?3:0,"Only local move/undo/redo are published");
}
console.log("Mechanics actual held-gesture callbacks: origin-based merge, peer move/deletion/addition, no resurrection, exact own undo/redo OK.");
