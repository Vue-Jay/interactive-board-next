// Real annual source packs and actual map-facing card/locator adapters.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {historicalFrankfurtContext,frankfurtDatedGapCenters} from '../src/lektrusHistoricalFrankfurtContext.ts';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalDatedGapCenters,historicalCenterSources} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned annual atlas directory');
const receipt=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-frankfurt-context-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,receipt.source.sha256);assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
const rows=new Map(receipt.records.map(r=>[r.id,r]));const points=receipt.points;
function ringHas(r,[x,y]){let inside=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[j],b=r[i];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
function contains(g,p){return (g.type==='Polygon'?[g.coordinates]:g.coordinates).some(poly=>ringHas(poly[0],p)&&!poly.slice(1).some(r=>ringHas(r,p)));}
const sha=raw=>crypto.createHash('sha256').update(raw).digest('hex');
let pack,file,baseHashes=new Map(),count=0,locators=0,controls=0;const observed=new Set(),patched=new Set(),countsByName={};
const names=['German Confederation','North German Confederation','German Empire','Grand Duchy of Berg','Grand Duchy of Hesse','Free City of Frankfurt'];
for(let y=1814;y<=1872;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);
 if(file!==b.file){file=b.file;const raw=fs.readFileSync(path.join(dir,file));assert.equal(sha(raw),b.sha256);baseHashes.set(file,b.sha256);pack=validateHistoricalPack(JSON.parse(raw),b);}
 const state=historicalYearState(pack,y),model=historicalYearFeatureCollection(state),before=JSON.stringify(model);
 const expected=receipt.records.filter(r=>r.from<=y&&r.to>=y);
 const relevant=state.drawable.filter(({record})=>names.includes(record.sourceName));
 assert.deepEqual(relevant.map(x=>x.record.id).sort(),expected.map(r=>r.id).sort(),`exact source rows in ${y}`);
 const owners=(point)=>model.features.filter(f=>contains(f.geometry,point)).map(f=>f.properties.sourceName);
 const rOwner=y===1814?'Grand Duchy of Würzburg':y<=1819?'Grand Duchy of Berg':y<=1865?'Grand Duchy of Hesse':y<=1867?'German Confederation':y<=1870?'North German Confederation':'German Empire';
 assert.deepEqual(owners(points.Romer),[rOwner],`Römer/${y}`);
 const frankfurt=relevant.filter(({record})=>record.sourceName==='Free City of Frankfurt');
 assert.equal(frankfurt.length,y>=1820&&y<=1865?1:0);
 if(frankfurt.length){const {record,geometry}=frankfurt[0];assert.equal(record.geometryId,receipt.frankfurtCandidateGeometryId);assert.equal(geometry.type,'Polygon');assert.equal(Math.max(...geometry.coordinates.flat().map(p=>p[0])),receipt.frankfurtCandidateEastmost);assert.ok(receipt.frankfurtCandidateEastmost<points.Romer[0]-.25);assert.equal(contains(geometry,points.Romer),false);}
 if(y>=1866){assert.deepEqual(owners(points.Berlin),[rOwner]);assert.deepEqual(owners(points.Vienna),[y<=1867?'Austrian Empire':'Austria-Hungary']);assert.deepEqual(owners(points.Munich),[y<=1870?'Kingdom of Bavaria':'German Empire']);}
 const markers=historicalDatedGapCenters(y).filter(x=>x.id==='historical-center-frankfurt-romer-source-gap');
 assert.equal(markers.length,y>=1815&&y<=1865?1:0,`marker/${y}`);assert.deepEqual(markers,frankfurtDatedGapCenters(y));
 if(markers.length){const marker=markers[0];assert.equal(marker.year,y);assert.deepEqual([marker.lon,marker.lat],points.Romer);assert.match(marker.title,/вольный город/);assert.match(marker.description,/не его территориальную границу/);assert.match(marker.description,/Ромб не является государственной территорией/);assert.match(marker.description,y<=1819?/Великого герцогства Берг/:/Великого герцогства Гессен/);assert.ok(historicalCenterSources(marker).length===4&&historicalCenterSources(marker).every(s=>receipt.sources.some(r=>r.url===s)));locators++;}
 for(const {record,geometry} of relevant){
  const expected=rows.get(record.id);assert.ok(expected);for(const [k,v] of Object.entries(expected))assert.deepEqual(record[k],v,`${k}/${record.id}`);observed.add(record.id);
  const feature=model.features.find(f=>f.properties.historicalRevisionId===record.id);assert.ok(feature);assert.strictEqual(feature.geometry,geometry);assert.equal(feature.properties.geometryStatus,'candidate');assert.equal(feature.properties.historicalRole,'polity');
  const label=feature.properties.NAME,ctx=historicalRealmContext(label,y),name=record.sourceName;
  const should=(name==='Grand Duchy of Berg'&&y>=1815&&y<=1819)||(name==='Grand Duchy of Hesse'&&y>=1820&&y<=1865)||(name==='Free City of Frankfurt'&&y>=1820&&y<=1865)||(name==='German Confederation'&&y>=1815&&y<=1867)||(name==='North German Confederation'&&y>=1868&&y<=1870)||(name==='German Empire'&&y===1871);
  if(!should){assert.equal(historicalFrankfurtContext(label,y),null);assert.equal(ctx,null);controls++;continue;}
  assert.ok(ctx,`${label}/${y}`);assert.deepEqual(ctx,historicalFrankfurtContext(label,y));assert.ok(ctx.sources.length>=2&&ctx.sources.every(s=>receipt.sources.some(r=>r.url===s.url)));
  if(name==='Grand Duchy of Berg'){assert.match(ctx.description,/собственной отрисовываемой записи вольного Франкфурта ещё нет/);assert.match(ctx.description,/не подтверждение власти Берга/);}
  else if(name==='Grand Duchy of Hesse'||name==='Free City of Frankfurt'){assert.match(ctx.description,/западнее ратуши и её не охватывает/);assert.match(ctx.description,/шесть эксклавов.*106 км²/);assert.match(ctx.description,/не весь государственный периметр/);}
  else if(name==='German Confederation'){
   if(y<=1865){assert.match(ctx.title,/а не единое государство/);assert.match(ctx.description,/отдельные германские государства и вольные города/);assert.match(ctx.description,/Франкфурте-на-Майне/);if(y===1815)assert.match(ctx.description,/8 июня 1815/);if(y===1848||y===1849)assert.match(ctx.description,/временная центральная власть/);}
   else if(y===1866){assert.match(ctx.description,/23 августа 1866/);assert.match(ctx.description,/Франкфурт был аннексирован Пруссией/);}
   else{assert.match(ctx.description,/1 июля 1867/);assert.match(ctx.description,/всё ещё подписан/);assert.match(ctx.description,/не переименован автоматически/);}
  }else if(name==='North German Confederation'){assert.match(ctx.description,/1 июля 1867/);assert.match(ctx.description,/отличное от прежнего/);}
  else {assert.match(ctx.description,/1 января 1871/);assert.match(ctx.description,/18 января/);}
  count++;patched.add(record.id);countsByName[name]=(countsByName[name]??0)+1;
 }
 assert.equal(JSON.stringify(historicalYearFeatureCollection(historicalYearState(pack,y))),before);
}
assert.equal(count,receipt.expectedAnnualCards);assert.equal(count,154);assert.equal(locators,receipt.expectedLocatorYears);assert.equal(locators,51);assert.equal(observed.size,receipt.records.length);
assert.deepEqual(countsByName,{'Grand Duchy of Berg':5,'German Confederation':53,'Grand Duchy of Hesse':46,'Free City of Frankfurt':46,'North German Confederation':3,'German Empire':1});
for(const [f,h] of baseHashes)assert.equal(sha(fs.readFileSync(path.join(dir,f))),h);
for(const [label,y] of [['Grand Duchy of Berg',1814],['Grand Duchy of Berg',1820],['Grand Duchy of Hesse',1819],['Grand Duchy of Hesse',1868],['Free City of Frankfurt',1819],['Free City of Frankfurt',1866],['German Confederation',1868],['North German Confederation',1867],['German Empire',1872],['Frankfurt',1842],['Free City of Frankfurt',1842.5]])assert.equal(historicalFrankfurtContext(label,y),null,`${label}/${y}`);
assert.equal(frankfurtDatedGapCenters(1842.5).length,0);assert.ok(historicalFrankfurtContext('Вольный город Франкфурт',1842));
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(ui,/historical&&!modernReference&&!selectedPoliticalOverlay\?\s*historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);assert.match(ui,/historicalDatedGapCenters\(snapshot\.year\)/);assert.match(ui,/historical&&annualSource\(snapshot\.year\)&&sourceYear===snapshot\.year\?\s*\[\.\.\.historicalTreatyPortCenters/);assert.match(ui,/\.\.\.sourcedHistoryCenters/);assert.match(ui,/historicalCenterSources\(markerDetails\)/);
console.log(JSON.stringify({annualMapFacingCards:count,locatorYears:locators,sourceRowsWithContext:patched.size,sourceRowsObserved:observed.size,controlCards:controls,baselineBlocks:baseHashes.size,geometryChanged:0,countsByName,frankfurtCandidateEastmost:receipt.frankfurtCandidateEastmost,romerLongitude:points.Romer[0],scope:'dated political context and point locator; no geographic validation'},null,2));
