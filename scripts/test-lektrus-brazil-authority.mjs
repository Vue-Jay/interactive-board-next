// Actual production editorial and annual map adapter on four pinned packs.
// This reviews political form and entity continuity, not historical borders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,brazilConstitutionWitness,brazilAuthorityAt,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-brazil-authority-20261230.json',import.meta.url)));const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(manifest.source.sha256,evidence.source.sha256);
const ids=new Map(evidence.records.map(r=>[r.previousRevisionId,r])),indices=new Set(evidence.records.map(r=>r.sourceIndex));assert.deepEqual([...indices],[12725,12759,12967]);assert.deepEqual(brazilConstitutionWitness.rows.map(r=>r[0]),[...indices]);
const fields=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','geometryId','geometryStatus','role'];
const identity=sha256(JSON.stringify(['source-polity','Brazilian Republic','Q155']));assert.equal(identity,evidence.stateEntityId);assert.ok(evidence.neighborWitnesses.every(r=>r.entityId===identity));
const packs=evidence.baselineBlocks.map(b=>{
 const m=manifest.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  const w=ids.get(record.id);if(!w)return [record];for(const k of [...fields,'entityId'])assert.equal(record[k],w[k],k);assert.notEqual(record.entityId,identity);assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);
  const split=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),w.ranges.map(r=>[r.from,r.to]));
  for(const [i,r] of split.entries()){
   for(const k of fields)assert.equal(r[k],w[k],k);assert.equal(r.entityId,identity);assert.deepEqual(r.components,record.components);assert.deepEqual(r.memberOf,record.memberOf);assert.equal(r.sourceRole,record.sourceRole);assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);assert.equal(r.nameRu,w.ranges[i].labelRu);assert.equal(r.nameStatus,'reviewed');assert.ok(r.review.reasonRu&&r.review.sources.length);
  }
  for(const wrong of [{sourceIndex:12724},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q154'},{sourceFrom:record.sourceFrom-1}]){assert.equal(brazilAuthorityAt({...record,...wrong},record.from,record.from),null);}
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);return {pack,candidate};
});
let corrected=0,unchanged=0;const touched=new Set(),annual=new Map();
for(let y=1930;y<=1947;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&x.pack.to>=y);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);const other=r=>!indices.has(r.sourceIndex);
 assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 const a=before.drawable.filter(r=>r.record.sourceWikidata==='Q155'),b=after.drawable.filter(r=>r.record.sourceWikidata==='Q155');assert.equal(a.length,1);assert.equal(b.length,1);assert.equal(b[0].record.entityId,identity);assert.equal(after.records.filter(r=>r.entityId===identity).length,1);annual.set(y,b[0]);
 if(y>=1932&&y<=1945){
  assert.ok(indices.has(a[0].record.sourceIndex));assert.notEqual(a[0].record.entityId,identity);assert.equal(before.records.filter(r=>r.entityId===identity).length,0);
  assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes('Unitary State of Brazil'))),'Linked Unitary source reference needs separate review');
  const w=evidence.records.find(r=>r.sourceIndex===a[0].record.sourceIndex),label=w.ranges.find(r=>r.from<=y&&y<=r.to).labelRu,record=b[0].record;
  for(const k of fields)assert.equal(record[k],a[0].record[k],k);
  const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===record.id);assert.equal(f.properties.NAME,label);assert.equal(f.properties.historicalEntityId,identity);assert.equal(f.properties.historicalRole,'polity');assert.equal(f.properties.geometryStatus,'candidate');assert.equal(f.properties.sourceWikidata,'Q155');assert.strictEqual(f.geometry,a[0].geometry);touched.add(record.sourceIndex);corrected++;
 }else{assert.deepEqual(a,b);assert.ok(evidence.neighborWitnesses.some(r=>r.revisionId===a[0].record.id));unchanged++;}
}
assert.equal(corrected,14);assert.equal(unchanged,4);assert.equal(touched.size,3);
for(const [a,b] of [[1931,1932],[1945,1946]]){assert.equal(annual.get(a).record.geometryId,annual.get(b).record.geometryId);assert.deepEqual(annual.get(a).geometry,annual.get(b).geometry);}
console.log('Brazil actual editorial + map adapter: 14 dated political-form corrections / 3 exact source rows / 4 unchanged control years. Same existing state entity throughout 1930–47, two false transitions removed, event dates and formal/factual distinction retained; geography, other records, gaps and conflicts unchanged.');
