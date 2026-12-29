// Test the actual editorial rule against the exact two baseline period packs.
// This does NOT generate the entire atlas or authenticate territorial geometry.
// node scripts/test-lektrus-novgorod-chronology.mjs BASELINE_ATLAS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,historicalTitleCorrections,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const [dir,updatedDir]=process.argv.slice(2);
assert.ok(dir,'Pass the exact baseline atlas directory at 88b052a');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-novgorod-chronology-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);
assert.equal(manifest.source.sha256,evidence.source.sha256);
const oldById=new Map(evidence.records.map(r=>[r.previousRevisionId,r]));
const expectedIndices=new Set(evidence.records.map(r=>r.sourceIndex));
assert.equal(oldById.size,4);assert.equal(expectedIndices.size,4);
const rules=historicalTitleCorrections.filter(r=>r[0]==='Novgorod Republic'&&r[1]==='Q151536');
assert.deepEqual(rules.map(r=>r.slice(2,4)),[[1056,1135],[1136,1136]]);
const unpack=[];
for(const baseline of evidence.baselineBlocks){
 const block=manifest.blocks.find(b=>b.from===baseline.from&&b.to===baseline.to);
 assert.ok(block);assert.equal(block.file,baseline.file);assert.equal(block.sha256,baseline.sha256);
 const raw=fs.readFileSync(path.join(dir,block.file));
 assert.equal(sha256(raw),block.sha256);
 const pack=validateHistoricalPack(JSON.parse(raw),block);
 const records=pack.records.flatMap(record=>{
   if(!oldById.has(record.id))return [record];
   const witness=oldById.get(record.id);
   for(const k of ['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','entityId','geometryId','geometryStatus','role'])
    assert.equal(record[k],witness[k],k);
   assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);
   // Original source name and geometry are preserved. Call the production
   // editorial path, then use the builder's exact revision ID formula.
   const segments=editorialSegments(record);
   const replaced=segments.map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
   assert.deepEqual(replaced.map(r=>[r.from,r.to]),witness.ranges.map(r=>[r.from,r.to]));
   for(const [i,r] of replaced.entries()){
     for(const k of ['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','entityId','geometryId','geometryStatus','role'])
       assert.equal(r[k],witness[k],k);
     assert.deepEqual(r.components,record.components);assert.deepEqual(r.memberOf,record.memberOf);
     assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);
     if(witness.ranges[i].nameReview==='candidate-label-clarification'){
       assert.equal(r.nameRu,witness.ranges[i].labelRu);assert.equal(r.nameStatus,'reviewed');
       assert.ok(r.review.reasonRu&&r.review.sources.length);
     }else{
       assert.equal(r.name,record.name);assert.equal(r.nameRu,record.nameRu);assert.equal(r.nameStatus,record.nameStatus);
     }
   }
   return replaced;
 });
 const candidate=validateHistoricalPack({...pack,records},block);
 assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 unpack.push({pack,candidate});
}
const touched=new Set();let changed=0,unchanged=0;
const updatedManifest=updatedDir?JSON.parse(fs.readFileSync(path.join(updatedDir,'manifest.json'))):null;
if(updatedManifest)assert.equal(updatedManifest.source.sha256,PINNED_SOURCE_SHA256);
let updatedBlockFile,updatedPack;
function generatedState(year){
 const b=updatedManifest.blocks.find(b=>b.from<=year&&b.to>=year);
 assert.ok(b);
 if(b.file!==updatedBlockFile){
  const raw=fs.readFileSync(path.join(updatedDir,b.file));
  assert.equal(sha256(raw),b.sha256);
  updatedPack=validateHistoricalPack(JSON.parse(raw),b);updatedBlockFile=b.file;
 }
 return historicalYearState(updatedPack,year);
}
for(let year=1055;year<=1140;year++){
 const {pack,candidate}=unpack.find(x=>x.pack.from<=year&&x.pack.to>=year);
 const before=historicalYearState(pack,year),after=historicalYearState(candidate,year);
 if(updatedManifest){
  const generated=generatedState(year),byId=records=>[...records].sort((a,b)=>a.id.localeCompare(b.id));
  assert.deepEqual(byId(generated.records),byId(after.records),'Generated record state '+year);
  assert.deepEqual(generated.coverageGaps,after.coverageGaps);
  assert.deepEqual(generated.territorialIssues,after.territorialIssues);
 }
 // No other actor/layer, geometry, territorial gap or conflict is edited.
 const other=r=>!expectedIndices.has(r.sourceIndex);
 assert.deepEqual(after.records.filter(other),before.records.filter(other),String(year));
 assert.deepEqual(after.coverageGaps,before.coverageGaps);
 assert.deepEqual(after.territorialIssues,before.territorialIssues);
 assert.equal(after.drawable.length,before.drawable.length);
 for(const r of before.records){
   if(year>=1056&&year<=1136){
     assert.ok(!r.components.includes('Novgorod Republic')&&!r.memberOf.includes('Novgorod Republic'),
       'A linked composite or relationship requires separate evidence');
   }
 }
 const old=before.records.find(r=>r.sourceName==='Novgorod Republic'),record=after.records.find(r=>r.sourceName==='Novgorod Republic');
 if(year>=1056&&year<=1136){
   const matched=before.records.filter(r=>r.role==='polity'&&r.sourceName==='Novgorod Republic'&&r.sourceWikidata==='Q151536');
   assert.equal(matched.length,1,`exact sole source row for ${year}`);
   assert.ok(expectedIndices.has(matched[0].sourceIndex));
   assert.ok(old&&record);assert.equal(old.sourceIndex,record.sourceIndex);assert.equal(old.geometryId,record.geometryId);
   assert.equal(old.entityId,record.entityId);
   assert.equal(record.geometryStatus,'candidate');assert.notEqual(record.name,old.name);
   const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===record.id);
   assert.equal(f.properties.NAME,year===1136?'Новгородская земля (смена князя в 1136 г.)':'Новгородская земля (становление республиканского строя)');
   assert.strictEqual(f.geometry,pack.geometries[old.geometryId]);
   changed++;touched.add(record.sourceIndex);
 }else{
   assert.equal(record?.name,old?.name);assert.equal(record?.nameRu,old?.nameRu);
   assert.equal(record?.geometryId,old?.geometryId);unchanged++;
 }
}
assert.equal(changed,81);assert.equal(touched.size,4);assert.equal(unchanged,5);
console.log('Novgorod 1056–1136: actual editorial transformation + map adapter on 2 pinned packs; 81 annual labels, 4 source rows, 5 unchanged boundary years; geometry/source identities/other records/territorial gaps unchanged.');
