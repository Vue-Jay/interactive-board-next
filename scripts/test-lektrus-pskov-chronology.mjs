// Actual production editorial and year adapter, pinned baseline packs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const [dir,out]=process.argv.slice(2);assert.ok(dir);
const receipt=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-pskov-chronology-20261230.json',import.meta.url)));
const read=(root,block)=>{const raw=fs.readFileSync(path.join(root,block.file));assert.equal(sha256(raw),block.sha256);return validateHistoricalPack(JSON.parse(raw),block);};
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(receipt.sourceSha256,PINNED_SOURCE_SHA256);
const newManifest=out&&JSON.parse(fs.readFileSync(path.join(out,'manifest.json')));if(newManifest)assert.equal(newManifest.source.sha256,PINNED_SOURCE_SHA256);
let changed=0,unchanged=0;
for(const expected of receipt.baselineBlocks){
 const block=manifest.blocks.find(b=>b.from===expected.from&&b.to===expected.to);assert.equal(block.sha256,expected.sha256);
 const pack=read(dir,block),old=pack.records.find(r=>r.id===receipt.previousRevisionId);assert.ok(old);
 for(const field of ['sourceIndex','entityId','geometryId','sourceFrom','sourceTo'])assert.equal(old[field],receipt[field]);
 assert.equal(old.sourceName,'Pskov Republic');assert.equal(old.sourceWikidata,'Q317078');assert.equal(old.role,'polity');assert.equal(old.geometryStatus,'candidate');assert.deepEqual(old.memberOf,[]);assert.deepEqual(old.components,[]);
 const replacement=editorialSegments(old).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));
 assert.deepEqual(replacement.map(r=>[r.from,r.to]),[[1285,1348],[1349,1421]]);
 const records=pack.records.flatMap(r=>r.id===old.id?replacement.filter(r=>r.from<=block.to&&r.to>=block.from):[r]);
 const candidate=validateHistoricalPack({...pack,records},block);
 const generated=newManifest&&read(out,newManifest.blocks.find(b=>b.from===block.from&&b.to===block.to));
 for(let y=Math.max(block.from,1283);y<=Math.min(block.to,1423);y++){
  const before=historicalYearState(pack,y),after=historicalYearState(candidate,y),a=after.records.find(r=>r.sourceIndex===old.sourceIndex),b=before.records.find(r=>r.sourceIndex===old.sourceIndex);
  assert.deepEqual(after.records.filter(r=>r.sourceIndex!==old.sourceIndex),before.records.filter(r=>r.sourceIndex!==old.sourceIndex));assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);
  if(y>=1285&&y<=1348){assert.equal(a.nameRu,'Псковская земля (развитие политической самостоятельности)');assert.equal(a.nameStatus,'reviewed');assert.equal(a.geometryId,b.geometryId);assert.equal(a.entityId,b.entityId);assert.equal(a.geometryStatus,b.geometryStatus);assert.equal(a.role,b.role);const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===a.id);assert.equal(f.properties.NAME,a.nameRu);assert.strictEqual(f.geometry,pack.geometries[b.geometryId]);changed++;}else{assert.equal(a?.name,b?.name);assert.equal(a?.nameRu,b?.nameRu);assert.equal(a?.geometryId,b?.geometryId);unchanged++;}
  if(generated){const actual=historicalYearState(generated,y);const g=actual.records.find(r=>r.sourceIndex===old.sourceIndex);assert.deepEqual(g,a);}
 }
}
assert.equal(changed,64);assert.equal(unchanged,77);console.log('Pskov: 64 annual labels, 77 controls; identity, maps, all other baseline records and gaps unchanged.');
