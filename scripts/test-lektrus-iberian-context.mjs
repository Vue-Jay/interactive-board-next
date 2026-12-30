// Real annual source packs and actual map-facing adapter, not invented features.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {historicalIberianContext} from '../src/lektrusHistoricalIberianContext.ts';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned annual atlas directory');
const receipt=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-iberian-context-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,receipt.source.sha256);assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
const rows=new Map(receipt.records.map(r=>[r.id,r]));const points=receipt.points;
function ringHas(r,[x,y]){let inside=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[j],b=r[i];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
function contains(g,p){return (g.type==='Polygon'?[g.coordinates]:g.coordinates).some(poly=>ringHas(poly[0],p)&&!poly.slice(1).some(r=>ringHas(r,p)));}
const sha=raw=>crypto.createHash('sha256').update(raw).digest('hex');
let pack,file,bytes,baseHashes=new Map(),count=0,years=0;const observed=new Set();
const controls=[];
for(let y=1579;y<=1669;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);
 if(file!==b.file){file=b.file;bytes=fs.readFileSync(path.join(dir,file));assert.equal(sha(bytes),b.sha256);baseHashes.set(file,b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}
 const state=historicalYearState(pack,y),model=historicalYearFeatureCollection(state),before=JSON.stringify(model);
 const expected=receipt.records.filter(r=>r.from<=y&&r.to>=y);
 const relevant=state.drawable.filter(({record})=>['Kingdom of Spain','Kingdom of Portugal','Iberian Union'].includes(record.sourceName));
 assert.deepEqual(relevant.map(x=>x.record.id).sort(),expected.map(r=>r.id).sort(),`exact source rows in ${y}`);
 const cityOwners={};
 for(const [city,p] of Object.entries(points)) cityOwners[city]=model.features.filter(f=>contains(f.geometry,p)).map(f=>f.properties.sourceName);
 const aggregated=y>=1582&&y<=1639;
 assert.deepEqual(cityOwners.Lisbon,[aggregated?'Iberian Union':'Kingdom of Portugal'],`Lisbon/${y}`);
 assert.deepEqual(cityOwners.Madrid,[aggregated?'Iberian Union':'Kingdom of Spain'],`Madrid/${y}`);
 // The atlas source has no Ceuta polygon at the point during this interval:
 // do NOT create or assign one merely because the treaty mentions Ceuta.
 assert.deepEqual(cityOwners.Ceuta,[],`Ceuta source gap ${y}`);
 if(y===1580||y===1581)assert.ok(!state.overlays.some(({record})=>record.role==='relation'&&/Iberian Union|Personal union.*Portugal|Personal union.*Spain/i.test(record.name)),`no separate union relation ${y}`);
 for(const {record,geometry} of relevant){
  const expected=rows.get(record.id);assert.ok(expected);for(const [k,v] of Object.entries(expected))assert.deepEqual(record[k],v,`${k}/${record.id}`);observed.add(record.id);
  const feature=model.features.find(f=>f.properties.historicalRevisionId===record.id);assert.ok(feature);assert.strictEqual(feature.geometry,geometry);assert.equal(feature.properties.geometryStatus,'candidate');assert.equal(feature.properties.historicalRole,'polity');
  const label=feature.properties.NAME,ctx=historicalRealmContext(label,y);
  if(receipt.controlYears.includes(y)){assert.equal(historicalIberianContext(label,y),null);assert.equal(ctx,null);controls.push({year:y,label});continue;}
  assert.ok(ctx,`${label}/${y}`);assert.deepEqual(ctx,historicalIberianContext(label,y));assert.ok(ctx.sources.length>=2&&ctx.sources.every(s=>receipt.sources.some(r=>r.url===s.url)));
  if(y===1580)assert.match(ctx.description,/переход|перехода/);
  else if(y===1581){assert.match(ctx.description,/16 апреля 1581/);assert.match(ctx.description,/отдельн|разделены/);assert.match(ctx.description,/1582/);}
  else if(y<=1639){assert.match(ctx.title,/две короны, один монарх/);assert.match(ctx.description,/не означает упразднения/);assert.match(ctx.description,/собственные правовые и административные институты/);}
  else if(y===1640){assert.match(ctx.description,/1 декабря/);assert.match(ctx.description,/1 января/);assert.match(ctx.description,/1668/);}
  else if(y<1668){assert.match(ctx.description,/оспаривала отделение/);assert.match(ctx.description,/1668/);}
  else {assert.match(ctx.description,/13 февраля 1668/);assert.match(ctx.description,/признание Испанией/);assert.match(ctx.description,/1640/);assert.match(ctx.description,/Сеута требует отдельной/);}
  count++;
 }
 // Context lookup changes neither the real yearly model nor source geometry.
 assert.equal(JSON.stringify(historicalYearFeatureCollection(historicalYearState(pack,y))),before);
 if(!receipt.controlYears.includes(y))years++;
}
assert.equal(count,receipt.expectedAnnualCards);assert.equal(count,120);assert.equal(years,89);assert.equal(observed.size,receipt.records.length);assert.equal(controls.length,4);
for(const [f,h] of baseHashes)assert.equal(sha(fs.readFileSync(path.join(dir,f))),h);
for(const [label,y] of [['Iberian Union',1581],['Iberian Union',1640],['Kingdom of Portugal',1620],['Kingdom of Spain',1620],['Portuguese Empire',1581],['(Spanish Empire)',1640],['Portuguese Colonies',1580],['Dutch Republic',1581],['Portugal',1580.5],['Portugal',1669],['Иберийская уния',2024]])assert.equal(historicalIberianContext(label,y),null,`${label}/${y}`);
assert.ok(historicalIberianContext('Португалия',1581));assert.ok(historicalIberianContext('Испания',1668));assert.ok(historicalIberianContext('Пиренейская уния',1600));
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(ui,/historical&&!modernReference&&!selectedPoliticalOverlay\?\s*historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);assert.match(ui,/selectedRealmContext\.sources\.map/);
console.log(JSON.stringify({annualMapFacingCards:count,coveredYears:years,sourceRows:observed.size,controlCards:controls.length,baselineBlocks:baseHashes.size,geometryChanged:0,ceutaGap:'retained, not reconstructed',scope:'dated political context; not geographic validation'},null,2));
