// Run exactly the production editorial and annual map adapter against three
// immutable baseline packs; no external fetch, full build or geometry edit.
// node scripts/test-lektrus-cambodia-chronology.mjs BASELINE_ATLAS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,historicalTitleCorrections,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-cambodia-chronology-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(manifest.source.sha256,evidence.source.sha256);
const source="People's Republic of Kampuchea",qid='Q867778';
const expected=new Map(evidence.records.map(r=>[r.previousRevisionId,r]));const indices=new Set(evidence.records.map(r=>r.sourceIndex));
assert.deepEqual([...indices],[13402,13523]);
const rules=historicalTitleCorrections.filter(r=>r[0]===source&&r[1]===qid);
assert.deepEqual(rules.map(r=>r.slice(2,4)),[[1989,1990],[1991,1992],[1993,1995]]);
const packs=evidence.baselineBlocks.map(b=>{
 const m=manifest.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);
 const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);
 const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  const w=expected.get(record.id);if(!w)return [record];
  const fields=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','entityId','geometryId','geometryStatus','role'];
  for(const k of fields)assert.equal(record[k],w[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);
  const split=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),w.ranges.map(r=>[r.from,r.to]));
  for(const [i,r] of split.entries()){
   for(const k of fields)assert.equal(r[k],w[k],k);
   assert.deepEqual(r.components,record.components);assert.deepEqual(r.memberOf,record.memberOf);
   if(w.ranges[i].labelRu!==null){assert.equal(r.nameRu,w.ranges[i].labelRu);assert.equal(r.nameStatus,'reviewed');assert.ok(r.review.reasonRu&&r.review.sources.length);}
   else{assert.equal(r.name,record.name);assert.equal(r.nameStatus,record.nameStatus);assert.equal(r.nameRu,record.nameRu);}
   assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);
  }
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);
 assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 return {pack,candidate};
});
let changed=0,unchanged=0;const touched=new Set();
for(let y=1978;y<=1997;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&x.pack.to>=y);
 const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);
 const other=r=>!indices.has(r.sourceIndex);
 assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);
 assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);
 const old=before.records.filter(r=>r.sourceName===source&&r.sourceWikidata===qid&&r.role==='polity');
 const updated=after.records.filter(r=>r.sourceName===source&&r.sourceWikidata===qid&&r.role==='polity');
 assert.equal(old.length,updated.length);assert.equal(old.length,y>=1979&&y<=1995?1:0);
 const a=old[0],b=updated[0];
 if(y>=1989&&y<=1995){
  assert.ok(a&&b&&indices.has(a.sourceIndex));
  assert.equal(a.sourceIndex,b.sourceIndex);assert.equal(a.entityId,b.entityId);assert.equal(a.geometryId,b.geometryId);assert.equal(b.geometryStatus,'candidate');
  assert.notEqual(a.name,b.name);
  const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===b.id);
  const display=y<=1990?'Государство Камбоджа (правительство; исходный контур)':y<=1992?'Государство Камбоджа (переходное урегулирование; исходный контур)':'Королевство Камбоджа';
  assert.equal(f.properties.NAME,display,`map label ${y}`);assert.strictEqual(f.geometry,pack.geometries[a.geometryId]);
  changed++;touched.add(b.sourceIndex);
 }else{
  assert.equal(a?.name,b?.name);assert.equal(a?.nameRu,b?.nameRu);assert.equal(a?.nameStatus,b?.nameStatus);assert.equal(a?.geometryId,b?.geometryId);
  unchanged++;
 }
}
assert.equal(changed,7);assert.equal(touched.size,2);assert.equal(unchanged,13);
console.log('Cambodia actual editorial + map adapter: 7 corrected annual labels / 2 exact source rows / 13 unchanged years; geography, identities, other layers, gaps and territorial issues unchanged.');
