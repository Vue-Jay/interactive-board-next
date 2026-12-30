// Real annual source packs and actual map-facing adapter, not invented features.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {historicalSwedenNorwayContext} from '../src/lektrusHistoricalSwedenNorwayContext.ts';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned annual atlas directory');
const receipt=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-sweden-norway-context-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,receipt.source.sha256);assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
const rows=new Map(receipt.records.map(r=>[r.id,r]));const points=receipt.points;
function ringHas(r,[x,y]){let inside=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[j],b=r[i];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
function contains(g,p){return (g.type==='Polygon'?[g.coordinates]:g.coordinates).some(poly=>ringHas(poly[0],p)&&!poly.slice(1).some(r=>ringHas(r,p)));}
const sha=raw=>crypto.createHash('sha256').update(raw).digest('hex');
let pack,file,bytes,baseHashes=new Map(),count=0,years=0,controls=0,denmark=0;const observed=new Set(),patched=new Set();
const names=['Kingdom of Sweden','Kingdom of Norway','United Kingdoms of Sweden and Norway','Swedish Empire','Denmark-Norway'];
for(let y=1813;y<=1906;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);
 if(file!==b.file){file=b.file;bytes=fs.readFileSync(path.join(dir,file));assert.equal(sha(bytes),b.sha256);baseHashes.set(file,b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}
 const state=historicalYearState(pack,y),model=historicalYearFeatureCollection(state),before=JSON.stringify(model);
 const expected=receipt.records.filter(r=>r.from<=y&&r.to>=y);
 const relevant=state.drawable.filter(({record})=>names.includes(record.sourceName));
 assert.deepEqual(relevant.map(x=>x.record.id).sort(),expected.map(r=>r.id).sort(),`exact source rows in ${y}`);
 const cityOwners={};
 for(const [city,p] of Object.entries(points)) cityOwners[city]=model.features.filter(f=>contains(f.geometry,p)).map(f=>f.properties.sourceName);
 const aggregated=y>=1815&&y<=1904;
 assert.deepEqual(cityOwners.Oslo,[y===1813?'Denmark-Norway':aggregated?'United Kingdoms of Sweden and Norway':'Kingdom of Norway'],`Oslo/${y}`);
 assert.deepEqual(cityOwners.Stockholm,[y<=1814?'Swedish Empire':aggregated?'United Kingdoms of Sweden and Norway':'Kingdom of Sweden'],`Stockholm/${y}`);
 // No gain/loss of the Danish mainland/Atlantic control points because the
 // source name remains Denmark-Norway: prior editorial rename stays intact.
 for(const city of ['Roskilde','Reykjavik','Torshavn'])assert.deepEqual(cityOwners[city],['Denmark-Norway'],`${city}/${y}`);
 assert.deepEqual(cityOwners.Copenhagen,[],`uncovered coordinate near coast ${y}`);
 if(y===1814)assert.ok(!state.overlays.some(({record})=>record.role==='relation'&&/union.*Sweden.*Norway|union.*Norway.*Sweden/i.test(record.name)),`no separate union relation ${y}`);
 for(const {record,geometry} of relevant){
  const expected=rows.get(record.id);assert.ok(expected);for(const [k,v] of Object.entries(expected))assert.deepEqual(record[k],v,`${k}/${record.id}`);observed.add(record.id);
  const feature=model.features.find(f=>f.properties.historicalRevisionId===record.id);assert.ok(feature);assert.strictEqual(feature.geometry,geometry);assert.equal(feature.properties.geometryStatus,'candidate');assert.equal(feature.properties.historicalRole,'polity');
  const label=feature.properties.NAME,ctx=historicalRealmContext(label,y);
  if(record.sourceName==='Denmark-Norway'){assert.equal(historicalSwedenNorwayContext(label,y),null);assert.equal(ctx,null);denmark++;continue;}
  if(receipt.controlYears.includes(y)){assert.equal(historicalSwedenNorwayContext(label,y),null);assert.equal(ctx,null);controls++;continue;}
  assert.ok(ctx,`${label}/${y}`);assert.deepEqual(ctx,historicalSwedenNorwayContext(label,y));assert.ok(ctx.sources.length>=2&&ctx.sources.every(s=>receipt.sources.some(r=>r.url===s.url)));
  if(y===1814){for(const timestamp of ['14 января','17 мая','14 августа','4 ноября','1815 года'])assert.ok(ctx.description.includes(timestamp),timestamp);assert.match(ctx.description,/Карла XIII/);}
  else if(y<1905){assert.match(ctx.title,/две конституционные монархии/);assert.match(ctx.description,/собственную Конституцию, Стортинг и правительство/);assert.match(ctx.description,/общего министра/);assert.match(ctx.description,/не означает превращения Норвегии/);}
  else{for(const timestamp of ['7 июня','13 августа','23 сентября','26 октября','1 января'])assert.ok(ctx.description.includes(timestamp),timestamp);assert.match(ctx.description,/Швеция признала отдельное государство Норвегию/);}
  count++;patched.add(record.id);
 }
 assert.equal(JSON.stringify(historicalYearFeatureCollection(historicalYearState(pack,y))),before);
 if(!receipt.controlYears.includes(y))years++;
}
assert.equal(count,receipt.expectedAnnualCards);assert.equal(count,94);assert.equal(years,92);assert.equal(observed.size,receipt.records.length);assert.equal(patched.size,7);assert.equal(controls,3);assert.equal(denmark,94);
for(const [f,h] of baseHashes)assert.equal(sha(fs.readFileSync(path.join(dir,f))),h);
for(const [label,y] of [['United Kingdoms of Sweden and Norway',1814],['United Kingdoms of Sweden and Norway',1905],['Kingdom of Norway',1860],['Kingdom of Sweden',1860],['Denmark',1814],['Swedish Empire',1814],['Norway',1813],['Norway',1906],['Шведско-норвежская уния',1888.5],['Sweden',2024]])assert.equal(historicalSwedenNorwayContext(label,y),null,`${label}/${y}`);
assert.ok(historicalSwedenNorwayContext('Королевство Швеция',1814));assert.ok(historicalSwedenNorwayContext('Норвегия',1905));assert.ok(historicalSwedenNorwayContext('Шведско-норвежская уния',1866));
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(ui,/historical&&!modernReference&&!selectedPoliticalOverlay\?\s*historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);assert.match(ui,/selectedRealmContext\.sources\.map/);
console.log(JSON.stringify({annualMapFacingCards:count,coveredYears:years,sourceRowsWithContext:patched.size,sourceRowsObserved:observed.size,controlCards:controls,danishControlCards:denmark,baselineBlocks:baseHashes.size,geometryChanged:0,copenhagenPoint:'baseline coverage gap retained',scope:'dated constitutional context; not geographic validation'},null,2));
