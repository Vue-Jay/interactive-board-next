// Actual production editorial and existing 1979/1980 transition helper;
// three immutable baseline period packs, no full generation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import polygonClipping from 'polygon-clipping';
import {editorialSegments,rhodesiaAuthorityWitness,rhodesiaAuthorityAt,rhodesia1979Editorial,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-rhodesia-authority-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(manifest.source.sha256,evidence.source.sha256);
const ids=new Map(evidence.records.map(r=>[r.previousRevisionId,r])),indices=new Set(evidence.records.map(r=>r.sourceIndex));assert.deepEqual([...indices],[13289,13379,13405]);assert.deepEqual(rhodesiaAuthorityWitness.map(w=>w.index),[...indices]);
const fields=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','entityId','geometryId','geometryStatus','role'];
const packs=evidence.baselineBlocks.map(b=>{
 const m=manifest.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  const w=ids.get(record.id);if(!w)return [record];for(const k of fields)assert.equal(record[k],w[k],k);
  // 1979 uses its existing special builder branch; verify its exact shared
  // helper as called from normalizeHistoricalSource, without changing 1980–82.
  const split=(w.sourceIndex===13405?[rhodesia1979Editorial({...record,to:record.sourceTo})]:editorialSegments(record)).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),w.ranges.map(r=>[r.from,r.to]));
  for(const [i,r] of split.entries()){
   for(const k of fields)assert.equal(r[k],w[k],k);assert.deepEqual(r.components,record.components);assert.deepEqual(r.memberOf,record.memberOf);assert.equal(r.sourceRole,record.sourceRole);assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);
   assert.equal(r.nameRu,w.ranges[i].labelRu);assert.equal(r.nameStatus,'reviewed');assert.ok(r.review.reasonRu&&r.review.sources.length>=2);
  }
  for(const wrong of [{sourceIndex:13288},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q954'},{sourceFrom:record.sourceFrom-1}]){assert.equal(rhodesiaAuthorityAt({...record,...wrong},record.from,record.from),null);}
  if(w.sourceIndex===13405){assert.equal(rhodesiaAuthorityAt(record,1980,1982),null);assert.equal(rhodesia1979Editorial({...record,geometryId:'0'.repeat(64)}).name,record.name);}
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);return {pack,candidate};
});
const poly=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
const ringArea=r=>Math.abs(r.reduce((a,p,i)=>i===0?a:a+r[i-1][0]*p[1]-p[0]*r[i-1][1],0))/2;
const area=m=>m.reduce((s,p)=>s+ringArea(p[0])-p.slice(1).reduce((a,r)=>a+ringArea(r),0),0);
let corrected=0,unchanged=0;const touched=new Set();
for(let y=1965;y<=1983;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&x.pack.to>=y);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);const other=r=>!ids.has(r.id)&&!(indices.has(r.sourceIndex)&&r.from<=1979);
 assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 if(y>=1967&&y<=1979){
  const a=before.drawable.filter(r=>indices.has(r.record.sourceIndex)),b=after.drawable.filter(r=>indices.has(r.record.sourceIndex));assert.equal(a.length,1);assert.equal(b.length,1);
  const w=evidence.records.find(r=>r.sourceIndex===a[0].record.sourceIndex),label=w.ranges.find(r=>r.from<=y&&y<=r.to).labelRu,record=b[0].record;
  for(const k of fields)assert.equal(record[k],a[0].record[k],k);
  assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes('Rhodesia'))),'Linked Rhodesia source reference requires review');
  const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===record.id);assert.equal(f.properties.NAME,label);assert.equal(f.properties.historicalRole,'polity');assert.equal(f.properties.geometryStatus,'candidate');assert.strictEqual(f.geometry,a[0].geometry);
  const g=poly(a[0].geometry);assert.equal(g.length,1);const ga=area(g);assert.ok(Math.abs(ga-(y<=1975?evidence.modelCoverageEvidence.firstCandidateArea:evidence.modelCoverageEvidence.laterCandidateArea))<1e-10);
  const overlaps=before.drawable.filter(r=>r.record.id!==a[0].record.id).map(r=>[r.record,area(polygonClipping.intersection(g,poly(r.geometry))),r.geometry]).filter(([,a])=>a>1e-12);
  if(y<=1968){const e=evidence.modelCoverageEvidence.overlap1967to1968;assert.equal(overlaps.length,1);const british=evidence.existingBritishOverlapRecords.find(r=>r.fromYear===y);assert.equal(overlaps[0][0].id,british.revisionId);assert.equal(overlaps[0][0].geometryId,british.geometryId);assert.ok(Math.abs(overlaps[0][1]/ga-e.share)<1e-10);const residual=area(polygonClipping.difference(g,poly(overlaps[0][2])));assert.ok(residual>0&&Math.abs(residual-e.residualArea)<1e-10,'do not falsely close near-total overlap');}
  else assert.equal(overlaps.length,0);
  touched.add(record.sourceIndex);corrected++;
 }else{
  assert.equal(after.records.filter(r=>indices.has(r.sourceIndex)&&r.from<=1979).length,0);
  if(y>=1980&&y<=1982){const z=after.records.find(r=>r.id===evidence.existing1980Successor.revisionId);assert.ok(z);const old=before.records.find(r=>r.id===z.id);assert.deepEqual(z,old);assert.equal(z.nameRu,'Республика Зимбабве');assert.equal(z.geometryId,evidence.records.find(r=>r.sourceIndex===13405).geometryId);}
  unchanged++;
 }
}
assert.equal(corrected,13);assert.equal(unchanged,6);assert.equal(touched.size,3);
console.log('Rhodesia actual editorial + map adapter: 13 dated political-status corrections / 3 exact source rows / 6 unchanged control years; 1967–68 near-total overlap retained unresolved, 1969–79 sole drawable candidate retained, 1980–82 successor unchanged, no altered identities/geography/other layers/gaps/conflicts.');
