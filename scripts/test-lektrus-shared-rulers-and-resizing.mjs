import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const transpile=path=>{
 const source=read(path);
 const parsed=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,
  path.endsWith(".tsx")?ts.ScriptKind.TSX:ts.ScriptKind.TS);
 assert.equal(parsed.parseDiagnostics.length,0,path+" parses");
 return ts.transpileModule(source,{compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
 }}).outputText;
};
const load=(code)=>{
 const exports={};
 new Function("exports","require",code)(exports,()=>({}));
 return exports;
};

const {resizedRect,resizedImageRect,initialImageSize,preserveRotatedAnchor}=load(transpile("src/lektrusRotateResize.ts"));
const {detectImageContentCrop,fitImageFrameAspect}=load(transpile("src/imageAutoCrop.ts"));
const raster=(width,height,paint)=>{
 const data=new Uint8ClampedArray(width*height*4);
 for(let i=0;i<data.length;i+=4)data.set([255,255,255,255],i);
 const pixel=(x,y,color=[24,51,97,255])=>{
  const k=(y*width+x)*4;data.set(color,k);
 };
 paint(pixel);
 return data;
};
const padded=raster(600,800,pixel=>{
 for(let y=20;y<780;y++)for(let x=215;x<385;x++)pixel(x,y);
});
const trimmed=detectImageContentCrop(padded,600,800);
assert.ok(trimmed&&trimmed.width<.34&&trimmed.x>.30,
 "Wide white bars on both sides of a worksheet must be cropped before scaling");
const transparent=raster(800,300,pixel=>{
 for(let y=100;y<200;y++)for(let x=50;x<750;x++)pixel(x,y);
 for(let y=0;y<300;y++)for(let x=0;x<800;x++){
  if(y<90||y>210)pixel(x,y,[0,0,0,0]);
 }
});
const vertical=detectImageContentCrop(transparent,800,300);
assert.ok(vertical&&vertical.height<.48&&vertical.y>.25,
 "Transparent top and bottom bars are content-free");
const normal=raster(480,720,pixel=>{
 for(let y=25;y<695;y++)for(let x=26;x<454;x++)pixel(x,y);
});
assert.equal(detectImageContentCrop(normal,480,720),null,
 "Ordinary white page margins must not be cropped");
const full=raster(320,180,pixel=>{
 for(let y=0;y<180;y++)for(let x=0;x<320;x++)pixel(x,y);
});
assert.equal(detectImageContentCrop(full,320,180),null,
 "Full-bleed photos and drawings must keep their framing");
const oldFrame={x:20,y:40,width:383,height:748};
const fixed=fitImageFrameAspect(oldFrame,1/6);
assert.ok(Math.abs(fixed.width/fixed.height-1/6)<1e-9&&fixed.width<140&&fixed.x>130,
 "Legacy frames must shed side bars without enlarging their outer bounds");
assert.equal(fitImageFrameAspect({x:0,y:0,width:100,height:100},1).width,100,
 "Already fitted objects must be left untouched");

const model=load(transpile("src/boardModel.ts"));
const app=read("src/BoardApp.tsx");
const geometry=read("src/GeometryInstruments.tsx");
const {instrumentPivot,rotateInstrumentAboutPivot}=load(transpile("src/instrumentPivot.ts"));
for(const scale of [.5,1,2]){
 const original={x:300,y:400,rotation:25};
 const pivot=instrumentPivot(original,"protractor",scale);
 for(const angle of [0,45,90,180,270]){
  const next=rotateInstrumentAboutPivot(original,"protractor",scale,angle);
  const measured=instrumentPivot(next,"protractor",scale);
  assert.ok(Math.hypot(measured.x-pivot.x,measured.y-pivot.y)<1e-8,"the baseline midpoint remains stationary during rotation");
 }
}
transpile("src/GeometryInstruments.tsx");
transpile("src/BoardApp.tsx");
assert.match(app,/onAutoFit=\{autoFitExistingImage\}/,
 "Old padded images must be repaired on selection");
assert.match(app,/imageCrop=natural\.crop/,
 "Newly uploaded image gets a non-destructive automatic crop");

const base={x:100,y:120,width:200,height:100};
const outward={
 nw:[-30,-20],n:[0,-20],ne:[30,-20],e:[30,0],
 se:[30,20],s:[0,20],sw:[-30,20],w:[-30,0]
};
for(const [width,height] of [[500,120],[90,750],[1600,900],[200,200],[8,35],[2500,5]]){
 const size=initialImageSize(width,height);
 assert.ok(Math.abs(size.width/size.height-width/height)<1e-8,"image insertion must preserve its original ratio");
 assert.ok(size.width<=420.00001&&size.height<=320.00001);
 const image={x:70,y:90,...size};
 for(const [handle,[dx,dy]] of Object.entries(outward)){
  const next=resizedImageRect(image,handle,dx,dy);
  assert.ok(Math.abs(next.width/next.height-width/height)<1e-8,"all image grips preserve ratio: "+handle);
  assert.ok(next.width>=image.width&&next.height>=image.height-1e-8);
  const tiny=resizedImageRect(image,handle,-dx*1000,-dy*1000);
  assert.ok(tiny.width>0&&tiny.height>0&&Math.abs(tiny.width/tiny.height-width/height)<1e-8);
 }
}
assert.equal(resizedImageRect({x:0,y:0,width:100,height:100},"e",100,0,4).height,50,"old padded frames restore source aspect");
for(const [handle,[dx,dy]] of Object.entries(outward)){
 const result=resizedRect(base,handle,dx,dy,30,25,false);
 assert.ok(result.width>=base.width-(handle==="n"||handle==="s"?0:0));
 assert.ok(result.height>=base.height);
 if(handle.includes("e")||handle.includes("w"))assert.equal(result.width,230);
 if(handle.includes("n")||handle.includes("s"))assert.equal(result.height,120);
}
assert.deepEqual(resizedRect(base,"nw",30,20,30,25,false),
 {x:130,y:140,width:170,height:80},"top-left drag shrinks diagonally");
