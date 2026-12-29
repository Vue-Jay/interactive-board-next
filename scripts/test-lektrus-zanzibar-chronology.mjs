// Exercise the real editorial transform and map adapter on immutable annual packs.
// An optional generated candidate verifies the same expected records, without
// requiring unrelated concurrent atlas fixes to match the old byte manifest.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {zanzibarChronologyWitness as witness,zanzibarChronologyCuts,zanzibarChronologyReview} from './atlas-zanzibar-chronology.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack,validateHistoricalManifest} from '../src/lektrusHistoricalTimeline.ts';
const baselineDir=process.argv[2];assert.ok(baselineDir,'provide pinned pre-change annual atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-zanzibar-chronology-20261230.json',import.meta.url)));
const manifestOf=dir=>validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))));
const baseline=manifestOf(baselineDir),candidateDir=process.argv[3],candidateManifest=candidateDir&&manifestOf(candidateDir);
for(const m of [baseline,candidateManifest].filter(Boolean))assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
assert.equal(baseline.source.sha256,evidence.source.sha256);
const old=evidence.sourceRecords,ids=old.rows.map(r=>r.index),isTarget=r=>ids.includes(r.sourceIndex);
const sourceFields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','sourceRole','sourceComponents','sourceMemberOf'];
assert.equal(sha256(JSON.stringify(witness.identity)),old.reviewedEntityId);
assert.notEqual(old.reviewedEntityId,old.previousEntityId);
assert.deepEqual(witness.rows,old.rows.map(r=>[r.index,r.from,r.to]));
const packFor=(dir,m,y)=>{
 const b=m.blocks.find(b=>b.from<=y&&y<=b.to);assert.ok(b);
 const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);
 return validateHistoricalPack(JSON.parse(raw),b);
};
// Actual 1963 source identity, not a new unrelated polity; 1964+ already rejected.
const laterPack=packFor(baselineDir,baseline,1963),later=laterPack.records.filter(r=>r.sourceIndex===13271);
assert.equal(later.length,2);assert.equal(later.find(r=>r.from===1963).entityId,old.reviewedEntityId);
assert.equal(later.find(r=>r.from===1964).geometryStatus,'rejected');
for(const r of later){assert.deepEqual(zanzibarChronologyCuts(r),[]);assert.equal(zanzibarChronologyReview(r,r.from,r.to),undefined);}
if(candidateManifest)assert.deepEqual(packFor(candidateDir,candidateManifest,1963).records.filter(r=>r.sourceIndex===13271),later);
const packed=evidence.baselineBlocks.map(b=>{
 const m=baseline.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);
 const pack=packFor(baselineDir,baseline,b.from);
 const records=pack.records.flatMap(record=>{
  if(!isTarget(record))return [record];
  const row=old.rows.find(r=>r.index===record.sourceIndex);assert.equal(record.id,row.revision);
  assert.deepEqual([record.from,record.to,record.sourceFrom,record.sourceTo],[row.from,row.to,row.from,row.to]);
  assert.equal(record.entityId,old.previousEntityId);assert.equal(record.name,old.sourceName);assert.equal(record.nameStatus,'candidate');
  assert.deepEqual([record.sourceName,record.sourceWikidata,record.role,record.geometryId,record.geometryStatus],[old.sourceName,old.sourceWikidata,old.role,old.geometryId,old.geometryStatus]);
  assert.deepEqual(record.components,[]);assert.deepEqual(record.memberOf,[]);
  const segments=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(segments.map(r=>[r.from,r.to]),record.sourceIndex===11580?[[1856,1860],[1861,1861],[1862,1884]]:[[1885,1885],[1886,1887],[1888,1889]]);
  for(const r of segments){
   for(const k of sourceFields)assert.deepEqual(r[k],record[k],k);
   assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);
   assert.equal(r.nameStatus,'reviewed');assert.equal(r.entityId,old.reviewedEntityId);
   assert.ok(r.review.reasonRu.includes('остаётся кандидатом'));assert.ok(r.review.reasonRu.length>100);
   for(const s of r.review.sources)assert.ok(evidence.sources.some(x=>x.url===s),s);
  }
  // A similar name or an unverified/linked source row must not trigger the crosswalk.
  for(const change of [{sourceIndex:11579},{sourceWikidata:'Q157904'},{sourceFrom:row.from-1},{sourceTo:row.to+1},{geometryId:'0'.repeat(64)},{sourceName:'Sultanate of Zanzibar'},{role:'composite'},{geometryStatus:'rejected'},{components:['elsewhere']},{memberOf:['elsewhere']}]){
   const wrong={...record,...change};assert.deepEqual(zanzibarChronologyCuts(wrong),[]);assert.equal(zanzibarChronologyReview(wrong,record.from,record.to),undefined);
   for(const r of editorialSegments(wrong))assert.notEqual(r.entityId,old.reviewedEntityId);
  }
  return segments.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);
 assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 if(candidateManifest){
  const actual=packFor(candidateDir,candidateManifest,b.from);
  assert.deepEqual(actual.records.filter(isTarget),candidate.records.filter(isTarget),`actual generated ${b.from}`);
  assert.deepEqual(actual.geometries[old.geometryId],pack.geometries[old.geometryId]);
 }
 return {pack,candidate};
});
let corrected=0,controls=0;
for(let y=1853;y<=1893;y++){
 const {pack,candidate}=packed.find(x=>x.pack.from<=y&&y<=x.pack.to);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);
 assert.deepEqual(after.records.filter(r=>!isTarget(r)),before.records.filter(r=>!isTarget(r)),`unrelated rows ${y}`);
 assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);
 assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 const oldRows=before.records.filter(isTarget),newRows=after.records.filter(isTarget);
 if(y>=1856&&y<=1889){
  assert.equal(oldRows.length,1);assert.equal(newRows.length,1);
  assert.equal(before.records.filter(r=>r.entityId===old.reviewedEntityId).length,0);
  assert.equal(after.records.filter(r=>r.entityId===old.reviewedEntityId).length,1);
  assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes(old.sourceName))),`links ${y}`);
  const row=newRows[0],expected=evidence.intervals.find(i=>i.from<=y&&y<=i.to),fc=historicalYearFeatureCollection(after),f=fc.features.find(f=>f.properties.historicalRevisionId===row.id);
  assert.ok(expected);assert.ok(f);assert.equal(f.properties.NAME,expected.nameRu);assert.equal(f.properties.ATLAS_HISTORICAL_LABEL,expected.nameRu);assert.equal(f.properties.historicalEntityId,old.reviewedEntityId);assert.equal(f.properties.sourceWikidata,old.sourceWikidata);assert.equal(f.properties.nameStatus,'reviewed');assert.equal(f.properties.geometryStatus,'candidate');
  const prev=before.drawable.find(x=>x.record.id===oldRows[0].id);assert.ok(prev);assert.strictEqual(f.geometry,prev.geometry);assert.equal(f.geometry.type,'MultiPolygon');assert.equal(f.geometry.coordinates.length,4);corrected++;
 }else{assert.deepEqual(oldRows,[]);assert.deepEqual(newRows,[]);controls++;}
}
assert.equal(corrected,34);assert.equal(controls,7);
console.log(`Zanzibar atlas: ${corrected} corrected annual labels + Sultanate identity on 2 exact source rows; ${controls} adjacent control years; 1963/1964 successor handling checked; no geometry or relationship changes${candidateManifest?' (generated pack verification included)':''}.`);
