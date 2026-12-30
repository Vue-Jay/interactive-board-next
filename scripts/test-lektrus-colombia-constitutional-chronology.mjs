// Real annual packs and production editorial/map model; do not reconstruct boundaries.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {colombiaChronologyWitness as witness,colombiaChronologyCuts,colombiaChronologyReview} from './atlas-colombia-constitutional-chronology.mjs';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack,validateHistoricalManifest} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned pre-change annual atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-colombia-constitutional-chronology-20261230.json',import.meta.url)));
const manifestOf=dir=>validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))));
const baseline=manifestOf(dir),output=process.argv[3],newManifest=output&&manifestOf(output);
for(const m of [baseline,newManifest].filter(Boolean))assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
assert.equal(baseline.source.sha256,evidence.source.sha256);
const pinned=evidence.sourceRecords,ids=pinned.map(r=>r.sourceIndex),target=r=>ids.includes(r.sourceIndex),controls=evidence.unchangedWitnessRecords.map(r=>r.sourceIndex),isOtherWitness=r=>controls.includes(r.sourceIndex);
const preserved=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','sourceRole','sourceComponents','sourceMemberOf'];
assert.deepEqual(witness.rows,pinned.map(r=>[r.sourceIndex,r.sourceName,r.sourceWikidata,r.sourceFrom,r.sourceTo]));
assert.deepEqual(pinned.map(r=>r.geometryId),pinned.map(()=>witness.geometryId));
function packFor(d,m,y){const b=m.blocks.find(x=>x.from<=y&&y<=x.to);assert.ok(b);const raw=fs.readFileSync(path.join(d,b.file));assert.equal(sha256(raw),b.sha256);return validateHistoricalPack(JSON.parse(raw),b);}
// Independently verify that both crosswalk IDs are real existing polity IDs,
// with identical underlying candidate geometry, not inferred modern identities.
for(const [key,proof] of Object.entries(evidence.identities)){
 assert.deepEqual(witness.identities[key],proof.identity);assert.equal(sha256(JSON.stringify(proof.identity)),proof.entityId);
 const pack=packFor(dir,baseline,proof.witnessYear),record=pack.records.find(r=>r.sourceIndex===proof.sourceIndex);
 assert.equal(record.entityId,proof.entityId);assert.equal(record.geometryId,witness.geometryId);assert.equal(record.sourceName,proof.identity[1]);assert.equal(record.sourceWikidata,proof.identity[2]);
}
const expectedFor=(y)=>evidence.intervals.find(i=>i.from<=y&&y<=i.to);
const packs=evidence.baselineBlocks.map(b=>{
 const m=baseline.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);const pack=packFor(dir,baseline,b.from);
 for(const row of pack.records.filter(isOtherWitness)){const old=evidence.unchangedWitnessRecords.find(x=>x.sourceIndex===row.sourceIndex);for(const k of Object.keys(old))assert.equal(row[k],old[k],k);}
 const records=pack.records.flatMap(record=>{
  if(!target(record))return [record];
  const row=pinned.find(r=>r.sourceIndex===record.sourceIndex);for(const k of Object.keys(row))assert.deepEqual(record[k],row[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);assert.equal(record.name,row.sourceName);assert.equal(record.nameStatus,'candidate');assert.deepEqual(record.components,[]);assert.deepEqual(record.memberOf,[]);
  const segments=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(segments.map(r=>[r.from,r.to]),({11605:[[1857,1857],[1858,1858]],11646:[[1859,1860],[1861,1861]],11708:[[1862,1862]],11792:[[1866,1885],[1886,1886],[1887,1902],[1903,1903],[1904,1904]]})[record.sourceIndex]);
  for(const s of segments){
   for(const k of preserved)assert.deepEqual(s[k],record[k],k);assert.strictEqual(pack.geometries[s.geometryId],pack.geometries[record.geometryId]);
   const exp=expectedFor(s.from);
   if(!exp){assert.deepEqual({...s,from:0,to:0,id:''},{...record,from:0,to:0,id:''});continue;}
   assert.ok(s.to<=exp.to);assert.equal(s.nameRu,exp.nameRu);assert.equal(s.nameStatus,'reviewed');assert.equal(s.entityId,exp.identity?evidence.identities[exp.identity].entityId:record.entityId);assert.ok(s.review.reasonRu.includes('кандидатный контур сохраняется'));
   for(const url of s.review.sources)assert.ok(evidence.sources.some(x=>x.url===url),url);
  }
  for(const changed of [{sourceIndex:11606},{sourceFrom:record.from-1},{sourceTo:record.to+1},{sourceWikidata:'Q000'},{sourceName:'another polity'},{geometryId:'0'.repeat(64)},{role:'composite'},{geometryStatus:'rejected'},{components:['something']},{memberOf:['something']}]){
   const wrong={...record,...changed};assert.deepEqual(colombiaChronologyCuts(wrong),[]);assert.equal(colombiaChronologyReview(wrong,record.from,record.to),undefined);
   for(const s of editorialSegments(wrong))assert.ok(!evidence.intervals.some(i=>i.nameRu===s.nameRu));
  }
  return segments.filter(s=>s.from<=m.to&&s.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 if(newManifest){const actual=packFor(output,newManifest,b.from);assert.deepEqual(actual.records.filter(target),candidate.records.filter(target));for(const r of actual.records.filter(target))assert.deepEqual(actual.geometries[r.geometryId],pack.geometries[r.geometryId]);assert.deepEqual(actual.records.filter(isOtherWitness),pack.records.filter(isOtherWitness));}
 return {pack,candidate};
});
const bogota=[-74.08,4.71],panama=[-79.52,8.98];let corrected=0,crosswalks=0,unchanged=0,unresolvedPanama=0;
for(let y=1857;y<=1906;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&y<=x.pack.to);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);
 assert.deepEqual(after.records.filter(r=>!target(r)),before.records.filter(r=>!target(r)),`unrelated rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 const oldRows=before.records.filter(target),newRows=after.records.filter(target),expected=expectedFor(y);
 if(expected){
  assert.equal(oldRows.length,1);assert.equal(newRows.length,1);assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>pinned.some(row=>n.includes(row.sourceName)))),`links ${y}`);
  const r=newRows[0],fc=historicalYearFeatureCollection(after),f=fc.features.find(f=>f.properties.historicalRevisionId===r.id),g=before.drawable.find(x=>x.record.id===oldRows[0].id).geometry;
  const wanted=expected.identity?evidence.identities[expected.identity].entityId:oldRows[0].entityId;
  assert.ok(f);assert.equal(f.properties.NAME,expected.nameRu);assert.equal(f.properties.ATLAS_HISTORICAL_LABEL,expected.nameRu);assert.equal(f.properties.historicalEntityId,wanted);assert.equal(f.properties.sourceWikidata,oldRows[0].sourceWikidata);assert.equal(f.properties.geometryStatus,'candidate');assert.equal(f.properties.nameStatus,'reviewed');assert.strictEqual(f.geometry,g);assert.ok(capitalInsideCountry(bogota,g));assert.ok(capitalInsideCountry(panama,g));
  assert.equal(after.records.filter(r=>r.entityId===wanted).length,1);if(expected.identity){assert.notEqual(wanted,oldRows[0].entityId);assert.equal(before.records.filter(r=>r.entityId===wanted).length,0);crosswalks++;}
  if(y===1903||y===1904){assert.equal(before.records.filter(r=>r.sourceName==='Republic of Panama').length,0);assert.ok(f.properties.NAME.includes('Колумбия и Панама'));unresolvedPanama++;}
  corrected++;
 }else{
  assert.equal(newRows.length,oldRows.length);for(let i=0;i<newRows.length;i++){assert.deepEqual({...newRows[i],from:0,to:0,id:''},{...oldRows[i],from:0,to:0,id:''});}
  if(y===1905||y===1906){const c=after.records.find(r=>r.sourceIndex===12251),p=after.records.find(r=>r.sourceIndex===12258);assert.ok(c&&p);assert.ok(capitalInsideCountry(bogota,pack.geometries[c.geometryId]));assert.ok(!capitalInsideCountry(panama,pack.geometries[c.geometryId]));assert.ok(!capitalInsideCountry(bogota,pack.geometries[p.geometryId]));assert.ok(capitalInsideCountry(panama,pack.geometries[p.geometryId]));}
  unchanged++;
 }
}
assert.equal(corrected,26);assert.equal(crosswalks,22);assert.equal(unchanged,24);assert.equal(unresolvedPanama,2);
console.log(`Colombia atlas: ${corrected} constitutional/status corrections, ${crosswalks} existing identity crosswalks, ${unresolvedPanama} unresolved Colombia/Panama annual outlines, ${unchanged} unchanged control years; exact geometry and source/relationship data preserved${newManifest?' (generated pack verification included)':''}.`);
