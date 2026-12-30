// Real archived annual packs, the production editorial and map adapter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {congoFreeStateWitness as witness,congoFreeStateCuts,congoFreeStateReview} from './atlas-congo-free-state.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack,validateHistoricalManifest} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned pre-change annual atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-congo-free-state-20261230.json',import.meta.url)));
const manifestOf=dir=>validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))));
const baseline=manifestOf(dir),output=process.argv[3],newManifest=output&&manifestOf(output);
for(const m of [baseline,newManifest].filter(Boolean))assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
assert.equal(baseline.source.sha256,evidence.source.sha256);
const pinned=evidence.sourceRecords,ids=pinned.map(r=>r.sourceIndex),target=r=>ids.includes(r.sourceIndex);
const preserved=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','sourceRole','sourceComponents','sourceMemberOf','entityId'];
assert.deepEqual(witness.rows,pinned.map(r=>[r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId]));
function packFor(d,m,y){const b=m.blocks.find(x=>x.from<=y&&y<=x.to);assert.ok(b);const raw=fs.readFileSync(path.join(d,b.file));assert.equal(sha256(raw),b.sha256);return validateHistoricalPack(JSON.parse(raw),b);}
const packs=evidence.baselineBlocks.map(b=>{
 const m=baseline.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);const pack=packFor(dir,baseline,b.from);
 const records=pack.records.flatMap(record=>{
  if(!target(record))return [record];
  const row=pinned.find(r=>r.sourceIndex===record.sourceIndex);for(const k of Object.keys(row))assert.deepEqual(record[k],row[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);assert.equal(record.name,witness.name);assert.equal(record.nameStatus,'candidate');assert.deepEqual(record.components,[]);assert.deepEqual(record.memberOf,[]);
  const segments=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(segments.map(r=>[r.from,r.to]),record.sourceIndex===12210?[[1900,1906],[1907,1907],[1908,1908],[1909,1910]]:[[record.from,record.to]]);
  for(const s of segments){
   for(const k of preserved)assert.deepEqual(s[k],record[k],k);assert.strictEqual(pack.geometries[s.geometryId],pack.geometries[record.geometryId]);
   if(s.from>=1909){assert.deepEqual(s,{...record,from:1909,id:s.id});continue;}
   const expected=evidence.intervals.find(i=>i.from<=s.from&&i.to>=s.to);assert.ok(expected);assert.equal(s.nameRu,expected.nameRu);assert.equal(s.nameStatus,'reviewed');assert.ok(s.review.reasonRu.includes('Исходный контур остаётся кандидатом'));
   for(const url of s.review.sources)assert.ok(evidence.sources.some(x=>x.url===url),url);
  }
  for(const changed of [{sourceIndex:12094},{sourceFrom:record.from-1},{sourceTo:record.to+1},{sourceWikidata:'Q974'},{sourceName:'Democratic Republic of the Congo'},{geometryId:'0'.repeat(64)},{role:'composite'},{geometryStatus:'rejected'},{components:['something']},{memberOf:['something']}]){
   const wrong={...record,...changed};assert.deepEqual(congoFreeStateCuts(wrong),[]);assert.equal(congoFreeStateReview(wrong,record.from,record.to),undefined);
   for(const s of editorialSegments(wrong))assert.notEqual(s.nameRu,evidence.intervals[0].nameRu);
  }
  return segments.filter(s=>s.from<=m.to&&s.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 if(newManifest){const actual=packFor(output,newManifest,b.from);assert.deepEqual(actual.records.filter(target),candidate.records.filter(target));for(const r of actual.records.filter(target))assert.deepEqual(actual.geometries[r.geometryId],pack.geometries[r.geometryId]);}
 return {pack,candidate};
});
let corrected=0,controls=0;
for(let y=1887;y<=1912;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&y<=x.pack.to);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);
 assert.deepEqual(after.records.filter(r=>!target(r)),before.records.filter(r=>!target(r)),`unrelated rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 const oldRows=before.records.filter(target),newRows=after.records.filter(target);
 if(y>=1890&&y<=1908){
  assert.equal(oldRows.length,1);assert.equal(newRows.length,1);
  assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes(witness.name))),`links ${y}`);
  const r=newRows[0],expected=evidence.intervals.find(i=>i.from<=y&&y<=i.to),fc=historicalYearFeatureCollection(after),f=fc.features.find(f=>f.properties.historicalRevisionId===r.id),g=before.drawable.find(x=>x.record.id===oldRows[0].id).geometry;
  assert.ok(expected);assert.ok(f);assert.equal(f.properties.NAME,expected.nameRu);assert.equal(f.properties.ATLAS_HISTORICAL_LABEL,expected.nameRu);assert.equal(f.properties.historicalEntityId,oldRows[0].entityId);assert.equal(f.properties.sourceWikidata,witness.qid);assert.equal(f.properties.geometryStatus,'candidate');assert.equal(f.properties.nameStatus,'reviewed');assert.strictEqual(f.geometry,g);assert.equal(after.records.filter(r=>r.entityId===oldRows[0].entityId).length,1);corrected++;
 }else{
  if(y===1909||y===1910){assert.equal(newRows.length,1);assert.equal(oldRows.length,1);const [a]=oldRows,[b]=newRows;assert.deepEqual({...a,from:0,to:0,id:''},{...b,from:0,to:0,id:''});}
  else{assert.deepEqual(oldRows,[]);assert.deepEqual(newRows,[]);}
  controls++;
 }
}
assert.equal(corrected,19);assert.equal(controls,7);
console.log(`Congo atlas: ${corrected} corrected EIC/Belgian legal status years, 4 pinned source rows, ${controls} controls; no geometry, source identity or map relationship changes${newManifest?' (generated pack verification included)':''}.`);
