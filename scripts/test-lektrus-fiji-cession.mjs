// Actual production editorial transform and map adapter on 2 pinned annual packs.
// Geometry tests use exact source components; planar intersections are coverage
// evidence only, not a surveyed historical boundary or geodetic area claim.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import polygonClipping from 'polygon-clipping';
import {editorialSegments,fijiCessionWitness,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir,'provide pinned baseline atlas');
const evidence=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-fiji-cession-20261230.json',import.meta.url)));
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(manifest.source.sha256,evidence.source.sha256);
const w=evidence.record,sourceFields=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','geometryId','geometryStatus','role'];
assert.deepEqual([fijiCessionWitness.index,fijiCessionWitness.name,fijiCessionWitness.qid,fijiCessionWitness.geometryId],[w.sourceIndex,w.sourceName,w.sourceWikidata,w.geometryId]);
const newEntity=sha256(JSON.stringify(['reviewed-polity','fiji-british-colony']));assert.notEqual(newEntity,w.entityId);
const packs=evidence.baselineBlocks.map(b=>{
 const m=manifest.blocks.find(x=>x.from===b.from);assert.equal(m.file,b.file);assert.equal(m.sha256,b.sha256);
 const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);const pack=validateHistoricalPack(JSON.parse(raw),m);
 const records=pack.records.flatMap(record=>{
  if(record.id!==w.previousRevisionId)return [record];
  for(const k of [...sourceFields,'entityId'])assert.equal(record[k],w[k],k);
  assert.equal(record.from,1873);assert.equal(record.to,1876);
  const split=editorialSegments(record).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
  assert.deepEqual(split.map(r=>[r.from,r.to]),[[1873,1873],[1874,1874],[1875,1876]]);
  for(const r of split){for(const k of sourceFields)assert.equal(r[k],w[k],k);assert.deepEqual(r.components,record.components);assert.deepEqual(r.memberOf,record.memberOf);assert.equal(r.sourceRole,record.sourceRole);assert.strictEqual(pack.geometries[r.geometryId],pack.geometries[record.geometryId]);}
  assert.equal(split[0].entityId,w.entityId);assert.equal(split[0].name,record.name);assert.equal(split[0].nameStatus,record.nameStatus);
  for(const [i,label] of [[1,'Фиджи (переход к британской колонии 10 октября)'],[2,'Фиджи (британская колония)']]){assert.equal(split[i].entityId,newEntity);assert.equal(split[i].nameRu,label);assert.equal(split[i].nameStatus,'reviewed');assert.equal(split[i].geometryStatus,'candidate');assert.equal(split[i].review.sources.length,2);}
  // Refuse to alter uncertain or neighboring source records with merely similar names.
  for(const changed of [{sourceIndex:11920},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q712'},{sourceFrom:1872}]){
   const wrong=editorialSegments({...record,...changed});assert.equal(wrong.length,1);assert.equal(wrong[0].entityId,w.entityId);assert.equal(wrong[0].name,record.name);
  }
  return split.filter(r=>r.from<=m.to&&r.to>=m.from);
 });
 const candidate=validateHistoricalPack({...pack,records},m);assert.strictEqual(candidate.geometries,pack.geometries);assert.strictEqual(candidate.coverageGaps,pack.coverageGaps);return {pack,candidate};
});
const poly=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
const ringArea=r=>Math.abs(r.reduce((a,p,i)=>i===0?a:a+r[i-1][0]*p[1]-p[0]*r[i-1][1],0))/2;
const area=m=>m.reduce((s,p)=>s+ringArea(p[0])-p.slice(1).reduce((a,r)=>a+ringArea(r),0),0);
const fiji=packs[0].pack.geometries[w.geometryId];assert.equal(poly(fiji).length,3);assert.ok(Math.abs(area(poly(fiji))-evidence.modelCoverageEvidence.fijiPolygonArea)<1e-10);
let corrected=0,unchanged=0;
for(let y=1871;y<=1879;y++){
 const {pack,candidate}=packs.find(x=>x.pack.from<=y&&x.pack.to>=y);const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);const other=r=>r.sourceIndex!==w.sourceIndex;
 assert.deepEqual(after.records.filter(other),before.records.filter(other),`other rows ${y}`);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);assert.equal(after.overlays.length,before.overlays.length);
 if(y>=1873&&y<=1876){
  const old=before.drawable.filter(r=>r.record.sourceIndex===w.sourceIndex);const now=after.drawable.filter(r=>r.record.sourceIndex===w.sourceIndex);assert.equal(old.length,1);assert.equal(now.length,1);
  // With the exact Fiji row removed, there is no other political coverage of these islands.
  assert.ok(before.drawable.filter(r=>other(r.record)).every(r=>area(polygonClipping.intersection(poly(fiji),poly(r.geometry)))===0),`overlapping candidate ${y}`);
  if(y>=1874){assert.ok(before.records.every(r=>![...r.components,...r.memberOf,...(r.sourceComponents??[]),...(r.sourceMemberOf??[])].some(n=>n.includes('Kingdom of Fiji'))),'Linked composite/member reference needs separate evidence');assert.equal(before.records.filter(r=>r.entityId===newEntity).length,0);const r=now[0].record;const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===r.id);assert.equal(f.properties.NAME,y===1874?'Фиджи (переход к британской колонии 10 октября)':'Фиджи (британская колония)');assert.equal(f.properties.historicalEntityId,newEntity);assert.equal(f.properties.historicalRole,'polity');assert.equal(f.properties.sourceWikidata,w.sourceWikidata);assert.strictEqual(f.geometry,old[0].geometry);corrected++;}
  else{assert.equal(now[0].record.name,old[0].record.name);assert.equal(now[0].record.entityId,old[0].record.entityId);unchanged++;}
 }else{
  assert.equal(after.records.filter(r=>r.sourceIndex===w.sourceIndex).length,0);
  if(y>=1877){const s=evidence.successor,british=after.drawable.find(r=>r.record.id===s.revisionId);assert.ok(british);assert.equal(british.record.sourceIndex,s.sourceIndex);assert.equal(british.record.geometryId,s.geometryId);assert.equal(area(polygonClipping.difference(poly(fiji),poly(british.geometry))),0);
   for(const p of s.matchingParts){const a=[poly(fiji)[p.fijiPart]],b=[poly(british.geometry)[p.britishPart]];assert.equal(area(polygonClipping.difference(a,b)),0);assert.equal(area(polygonClipping.difference(b,a)),0);}
  }
  unchanged++;
 }
}
assert.equal(corrected,3);assert.equal(unchanged,6);
console.log('Fiji actual editorial + map adapter: 3 corrected colonial years / 1 exact source row / 6 control years; independent Kingdom identity ends in 1874, three drawable island components retained, 1877 British aggregate exactly covers them. Other layers, territory candidates, geometry and conflicts unchanged.');
