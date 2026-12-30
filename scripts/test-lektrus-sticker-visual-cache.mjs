import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {createRequire} from "node:module";
import {performance} from "node:perf_hooks";
import ts from "typescript";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
const require=createRequire(import.meta.url);
const modules={};
function load(filename){
  const key="./"+filename.replace(/\.(tsx|ts)$/,"");
  const exports={};
  runInNewContext(ts.transpileModule(readFileSync(new URL("../src/"+filename,import.meta.url),"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  }).outputText,{exports,require:name=>modules[name]??require(name),crypto:{randomUUID}},{filename});
  modules[key]=exports;return exports;
}
load("boardModel.ts");load("inkEraser.ts");
const S=load("stickerInk.ts"),D=load("boardDurableInk.ts"),V=load("BoardObjectVisuals.tsx");
const card={id:"sheet",kind:"sticky",x:100,y:140,width:220,height:180,text:"",color:"#fff3a6"};
const make=(id,points,kind="pen",weight=.02)=>({id,points,kind,weight,color:"#123456"});
const marks=[make("outside",[{x:-.2,y:.5},{x:1.6,y:.4}]),make("dot",[{x:.3,y:.1}],"marker",.06)];
function plain(item){
  const angle=(item.rotation??0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const cx=item.x+item.width/2,cy=item.y+item.height/2;
  const halfW=(Math.abs(c)*item.width+Math.abs(s)*item.height)/2,halfH=(Math.abs(s)*item.width+Math.abs(c)*item.height)/2;
  let left=cx-halfW,right=cx+halfW,top=cy-halfH,bottom=cy+halfH;
  for(const ink of item.stickerInk??[]){
    const radius=ink.weight*Math.min(item.width,item.height)/2;
    for(const point of ink.points){
      const dx=point.x*item.width-item.width/2,dy=point.y*item.height-item.height/2,x=cx+dx*c-dy*s,y=cy+dx*s+dy*c;
      left=Math.min(left,x-radius);right=Math.max(right,x+radius);top=Math.min(top,y-radius);bottom=Math.max(bottom,y+radius);
    }
  }
  return{x:left,y:top,width:right-left,height:bottom-top,rotation:0};
}
const same=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
const show=item=>renderToStaticMarkup(React.createElement(V.BoardStickerInk,{item}));
for(const pose of [{},{x:180,y:200},{rotation:37},{rotation:180},{width:310,height:270},{width:75,height:40,rotation:231}]){
  const item={...card,...pose,stickerInk:marks};
  same(S.stickerVisualBounds(item),plain(item));
  const html=show(item);
  const line=S.stickerInkPixels(item,marks[0]),dot=S.stickerInkPixels(item,marks[1]);
  assert.ok(html.includes('points="'+line.points.map(p=>p.x+","+p.y).join(" ")+'"'));
  assert.ok(html.includes('stroke-width="'+line.weight+'"'));
  assert.ok(html.includes('cx="'+dot.points[0].x+'"')&&html.includes('r="'+dot.weight/2+'"')&&html.includes('opacity="0.32"'));
}
const stable={...card,stickerInk:marks};
assert.ok(V.BoardStickerInk.compare({item:stable},{item:{...stable,x:999,rotation:90,color:"#fff"}}),"Position, rotation and style are parent-owned; cannot force ink regeneration");
assert.ok(!V.BoardStickerInk.compare({item:stable},{item:{...stable,width:240}}));
assert.ok(!V.BoardStickerInk.compare({item:stable},{item:{...stable,stickerInk:[...marks]}}));
assert.equal(S.stickerAt([stable,{...card,id:"photo",kind:"image"}],{x:210,y:220}),undefined);
assert.equal(S.stickerAt([{...card,id:"photo",kind:"image"},stable],{x:210,y:220}),stable);
assert.equal(S.stickerAt([stable,{...card,id:"frame",kind:"frame"}],{x:210,y:220}),stable);
assert.equal(S.stickerAt([stable],{x:380,y:220}),undefined,"overhang is not a new drawing surface");
// Actual immutable history snapshots must remain untouched. Reusing an old
// snapshot (Undo) after moving/rotating/resizing must recover old pixels and
// world bounds exactly, even though a weak cache's current size changed.
const freeze=value=>{if(value&&typeof value==="object"&&!Object.isFrozen(value)){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value};
const frozen=freeze({...card,stickerInk:marks.map(ink=>({...ink,points:ink.points.map(p=>({...p}))}))});
const frozenText=JSON.stringify(frozen),markupBefore=show(frozen),boundsBefore=plain(frozen);
const moved=freeze({...frozen,x:-250,y:420,rotation:127});
same(S.stickerVisualBounds(moved),plain(moved));assert.equal(show(moved),markupBefore);
const resized=freeze(S.resizeStickerInk(frozen,{...frozen,width:330,height:260},true));
same(S.stickerVisualBounds(resized),plain(resized));assert.notEqual(show(resized),markupBefore);
assert.equal(JSON.stringify(frozen),frozenText);
same(S.stickerVisualBounds(frozen),boundsBefore);assert.equal(show(frozen),markupBefore);
const replaced=freeze({...frozen,stickerInk:[{...frozen.stickerInk[0],points:[{x:0,y:.5},{x:1,y:.3}]},frozen.stickerInk[1]]});
assert.notEqual(show(replaced),markupBefore);assert.equal(show(frozen),markupBefore);
assert.equal(JSON.stringify(frozen),frozenText);

// Exercise active strokes and immutable peer snapshots with the actual renderer.
// Read counters are deterministic; no wallclock / FPS pass threshold.
let reads=0;
const oldCards=Array.from({length:16},(_,i)=>({...card,id:"sheet"+i,x:100+i*300,y:140,stickerInk:Array.from({length:36},(_,j)=>make("old"+i+"-"+j,new Proxy(Array.from({length:96},(_,k)=>({x:k/100,y:.2+j*.006+Math.sin(k*1.7)*.001})),{
  get(target,key,receiver){if(typeof key==="string"&&/^\d+$/.test(key))reads++;return Reflect.get(target,key,receiver);}
}),j%3===0?"marker":"pen"))}));
function regenerate(item){
  // invoke the actual component body + nested memo body, deliberately bypass
  // React's reconciliation so this measures the independent geometry cache.
  const svg=V.BoardStickerInk.type({item});
  for(const child of svg.props.children)child.type.type(child.props);
  return svg;
}
function oldRender(item){for(const ink of item.stickerInk){const {points,weight}=S.stickerInkPixels(item,ink);points.map(p=>p.x+","+p.y).join(" ");void weight;}}
for(const item of oldCards){regenerate(item);S.cachedStickerVisualBounds(item);}
const warmReads=reads;
let start=performance.now();reads=0;
let before=oldCards;
const input={id:"current",kind:"pen",weight:3,color:"#444"};const path=[];
for(let i=0;i<30;i++){
  path.push({x:110+i*4,y:280-Math.sin(i*.4)*20});
  before=D.writeDurableInk(before,input,path,1,"owner",oldCards[0].id);
  for(const item of before){oldRender(item);plain(item);}
}
const baselineReads=reads,baselineMs=performance.now()-start;
start=performance.now();reads=0;
let now=oldCards;const livePath=[];
for(let i=0;i<30;i++){
  livePath.push({x:110+i*4,y:280-Math.sin(i*.4)*20});
  now=D.writeDurableInk(now,input,livePath,1,"owner",oldCards[0].id);
  const active=now[0],last=active.stickerInk.at(-1),geom=S.stickerInkSvgGeometry(active.width,active.height,last);
  assert.notEqual(last,oldCards[0].stickerInk.at(-1));
  assert.equal(geom,S.stickerInkSvgGeometry(active.width,active.height,last));
  if(i===0)assert.equal(geom.kind,"dot");else assert.equal(geom.kind,"line");
  for(const item of now){regenerate(item);S.cachedStickerVisualBounds(item);}
}
const optimizedReads=reads,optimizedMs=performance.now()-start;
assert.equal(warmReads,16*36*96*2);
assert.equal(baselineReads,30*16*36*96*2);
assert.equal(optimizedReads,0,"old visible marks must not be revisited on any active draw frame");
assert.equal(now[0].stickerInk.length,37);
same(now,before);
// Peer replaces same logical ID with an immutable new snapshot: cache MUST refresh.
const peer={...now[0],stickerInk:now[0].stickerInk.map(s=>s.id==="current"?{...s,points:[{x:0,y:0},{x:1.8,y:.9}]}:s)};
same(S.stickerVisualBounds(peer),plain(peer));
assert.ok(show(peer).includes('points="0,0 '+(peer.width*1.8)+','+(peer.height*.9)+'"'));
// A repeated miss within the paper does not revisit prior point arrays after
// first deterministic eraser conversion. Exact partial and whole strokes still erase.
const annotated=oldCards[1],spot={x:annotated.x+110,y:annotated.y+170};
assert.equal(S.eraseStickerInk(annotated,[spot],3,"partial"),annotated);
reads=0;
for(let i=0;i<30;i++)assert.equal(S.eraseStickerInk(annotated,[spot],3,i%2?"stroke":"partial"),annotated);
assert.equal(reads,0,"warm eraser conversions reuse original geometry");
const rect={...card,stickerInk:[make("cross",[{x:.1,y:.5},{x:1.2,y:.5}])]};
const cut=S.eraseStickerInk(rect,[{x:210,y:230}],6,"partial");
assert.equal(cut.stickerInk.length,2);
assert.ok(!cut.stickerInk.some(x=>x.id==="cross"));assert.notEqual(show(cut),show(rect));
assert.equal(S.eraseStickerInk(rect,[{x:340,y:230}],5,"stroke").stickerInk.length,0);
const undone=D.removeDurableInk(now,{id:"current",stickerId:oldCards[0].id});
assert.equal(undone[0].stickerInk.length,36);
assert.ok(!show(undone[0]).includes('data-sticker-ink="current"'));
const redone=D.writeDurableInk(undone,input,livePath,1,"owner",oldCards[0].id);
assert.ok(show(redone[0]).includes('data-sticker-ink="current"'));
same(redone,now);
console.log(JSON.stringify({verified:true,cards:16,oldStrokes:16*36,pointsPerStroke:96,frames:30,warmReads,
  baselineReads,optimizedReads,baselineMs:Math.round(baselineMs*10)/10,optimizedMs:Math.round(optimizedMs*10)/10,
  timings:"CPU-only explicit renderer+extent traversal in same process; not browser FPS",peerReplacement:true,undoRedo:true,eraser:true,rotationResize:true}));
