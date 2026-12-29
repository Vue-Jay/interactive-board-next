// Real pinned annual packs and production editorial/map functions; no geometry reconstruction.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {haitiChronologyWitness as witness,haitiChronologyCuts,haitiChronologyReview} from './atlas-haiti-chronology.mjs';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack,validateHistoricalManifest} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned pre-change annual atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-haiti-chronology-20261230.json',import.meta.url)));
const manifestOf=dir=>validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))));
const baseline=manifestOf(dir),output=process.argv[3],newManifest=output&&manifestOf(output);
for(const m of [baseline,newManifest].filter(Boolean))assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
assert.equal(baseline.source.sha256,evidence.source.sha256);
const pinned=evidence.sourceRecords,ids=pinned.map(r=>r.sourceIndex),target=r=>ids.includes(r.sourceIndex),rep=evidence.republicWitness;
const preserved=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','sourceRole','sourceComponents','sourceMemberOf'];
assert.deepEqual(witness.republicIdentity,rep.identity);assert.equal(sha256(JSON.stringify(rep.identity)),rep.entityId);
assert.deepEqual(witness.rows,pinned.map(r=>[r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId]));
const packFor=(d,m,y)=>{
 const b=m.blocks.find(x=>x.from<=y&&y<=x.to);assert.ok(b);const raw=fs.readFileSync(path.join(d,b.file));assert.equal(sha256(raw),b.sha256);return validateHistoricalPack(JSON.parse(raw),b);
};
// Confirm republic ID already exists on the actual 1936 source, including
// identical western geometry, not an invented successor polity or QID.
const laterPack=packFor(dir,baseline,rep.from),w=laterPack.records.find(r=>r.sourceIndex===rep.sourceIndex);
for(const k of ['sourceIndex','sourceName','sourceWikidata','geometryId','entityId'])assert.equal(w[k],rep[k]);
assert.equal(w.from,rep.from);assert.deepEqual(haitiChronologyCuts(w),[]);assert.equal(haitiChronologyReview(w,w.from,w.to),undefined);
if(newManifest)assert.deepEqual(packFor(output,newManifest,rep.from).records.find(r=>r.sourceIndex===rep.sourceIndex),w);
const packs=evidence.baselineBlocks.map(b=>{
 const m=baseline.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);
 const pack=packFor(dir,baseline,b.from);
 const records=pack.records.flatMap(record=>{
  if(!target(record))return [record];
  const row=pinned.find(r=>r.sourceIndex===record.sourceIndex);for(const k of Object.keys(row))assert.deepEqual(record[k],row[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);assert.equal(record.name,'Empire of Haiti');assert.equal(record.nameStatus,'candidate');assert.notEqual(record.entityId,rep.entityId);assert.deepEqual(record.components,[]);assert.deepEqual(record.memberOf,[]);
  const segments=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  // Every original annual state survives exactly once across segment boundaries.
  assert.equal(segments[0].from,record.from);assert.equal(segments.at(-1).to,record.to);for(let i=1;i<segments.length;i++)assert.equal(segments[i-1].to+1,segments[i].from);
  for(const s of segments){
   for(const k of preserved)assert.deepEqual(s[k],record[k],k);
   assert.strictEqual(pack.geometries[s.geometryId],pack.geometries[record.geometryId]);
   if(s.from===1805){assert.deepEqual(s,{...record,to:1805,id:s.id});continue;}
   const expected=evidence.intervals.find(i=>i.from<=s.from&&i.to>=s.to);assert.ok(expected);assert.equal(s.nameRu,expected.nameRu);assert.equal(s.nameStatus,'reviewed');assert.equal(s.entityId,expected.republicIdentity?rep.entityId:record.entityId);assert.ok(s.review.reasonRu.includes('остаётся кандидатом'));
   for(const url of s.review.sources)assert.ok(evidence.sources.some(x=>x.url===url),url);
  }
  for(const changed of [{sourceIndex:10631},{sourceFrom:record.from-1},{sourceTo:record.to+1},{sourceWikidata:'Q790'},{sourceName:'Republic of Haiti'},{geometryId:'0'.repeat(64)},{role:'composite'},{geometryStatus:'rejected'},{components:['something']},{memberOf:['something']}]){
   const wrong={...record,...changed};assert.deepEqual(haitiChronologyCuts(wrong),[]);assert.equal(haitiChronologyReview(wrong,record.from,record.to),undefined);for(const s of editorialSegments(wrong))assert.notEqual(s.entityId,rep.entityId);
  }
  return segments.filter(s=>s.from<=m.to&&s.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);
 assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);
 if(newManifest){
  const actual=packFor(output,newManifest,b.from);assert.deepEqual(actual.records.filter(target),candidate.records.filter(target));
  for(const r of actual.records.filter(target))assert.deepEqual(actual.geometries[r.geometryId],pack.geometries[r.geometryId]);
 }
 return {pack,candidate};
});
let corrected=0,republic=0,controls=0,ambiguousWholeIsland=0;
for(let y=1803;y<=1917;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&y<=x.pack.to);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);
 assert.deepEqual(after.records.filter(r=>!target(r)),before.records.filter(r=>!target(r)),`unrelated rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 const oldRows=before.records.filter(target),newRows=after.records.filter(target);
 if(y>=1806&&y<=1915){
  assert.equal(oldRows.length,1);assert.equal(newRows.length,1);assert.equal(before.records.filter(r=>r.entityId===rep.entityId).length,0);
  assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes(witness.name))),`links ${y}`);
  const newRow=newRows[0],expected=evidence.intervals.find(i=>i.from<=y&&y<=i.to),fc=historicalYearFeatureCollection(after),f=fc.features.find(f=>f.properties.historicalRevisionId===newRow.id),g=before.drawable.find(x=>x.record.id===oldRows[0].id).geometry;
  assert.ok(expected);assert.ok(f);assert.equal(f.properties.NAME,expected.nameRu);assert.equal(f.properties.ATLAS_HISTORICAL_LABEL,expected.nameRu);assert.equal(f.properties.historicalEntityId,expected.republicIdentity?rep.entityId:oldRows[0].entityId);assert.equal(f.properties.sourceWikidata,witness.qid);assert.equal(f.properties.geometryStatus,'candidate');assert.equal(f.properties.nameStatus,'reviewed');assert.strictEqual(f.geometry,g);assert.ok(capitalInsideCountry([-72.34,18.55],g));
  assert.equal(after.records.filter(r=>r.entityId===rep.entityId).length,expected.republicIdentity?1:0);
  const santoDomingoInside=capitalInsideCountry([-69.93,18.48],g);
  if(y>=1822&&y<=1845){assert.ok(santoDomingoInside);if(y>=1844){assert.equal(before.records.filter(r=>r.sourceName==='Dominican Republic').length,0);assert.ok(f.properties.NAME.includes('граница источника не уточнена'));assert.notEqual(f.properties.historicalEntityId,rep.entityId);ambiguousWholeIsland++;}}
  else assert.ok(!santoDomingoInside);
  if(y>=1846&&y<=1860){const domBefore=before.records.find(r=>r.sourceIndex===11424),domAfter=after.records.find(r=>r.sourceIndex===11424);assert.ok(domBefore);assert.deepEqual(domAfter,domBefore);assert.ok(capitalInsideCountry([-69.93,18.48],pack.geometries[domAfter.geometryId]));}
  corrected++;if(expected.republicIdentity)republic++;
 }else{
  if(y===1805){assert.equal(newRows.length,1);assert.equal(oldRows.length,1);const [a]=oldRows,[b]=newRows;assert.deepEqual({...a,from:0,to:0,id:''},{...b,from:0,to:0,id:''});}
  else{assert.deepEqual(oldRows,[]);assert.deepEqual(newRows,[]);}
  controls++;
 }
}
assert.equal(corrected,110);assert.equal(republic,84);assert.equal(controls,5);assert.equal(ambiguousWholeIsland,2);
console.log(`Haiti atlas: ${corrected} corrected annual regime labels; ${republic} existing Republic identity crosswalks, 2 explicitly unresolved whole-island outlines, ${controls} adjacent control years; 1936 witness and all geometry/other records preserved${newManifest?' (generated pack verification included)':''}.`);
