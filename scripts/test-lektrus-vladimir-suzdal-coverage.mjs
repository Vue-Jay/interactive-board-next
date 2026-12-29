import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import polygonClipping from 'polygon-clipping';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const [dir,out]=process.argv.slice(2);assert.ok(dir);
const receipt=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-vladimir-suzdal-coverage-20261230.json',import.meta.url)));
const read=(root,block)=>{const raw=fs.readFileSync(path.join(root,block.file));assert.equal(sha256(raw),block.sha256);return validateHistoricalPack(JSON.parse(raw),block);};
const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);assert.equal(receipt.sourceSha256,PINNED_SOURCE_SHA256);const b=m.blocks.find(x=>x.from===1401);assert.equal(b.sha256,receipt.baselineBlock.sha256);const pack=read(dir,b);
const old=pack.records.find(r=>r.id===receipt.previousRevisionId);for(const field of ['sourceIndex','sourceName','sourceWikidata','entityId','geometryId','from','to'])assert.equal(old[field],receipt[field]);assert.equal(old.role,'polity');assert.equal(old.geometryStatus,'candidate');assert.deepEqual(old.memberOf,[]);assert.deepEqual(old.components,[]);
const [replacement]=editorialSegments(old).map(r=>({...r,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,r.to,r.name]))}));assert.equal(replacement.id,old.id);assert.equal(replacement.role,'settlement');assert.equal(replacement.sourceRole,'polity');assert.equal(replacement.geometryId,old.geometryId);assert.equal(replacement.geometryStatus,'candidate');
const candidate=validateHistoricalPack({...pack,records:pack.records.map(r=>r.id===old.id?replacement:r)},b);
const nm=out&&JSON.parse(fs.readFileSync(path.join(out,'manifest.json')));const actual=nm&&read(out,nm.blocks.find(b=>b.from===1401));
const shape=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
let corrected=0,controls=0;
for(let y=1479;y<=1489;y++){
 const before=historicalYearState(pack,y),after=historicalYearState(candidate,y);assert.deepEqual(after.coverageGaps,before.coverageGaps);assert.deepEqual(after.territorialIssues,before.territorialIssues);assert.deepEqual(after.records.filter(r=>r.id!==old.id),before.records.filter(r=>r.id!==old.id));
 const a=historicalYearFeatureCollection(after),both=historicalYearFeatureCollection(after,true),prior=historicalYearFeatureCollection(before);
 if(y>=1482&&y<=1486){const w=receipt.moscowWitnesses.find(w=>w.from<=y&&w.to>=y);const mr=before.records.find(r=>r.id===w.id);assert.equal(mr.geometryId,w.geometryId);assert.equal(mr.sourceIndex,w.sourceIndex);assert.equal(mr.role,'polity');const remaining=polygonClipping.difference(shape(pack.geometries[old.geometryId]),shape(pack.geometries[mr.geometryId]));assert.deepEqual(remaining,[],`Moscow fails complete cover at ${y}`);assert.ok(prior.features.some(f=>f.properties.historicalRevisionId===old.id));assert.ok(!a.features.some(f=>f.properties.historicalRevisionId===old.id));assert.ok(both.features.some(f=>f.properties.historicalRevisionId===old.id));assert.deepEqual(a.features,prior.features.filter(f=>f.properties.historicalRevisionId!==old.id));corrected++;}else{assert.deepEqual(a,prior);controls++;}
 if(actual)assert.deepEqual(historicalYearState(actual,y).records.find(r=>r.id===old.id),after.records.find(r=>r.id===old.id));
}
assert.equal(corrected,5);assert.equal(controls,6);console.log('Vladimir-Suzdal: 5 duplicate political outlines removed from default map, retained thematic geometry; exact polygon cover, 6 untouched controls.');
