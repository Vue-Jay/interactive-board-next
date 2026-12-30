// Actual production editorial + annual map adapter, pinned eighth baseline.
// This reviews independent-state names and governments, not changing borders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {burmaAuthorityWitness,burmaAuthorityIntervals,burmaAuthorityCuts,burmaAuthorityReview} from './atlas-burma-authority.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-burma-authority-20261230.json',import.meta.url)));const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(evidence.source.sha256,PINNED_SOURCE_SHA256);
const byId=new Map(evidence.records.map(r=>[r.id,r])),indices=new Set(evidence.records.map(r=>r.sourceIndex));assert.deepEqual([...indices],[13076,13449]);assert.deepEqual(burmaAuthorityWitness.rows.map(r=>r[0]),[...indices]);
const identity=sha256(JSON.stringify(burmaAuthorityWitness.identity));assert.equal(identity,evidence.stateEntityId);assert.equal(burmaAuthorityWitness.previousIdentity,evidence.oldSourceEntityId);
const targetYears=new Map(evidence.targets.map(r=>[r.year,r]));const controls=new Map(evidence.controlYears.map(r=>[r.year,r]));const pre=new Map(evidence.preIndependenceControls.map(r=>[r.year,r]));assert.deepEqual([...targetYears.keys()],Array.from({length:42},(_,i)=>1948+i));assert.deepEqual([...controls.keys()],[1990,1991]);assert.deepEqual([...pre.keys()],[1946,1947]);
assert.deepEqual(evidence.geometrySamples.map(x=>x.year),[1948,1962,1974,1986,1987,1988,1989,1990,1991]);assert.ok(evidence.geometrySamples.every(x=>x.polygonComponents===4&&x.rangoonPointCovered&&x.positiveAreaOverlaps.length===0));
const invariant=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','sourceSeshatId','sourceWikipedia'];
let corrected=0,controlCount=0,preCount=0;const touched=new Set(),annual=new Map();
for(const pin of evidence.baselineBlocks){
 const m=manifest.blocks.find(x=>x.from===pin.from);assert.equal(m.file,pin.file);assert.equal(m.sha256,pin.sha256);const raw=fs.readFileSync(path.join(dir,pin.file));assert.equal(sha256(raw),pin.sha256);const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  const w=byId.get(record.id);if(!w)return [record];for(const k of Object.keys(w).filter(k=>k!=='ranges'))assert.deepEqual(record[k],w[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);assert.ok(burmaAuthorityCuts(record).length);
  const split=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),w.ranges.map(r=>[r.from,r.to]));
  for(const [i,r] of split.entries()){for(const k of invariant)assert.deepEqual(r[k],record[k],k);assert.equal(r.entityId,identity);assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);assert.equal(r.nameRu,w.ranges[i].labelRu);assert.equal(r.nameStatus,'reviewed');assert.ok(r.review.reasonRu&&r.review.sources.length);}
  for(const wrong of [{sourceIndex:record.sourceIndex-1},{sourceName:'Union of Myanmar'},{sourceWikidata:'Q0'},{geometryId:'0'.repeat(64)},{entityId:identity},{sourceFrom:record.sourceFrom-1},{sourceTo:record.sourceTo+1},{components:['linked']},{memberOf:['alias']},{role:'composite'},{geometryStatus:'verified'}]){
   assert.equal(burmaAuthorityReview({...record,...wrong},record.to,record.to),undefined);assert.deepEqual(burmaAuthorityCuts({...record,...wrong}),[]);}
  assert.equal(burmaAuthorityReview(record,record.from,record.to),undefined);
  // Same old name/QID before independence is not in this modern-state fix.
  assert.equal(burmaAuthorityReview({...record,sourceIndex:11650,sourceFrom:1859,sourceTo:1884,from:1859,to:1884},1884,1884),undefined);
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 for(let y=m.from;y<=m.to;y++){
  const w=targetYears.get(y),c=controls.get(y),a=pre.get(y);if(!w&&!c&&!a)continue;
  const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);const other=r=>!indices.has(r.sourceIndex);
  assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
  if(a){assert.deepEqual(after.records,before.records,`pre-independence unchanged ${y}`);assert.ok(!after.records.some(r=>r.sourceWikidata==='Q836'));assert.equal(a.rangoonPointSourceWitnesses.length,2);for(const witness of a.rangoonPointSourceWitnesses){const r=after.records.find(r=>r.id===witness.id);assert.ok(r);for(const k of Object.keys(witness))assert.equal(r[k],witness[k]);}preCount++;continue;}
  const p=w??c;const b=before.drawable.filter(r=>r.record.sourceWikidata==='Q836'),n=after.drawable.filter(r=>r.record.sourceWikidata==='Q836');
  assert.equal(b.length,1);assert.equal(n.length,1);assert.equal(b[0].record.id,p.revisionId);assert.equal(b[0].record.entityId,p.entityId);assert.equal(n[0].record.entityId,identity);assert.equal(n[0].record.geometryId,p.geometryId);assert.equal(after.records.filter(r=>r.entityId===identity).length,1);assert.strictEqual(n[0].geometry,b[0].geometry);annual.set(y,n[0]);
  if(w){assert.equal(before.records.filter(r=>r.entityId===identity).length,0);assert.ok(!before.records.some(r=>[...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>/Burma|Myanmar/.test(n))));const r=n[0].record;for(const k of invariant)assert.deepEqual(r[k],b[0].record[k],k);assert.equal(r.nameRu,w.labelRu);const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===r.id);assert.equal(f.properties.NAME,w.labelRu);assert.equal(f.properties.historicalRole,'polity');assert.equal(f.properties.historicalEntityId,identity);assert.equal(f.properties.geometryStatus,'candidate');assert.strictEqual(f.geometry,b[0].geometry);touched.add(p.sourceIndex);corrected++;}
  else{assert.deepEqual(n,b);assert.equal(p.sourceIndex,burmaAuthorityWitness.successor);controlCount++;}
 }
}
assert.equal(corrected,42);assert.equal(controlCount,2);assert.equal(preCount,2);assert.equal(touched.size,2);
assert.equal(annual.get(1989).record.geometryId,annual.get(1990).record.geometryId);assert.deepEqual(annual.get(1989).geometry,annual.get(1990).geometry);
assert.notEqual(annual.get(1986).record.geometryId,annual.get(1987).record.geometryId);assert.equal(annual.get(1986).record.entityId,annual.get(1987).record.entityId);
console.log('Burma actual editorial + map adapter: 42 dated political-status corrections / 2 exact source rows / 2 successor + 2 preindependence controls. Same existing modern Q836 entity through 1989–90; candidate geometries, raw source fields, other records, relationships and conflict layers unchanged.');
