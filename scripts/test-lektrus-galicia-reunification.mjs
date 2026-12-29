// Actual production editorial + map adapter and pinned baseline; no false geometry claim.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const [dir,out]=process.argv.slice(2);assert.ok(dir);
const receipt=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-galicia-reunification-20261230.json',import.meta.url)));
const read=(root,block)=>{const raw=fs.readFileSync(path.join(root,block.file));assert.equal(sha256(raw),block.sha256);return validateHistoricalPack(JSON.parse(raw),block);};
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(manifest.source.sha256,PINNED_SOURCE_SHA256);assert.equal(receipt.sourceSha256,PINNED_SOURCE_SHA256);
const newManifest=out&&JSON.parse(fs.readFileSync(path.join(out,'manifest.json')));if(newManifest)assert.equal(newManifest.source.sha256,PINNED_SOURCE_SHA256);
const ids=new Set(receipt.rows.map(r=>r.sourceIndex));let changed=0,unchanged=0;
for(const expected of receipt.baselineBlocks){
 const block=manifest.blocks.find(b=>b.from===expected.from&&b.to===expected.to);assert.equal(block.sha256,expected.sha256);
 const pack=read(dir,block);
 const records=pack.records.flatMap(old=>{const row=receipt.rows.find(r=>r.sourceIndex===old.sourceIndex);if(!row)return [old];assert.equal(old.id,row.previousRevisionId);for(const field of ['sourceIndex','sourceFrom','sourceTo','geometryId'])assert.equal(old[field],row[field]);for(const field of ['sourceName','sourceWikidata','entityId'])assert.equal(old[field],receipt[field]);assert.equal(old.role,'polity');assert.equal(old.geometryStatus,'candidate');assert.deepEqual(old.components,[]);assert.deepEqual(old.memberOf,[]);
  const replacement=editorialSegments(old).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));assert.deepEqual(replacement.map(r=>[r.from,r.to]),row.segments);return replacement.filter(r=>r.from<=block.to&&r.to>=block.from);});
 const candidate=validateHistoricalPack({...pack,records},block);const generated=newManifest&&read(out,newManifest.blocks.find(b=>b.from===block.from&&b.to===block.to));
 for(let y=Math.max(block.from,1204);y<=Math.min(block.to,1242);y++){
  const before=historicalYearState(pack,y),after=historicalYearState(candidate,y),a=after.records.find(r=>ids.has(r.sourceIndex)),b=before.records.find(r=>ids.has(r.sourceIndex));
  assert.deepEqual(after.records.filter(r=>!ids.has(r.sourceIndex)),before.records.filter(r=>!ids.has(r.sourceIndex)));assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.equal(after.drawable.length,before.drawable.length);
  const change=y>=1206&&y<=1237;
  if(change){assert.equal(a.nameRu,'Галицко-Волынские земли (борьба за объединение)');for(const field of ['geometryId','entityId','geometryStatus','role','sourceIndex'])assert.equal(a[field],b[field]);assert.deepEqual(a.territorialAttributions,b.territorialAttributions);const f=historicalYearFeatureCollection(after).features.find(f=>f.properties.historicalRevisionId===a.id);assert.equal(f.properties.NAME,a.nameRu);assert.strictEqual(f.geometry,pack.geometries[b.geometryId]);changed++;}else{assert.equal(a?.name,b?.name);assert.equal(a?.nameRu,b?.nameRu);assert.equal(a?.geometryId,b?.geometryId);unchanged++;}
  if(generated)assert.deepEqual(historicalYearState(generated,y).records.find(r=>ids.has(r.sourceIndex)),a);
 }
}
assert.equal(changed,32);assert.equal(unchanged,7);console.log('Galicia reunification: 32 annual labels, 7 controls; original candidate attribution and geometry remain unresolved, all other baseline records and gaps unchanged.');
