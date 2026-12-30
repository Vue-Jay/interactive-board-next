// Actual production editorial + annual map adapter against pinned seventh
// baseline packs. No full generation, geometry repair, or boundary claim.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {tunisiaAuthorityWitness,tunisiaAuthorityCuts,tunisiaAuthorityReview} from './atlas-tunisia-authority.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-tunisia-authority-20261230.json',import.meta.url)));const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(evidence.source.sha256,PINNED_SOURCE_SHA256);
const byId=new Map(evidence.records.map(r=>[r.id,r]));const indices=new Set(evidence.records.map(r=>r.sourceIndex));assert.deepEqual([...indices],[11990,13157]);assert.deepEqual(tunisiaAuthorityWitness.map(x=>x[0]),[...indices]);
const targetYears=new Map(evidence.targets.map(r=>[r.year,r]));const controls=new Map(evidence.controlYears.map(r=>[r.year,r]));const aggregate=new Map(evidence.aggregateCoverage.map(r=>[r.year,r]));assert.deepEqual([...targetYears.keys()],[1881,1882,1883,1884,1956,1957]);assert.deepEqual([...controls.keys()],[1879,1880,1958]);assert.equal(aggregate.size,71);
const invariant=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','geometryId','geometryStatus','role','entityId','components','memberOf','sourceSeshatId','sourceWikipedia'];
const omitSplit=r=>{const {id,from,to,...same}=r;return same;};
let corrected=0,controlCount=0,aggregateCount=0;const touched=new Set();
for(const pin of evidence.baselineBlocks){
 const m=manifest.blocks.find(x=>x.from===pin.from);assert.equal(m.file,pin.file);assert.equal(m.sha256,pin.sha256);const raw=fs.readFileSync(path.join(dir,pin.file));assert.equal(sha256(raw),pin.sha256);const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  const w=byId.get(record.id);if(!w)return [record];for(const k of Object.keys(w))assert.deepEqual(record[k],w[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);assert.equal(tunisiaAuthorityCuts(record).length,6);
  const split=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),record.sourceIndex===11990?[[1880,1880],[1881,1881],[1882,1882],[1883,1883],[1884,1884]]:[[1956,1956],[1957,1957]]);
  for(const r of split){for(const k of invariant)assert.deepEqual(r[k],record[k],k);assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);
   if(r.from===1880){assert.deepEqual(omitSplit(r),omitSplit(record));assert.equal(tunisiaAuthorityReview(record,1880,1880),undefined);}else{assert.equal(r.nameRu,targetYears.get(r.from).labelRu);assert.equal(r.nameStatus,'reviewed');assert.ok(r.review.reasonRu&&r.review.sources.length);}}
  for(const wrong of [{sourceIndex:record.sourceIndex+1},{sourceName:'Wrong'},{sourceWikidata:'Q0'},{geometryId:'0'.repeat(64)},{entityId:'0'.repeat(64)},{sourceFrom:record.sourceFrom-1},{sourceTo:record.sourceTo+1},{components:['linked']},{memberOf:['alias']},{role:'composite'},{geometryStatus:'verified'}]){
   assert.equal(tunisiaAuthorityReview({...record,...wrong},record.to,record.to),undefined);assert.deepEqual(tunisiaAuthorityCuts({...record,...wrong}),[]);}
  assert.equal(tunisiaAuthorityReview(record,record.from,record.to),undefined);
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 for(let y=m.from;y<=m.to;y++){
  const w=targetYears.get(y),c=controls.get(y),a=aggregate.get(y);if(!w&&!c&&!a)continue;
  const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);const other=r=>!indices.has(r.sourceIndex);
  assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
  if(a){assert.deepEqual(after.records,before.records,`aggregate unchanged ${y}`);assert.ok(!after.records.some(r=>r.sourceName.includes('Tunis')));assert.ok(a.tunisPointCoveredBy.length);for(const witness of a.tunisPointCoveredBy){const r=after.records.find(r=>r.id===witness.id);assert.ok(r);for(const k of Object.keys(witness))assert.equal(r[k],witness[k]);}if(y===1943)assert.deepEqual(a.tunisPointCoveredBy.map(x=>x.sourceIndex),[12902]);aggregateCount++;continue;}
  const p=w??c;const b=before.drawable.filter(r=>r.record.sourceIndex===p.sourceIndex),n=after.drawable.filter(r=>r.record.sourceIndex===p.sourceIndex);
  assert.equal(b.length,1);assert.equal(n.length,1);assert.equal(b[0].record.id,p.revisionId);assert.equal(n[0].record.entityId,p.entityId);assert.equal(n[0].record.geometryId,p.geometryId);assert.equal(after.records.filter(r=>r.entityId===p.entityId).length,1);assert.strictEqual(n[0].geometry,b[0].geometry);assert.deepEqual(p.positiveAreaOverlaps,[]);assert.equal(p.polygonComponents,1);
  if(w){const r=n[0].record;for(const k of invariant)assert.deepEqual(r[k],b[0].record[k],k);assert.equal(r.nameRu,w.labelRu);const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===r.id);assert.equal(f.properties.NAME,w.labelRu);assert.equal(f.properties.historicalRole,'polity');assert.equal(f.properties.historicalEntityId,p.entityId);assert.equal(f.properties.geometryStatus,'candidate');assert.strictEqual(f.geometry,b[0].geometry);touched.add(p.sourceIndex);corrected++;}
  else{if(y===1880)assert.deepEqual(omitSplit(n[0].record),omitSplit(b[0].record));else assert.deepEqual(n,b);controlCount++;}
 }
}
assert.equal(corrected,6);assert.equal(controlCount,3);assert.equal(aggregateCount,71);assert.equal(touched.size,2);
console.log('Tunisia actual editorial + map adapter: 6 dated authority changes / 2 pinned source rows / 3 separate-row controls / 71 aggregate-source controls (1943 wartime exception retained). Existing entity IDs, raw source fields, candidate polygons and relationships unchanged; no boundary reconstruction or annexation claim.');