assert.deepEqual(resizedRect(base,"se",30,20,30,25,false),
 {x:100,y:120,width:230,height:120},"bottom-right drag grows diagonally");
assert.deepEqual(resizedRect(base,"w",-30,0,30,25,false),
 {x:70,y:120,width:230,height:100},"left handle follows finger without mirroring");
const proportional=resizedRect(base,"nw",30,10,30,25,true);
assert.ok(Math.abs(proportional.width/proportional.height-2)<1e-9,
 "Shift keeps proportions during diagonal resizing");

for(const rotation of [0,45,90,135,180,270]){
 const theta=rotation*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta);
 const center=b=>({x:b.x+b.width/2,y:b.y+b.height/2});
 const anchor=(b,handle)=>{
  const bx=handle.includes("w")?b.width/2:handle.includes("e")?-b.width/2:0;
  const by=handle.includes("n")?b.height/2:handle.includes("s")?-b.height/2:0;
  const p=center(b);
  return {x:p.x+c*bx-s*by,y:p.y+s*bx+c*by};
 };
 for(const handle of ["nw","ne","se","sw","n","e","s","w"]){
  const local=resizedRect(base,handle,handle.includes("w")?-30:30,
    handle.includes("n")?-20:20,30,25,false);
  const next=preserveRotatedAnchor(base,local,rotation);
  const p=anchor(base,handle),q=anchor(next,handle);
  assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<1e-7,
   "opposite anchor does not drift for "+rotation+" "+handle);
 }
}
assert.match(app,/preserveRotatedAnchor\(base,localRect,base.rotation\?\?0\)/,
 "universal object transform uses fixed rotated anchor");

const instrument={
 id:"ruler-a",kind:"instrument",x:100,y:200,width:410,height:88,text:"",
 instrumentType:"ruler",instrumentScale:1.25,rotation:25
};
const doc={version:1,title:"Общая доска",subject:"математика",
 view:{x:0,y:0,zoom:1},items:[instrument]};
const parsed=model.parseDocument(JSON.stringify(doc));
assert.deepEqual(parsed.items[0],instrument,
 "shared measuring tools survive document export/import intact");
for(const broken of [{...instrument,instrumentScale:-2},
 {...instrument,instrumentType:"laser"},{...instrument,instrumentScale:Infinity}]){
 assert.throws(()=>model.parseDocument(JSON.stringify({...doc,items:[broken]})),
  "invalid measuring tools must not enter synced board state");
}
assert.match(app,/items.filter\(item => item.kind === "instrument"\)/,
 "all viewers render instruments from the shared board items");
assert.match(app,/commit\(\[\.\.\.itemsRef.current,instrument\]\)/,
 "adding a ruler creates a new shared item instead of replacing the previous one");
const update=app.slice(app.indexOf("const updateSharedInstrument="),app.indexOf("const removeSharedInstrument="));
assert.match(update,/current\.find\(candidate=>candidate.id===id&&candidate.kind==="instrument"\)/);
assert.match(update,/if\(!canEdit\|\|!item\|\|item.locked\)return/);
assert.match(update,/commit\(current\.map\(candidate=>candidate.id===id\?\{\.\.\.candidate,\.\.\.patch\}:candidate\)\)/,
 "moving or rotating one ruler updates only that instrument");
assert.match(app,/renderOverlays=\{false\}/,
 "the mobile trigger does not duplicate instrument portals");
assert.match(geometry,/renderOverlays&&instruments.filter\(i=>!i.hidden\).map/,
 "one shared overlay is drawn for each ruler, set square, or protractor");
assert.match(geometry,/onRemove\(item.id\)/,
 "each measuring tool has its own removal action");
// Visual regressions: the same shared tool model uses readable, translucent
// centimeter/degree marks and does not replace the original collaboration logic.
const instrumentStyles=read("src/lektrusMeasurementInstruments.css");
const catalogIcons=read("src/LektrusSubjectToolIcons.tsx");
const constructionIcons=read("src/LektrusGeometryToolIcon.tsx");
transpile("src/LektrusSubjectToolIcons.tsx");
transpile("src/LektrusGeometryToolIcon.tsx");
assert.match(geometry,/useId\(\)/,"every measuring SVG has a unique gradient ID");
assert.match(geometry,/length:101/,"the ruler includes intermediate graduations");
assert.match(geometry,/i\/5/,"the ruler displays centimeter labels");
assert.match(geometry,/length:37/,"protractor degree ticks are preserved");
assert.match(geometry,/fillRule="evenodd"/,"set square and protractor have see-through openings");
assert.match(geometry,/lektrusMeasurementInstruments\.css/,"measuring styles are imported");
assert.match(instrumentStyles,/geometry-instrument-centered.*geometry-instrument-body/,
 "instrument visual polish is scoped to shared measuring tools");
assert.ok(catalogIcons.includes('"math-geometry":<><path d="M11.5 6.5 5.4 20'),
 "figure catalogue uses the approved precise compass icon");
assert.match(constructionIcons,/construction:<><path d="M4\.5 18\.8/,
 "in-graphic construction button has its own connected-points icon");
assert.match(app,/case "section-shapes": return/,
 "figures tool group retains its dedicated icon");
assert.match(app,/case "section-data": return/,
 "tables and charts retain their own recognizable icon");
console.log("Shared rulers, graduated visual tools and toolbar icons: checks passed.");
