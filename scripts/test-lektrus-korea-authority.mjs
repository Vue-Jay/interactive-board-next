// Production editorial path + annual map adapter on 2 immutable baseline packs.
// Geometry coverage is an exact planar model observation, not border certification.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import polygonClipping from 'polygon-clipping';
import {editorialSegments,koreanAuthorityWitness,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-korea-authority-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(manifest.source.sha256,evidence.source.sha256);
const oldById=new Map(evidence.records.map(r=>[r.previousRevisionId,r])),indices=new Set(evidence.records.map(r=>r.sourceIndex));assert.deepEqual([...indices],[12241,12277]);
const fields=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','geometryId','geometryStatus','role'];
const oldEntity=evidence.records[0].entityId,newEntity=sha256(JSON.stringify(['reviewed-polity','korea-japanese-colonial-administration']));assert.notEqual(oldEntity,newEntity);
assert.equal(koreanAuthorityWitness.geometryId,evidence.records[0].geometryId);
const packs=evidence.baselineBlocks.map(b=>{
 const m=manifest.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  const w=oldById.get(record.id);if(!w)return [record];for(const k of [...fields,'entityId'])assert.equal(record[k],w[k],k);
  assert.equal(record.from,record.sourceFrom);assert.equal(record.to,record.sourceTo);
  const split=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),w.ranges.map(r=>[r.from,r.to]));
  for(const [i,r] of split.entries()){
   for(const k of fields)assert.equal(r[k],w[k],k);assert.deepEqual(r.components,record.components);assert.deepEqual(r.memberOf,record.memberOf);assert.equal(r.sourceRole,record.sourceRole);assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);
   assert.equal(r.nameRu,w.ranges[i].labelRu);assert.equal(r.nameStatus,'reviewed');assert.equal(r.entityId,r.from===1910?newEntity:oldEntity);assert.ok(r.review.reasonRu&&r.review.sources.length>=3&&r.review.sources.some(s=>s.includes('Volume%20583')));
  }
  for(const wrong of [{sourceIndex:12240},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q423'},{sourceFrom:record.sourceFrom-1}]){const rows=editorialSegments({...record,...wrong});assert.equal(rows.length,1);assert.equal(rows[0].entityId,oldEntity);assert.equal(rows[0].name,record.name);}
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);return {pack,candidate};
});
const poly=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
const ringArea=r=>Math.abs(r.reduce((a,p,i)=>i===0?a:a+r[i-1][0]*p[1]-p[0]*r[i-1][1],0))/2;
const area=m=>m.reduce((s,p)=>s+ringArea(p[0])-p.slice(1).reduce((a,r)=>a+ringArea(r),0),0);
const korea=packs[0].pack.geometries[koreanAuthorityWitness.geometryId],ka=area(poly(korea));assert.equal(poly(korea).length,2);assert.ok(Math.abs(ka-evidence.modelCoverageEvidence.koreanPolygonArea)<1e-10);
let corrected=0,unchanged=0;const touched=new Set();
for(let y=1904;y<=1914;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&x.pack.to>=y);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);const other=r=>!indices.has(r.sourceIndex);
 assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 if(y>=1905&&y<=1910){
  const a=before.drawable.filter(r=>indices.has(r.record.sourceIndex)),b=after.drawable.filter(r=>indices.has(r.record.sourceIndex));assert.equal(a.length,1);assert.equal(b.length,1);
  assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes('Korean Empire'))),'Linked Korean source reference requires separate review');assert.equal(before.records.filter(r=>r.entityId===newEntity).length,0);
  const jp=before.drawable.find(r=>r.record.id===evidence.japan1905to1910.revisionId);assert.ok(jp);assert.equal(area(polygonClipping.intersection(poly(korea),poly(jp.geometry))),0);
  const overlaps=before.drawable.filter(r=>other(r.record)).map(r=>[r.record.sourceIndex,area(polygonClipping.intersection(poly(korea),poly(r.geometry)))]).filter(([,a])=>a>1e-12);
  assert.deepEqual(overlaps.map(([i])=>i),[evidence.modelCoverageEvidence.otherDrawableOverlap1905to1910.sourceIndex]);assert.ok(Math.abs(overlaps[0][1]/ka-evidence.modelCoverageEvidence.otherDrawableOverlap1905to1910.share)<1e-10);
  const w=evidence.records.find(r=>r.sourceIndex===a[0].record.sourceIndex),label=w.ranges.find(r=>r.from<=y&&y<=r.to).labelRu,record=b[0].record;const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===record.id);
  assert.equal(f.properties.NAME,label);assert.equal(f.properties.historicalEntityId,y===1910?newEntity:oldEntity);assert.equal(f.properties.historicalRole,'polity');assert.equal(f.properties.geometryStatus,'candidate');assert.equal(f.properties.sourceWikidata,'Q28233');assert.strictEqual(f.geometry,a[0].geometry);touched.add(record.sourceIndex);corrected++;
 }else{
  assert.equal(after.records.filter(r=>indices.has(r.sourceIndex)).length,0);
  if(y>=1911){const s=evidence.successor,jp=after.drawable.find(r=>r.record.id===s.revisionId);assert.ok(jp);assert.equal(jp.record.geometryId,s.geometryId);assert.equal(area(polygonClipping.difference(poly(korea),poly(jp.geometry))),0);for(const p of s.matchingParts){const a=[poly(korea)[p.koreaPart]],b=[poly(jp.geometry)[p.japanPart]];assert.equal(area(polygonClipping.difference(a,b)),0);assert.equal(area(polygonClipping.difference(b,a)),0);}}
  unchanged++;
 }
}
assert.equal(corrected,6);assert.equal(unchanged,5);assert.equal(touched.size,2);
console.log('Korea actual editorial + map adapter: 6 dated political status corrections / 2 exact source rows / 5 unchanged years; 1905–09 Korean identity retained, 1910 colonial identity and two drawable components, 1911 Japanese successor full coverage. Existing overlap and all geometry, other layers, gaps and conflicts unchanged.');
