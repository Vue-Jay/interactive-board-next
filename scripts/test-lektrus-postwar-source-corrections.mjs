// Verify the rendered annual pack entries, independently of the source editor.
// node scripts/test-lektrus-postwar-source-corrections.mjs ATLAS_OUTPUT
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import polygonClipping from 'polygon-clipping';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {historicalDatedGapCenters} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {historicalYearState,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';

const dir=process.argv[2];
assert.ok(dir,'Pass the generated atlas directory');
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
const cache=new Map();
const state=year=>{
 const block=manifest.blocks.find(b=>b.from<=year&&b.to>=year);
 if(!cache.has(block.file))cache.set(block.file,validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,block.file))),block));
 return historicalYearState(cache.get(block.file),year);
};
const byIndex=(year,index)=>state(year).drawable.find(({record})=>record.sourceIndex===index);
const parts=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
const area=polygons=>polygons.reduce((sum,p)=>sum+Math.abs(p[0].slice(1).reduce((a,q,j)=>a+p[0][j][0]*q[1]-q[0]*p[0][j][1],0))/2,0);
const warsaw=[21.0122,52.2297];
for(let year=1944;year<=1953;year++){
 const marker=historicalDatedGapCenters(year).filter(x=>x.id==='historical-center-postwar-warsaw-source-gap');
 assert.equal(marker.length,year>=1945&&year<=1950?1:0);
 if(marker.length)assert.match(marker[0].description,/не входила в состав СССР/);
 assert.equal(state(year).drawable.filter(({record})=>record.sourceIndex===13134).length,year>=1951?1:0);
}
for(const year of [1951,1952]){
 const {record,geometry}=byIndex(year,13134);
 const soviet=byIndex(year,13124);
 assert.equal(record.name,year===1951?"Republic of Poland":"Polish People's Republic");
 assert.equal(record.datedGeography?.referenceYear,1953);
 assert.equal(record.geometryStatus,'candidate');
 assert.ok(soviet.record.boundaryAdjustment?.cuts.some(c=>c.cutGeometryId===record.geometryId));
 for(const city of [warsaw,[19.945,50.0647],[18.6466,54.352],[22.587,49.431]]){
  assert.ok(capitalInsideCountry(city,geometry));
  assert.ok(!capitalInsideCountry(city,soviet.geometry));
 }
 for(const city of [[20.4522,54.7104],[23.734,52.097],[24.0316,49.8429],[24.233,50.391]]){
  assert.ok(!capitalInsideCountry(city,geometry));
  assert.ok(capitalInsideCountry(city,soviet.geometry));
 }
 for(const {record:other,geometry:g} of state(year).drawable){
  if(other.id===record.id)continue;
  assert.ok(area(polygonClipping.intersection(parts(geometry),parts(g)))<1e-5,
   `Unexpected overlap in ${year}: ${other.name}`);
 }
}
const oman=byIndex(1946,12982);
for(let year=1947;year<=1955;year++){
 const {record:r,geometry:g}=byIndex(year,year<=1952?13047:13143);
 assert.equal(r.name,'Sultanate of Muscat and Oman');
 assert.equal(r.sourceName,'Qatar Protectorate');
 assert.equal(r.entityId,oman.record.entityId);
 assert.equal(r.geometryId,oman.record.geometryId);
 assert.ok(capitalInsideCountry([57.53,22.93],g));
 assert.ok(!capitalInsideCountry([51.532,25.285],g));
}
assert.equal(byIndex(1907,12029).record.name,'Principality of Bulgaria');
for(let year=1908;year<=1944;year++){
 const items=state(year).drawable.filter(({record:r})=>r.sourceName==='Principality of Bulgaria');
 assert.equal(items.length,1,`Bulgaria ${year}`);
 assert.equal(items[0].record.name,'Kingdom of Bulgaria');
}
assert.equal(byIndex(1947,13022).record.name,"People's Republic of Bulgaria");
console.log('Verified Polish and Soviet polygons (1951–1952), Warsaw warning dates, Oman identity (1947–1955), and Bulgaria title dates.');
