// Confirm a literal source relabelling only in the optional thematic layer.
// node scripts/test-lektrus-russia-don-thematic.mjs FOURTH_ATLAS [FIFTH_ATLAS]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
const [baseDir,outDir,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length);
const GEOMETRY='742b78ae126d93cb73eda2217f369aa4ccc0366b65f487a1195a66a1164b166f';
const DON_ENTITY='12695557c553d60c439ec773ddced9fa5d2d3a1adcc6268e827ca248ec571247';
const OLD_ENTITY='a9eebe7a026c138833d40d0f0a6ea37d97779e0dffdd609640a970349a4c0f7a';
const OLD_ID='8b84fca3da3f92dab1b1597bf5fb8fbdcf0d1a7c636bb8b24ebf822a857fb926';
const OLD_LABEL='Астраханское ханство (ошибочная атрибуция после 1556 г.)';
const NEW_NAME='Don Cossack settlements (unverified source extent)';
const NEW_LABEL='Поселения донских казаков (непроверенный ареал источника)';
const isTarget=r=>r.sourceIndex===8903,isOther=r=>!isTarget(r),featureOther=f=>f.properties.sourceIndex!==8903;
const laterPins=new Map([[8971,[1648,1661]],[9079,[1662,1669]],[9123,[1670,1762]],[10015,[1763,1768]]]);
const byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
function reader(dir){const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
 let cached,pack,block;return y=>{const b=m.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};}
const base=reader(baseDir),actual=outDir?reader(outDir):null;
const predecessorPack=base(1641).pack,predecessor=historicalYearState(predecessorPack,1641).records.find(r=>r.sourceIndex===8844);
assert.ok(predecessor);assert.deepEqual([predecessor.sourceName,predecessor.sourceWikidata,predecessor.sourceIndex,predecessor.sourceFrom,predecessor.sourceTo,predecessor.geometryId,predecessor.entityId,predecessor.id],['Don Cossacks','Q1057292',8844,1640,1641,GEOMETRY,DON_ENTITY,'1c1b6bedbff0969f78a9cd577ba310d85d3b36c0f92e4dd4e4051239796daae9']);
const predecessorGeometry=predecessorPack.geometries[GEOMETRY];assert.equal(sha256(JSON.stringify(predecessorGeometry)),GEOMETRY);
const initialPack=base(1642).pack,target=historicalYearState(initialPack,1642).records.find(isTarget);assert.ok(target);
assert.deepEqual([target.sourceName,target.sourceWikidata,target.sourceIndex,target.sourceFrom,target.sourceTo,target.from,target.to,target.geometryId,target.entityId,target.id,target.nameRu,target.role,target.geometryStatus],['Astrakhan Khanate','Q210163',8903,1642,1647,1642,1647,GEOMETRY,OLD_ENTITY,OLD_ID,OLD_LABEL,'polity','rejected']);
const geometry=initialPack.geometries[GEOMETRY];assert.deepEqual(geometry,predecessorGeometry);assert.equal(sha256(JSON.stringify(geometry)),GEOMETRY);
// Modern site proxies, not surveyed 17th-century settlement boundaries.
for(const pt of [[40.65,47.55],[41.73,49.63],[42.736,49.589]])assert.ok(capitalInsideCountry(pt,geometry));
for(const pt of [[39.42,47.11],[40.04,47.24],[48.04,46.35]])assert.ok(!capitalInsideCountry(pt,geometry));
// Reconstitute the actual pre-editorial row from preserved raw provenance.
const {id,nameRu,review,...rawFields}=target;
const raw={...rawFields,name:target.sourceName,nameStatus:'candidate',geometryStatus:'candidate'};
assert.deepEqual(raw.entityId,OLD_ENTITY);const corrected=editorialSegments(raw);assert.equal(corrected.length,1);
const result=corrected[0],expected={...result,id:sha256(JSON.stringify(['revision',8903,1642,1647,result.geometryId,result.from,result.to,result.name]))};
for(const key of ['sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceIndex','sourceFrom','sourceTo','geometryId','from','to','components','memberOf'])assert.deepEqual(result[key],raw[key],key);
assert.deepEqual([result.name,result.nameRu,result.role,result.sourceRole,result.entityId,result.nameStatus,result.geometryStatus],[NEW_NAME,NEW_LABEL,'settlement','polity',DON_ENTITY,'reviewed','candidate']);
assert.match(result.review.reasonRu,/Атрибуция Астраханского ханства отвергнута/);
assert.match(result.review.reasonRu,/8844 за 1640–1641/);
assert.match(result.review.reasonRu,/не включает даже приблизительные местоположения Азова и Черкасска/);
assert.match(result.review.reasonRu,/не суверенная граница/);
for(const source of ['https://www.prlib.ru/history/619351','https://docs.historyrussia.org/ru/nodes/345414','https://www.vostlit.info/Texts/Dokumenty/Rumanien/XV/1400-1420/Russ_Rum_II/21-40/22.htm','https://www.militera.org/books/pdf/research/kutz_ou02.pdf#page=181','https://guides.rusarchives.ru/funds/donskie-dela'])assert.ok(result.review.sources.includes(source));
for(const bad of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Other'},{sourceFrom:1641},{sourceTo:1648}]){
 assert.ok(editorialSegments({...raw,...bad}).every(r=>r.name!==NEW_NAME&&r.role==='polity'),`invalid provenance ${JSON.stringify(bad)}`);
}
const patched=new WeakMap();function patch(pack,block){if(!patched.has(pack))patched.set(pack,validateHistoricalPack({...pack,records:pack.records.map(r=>isTarget(r)?expected:r)},block));return patched.get(pack);}
let thematic=0,rejected=0;const laterSeen=new Set();
for(let y=1640;y<=1769;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patch(pack,block),after=historicalYearState(nextPack,y);
 const active=y>=1642&&y<=1647;assert.equal(before.records.filter(isTarget).length,+active);assert.equal(after.records.filter(isTarget).length,+active);
 assert.equal(before.rejected.filter(isTarget).length,+active);assert.equal(after.rejected.filter(isTarget).length,0);
 assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,0);assert.equal(after.overlays.filter(({record})=>isTarget(record)).length,+active);
 const ordinary=historicalYearFeatureCollection(before),now=historicalYearFeatureCollection(after),oldOptional=historicalYearFeatureCollection(before,true),nowOptional=historicalYearFeatureCollection(after,true);
 // The political map is byte-equivalent, including coordinates and metadata.
 assert.deepEqual(now.features,ordinary.features,`political features ${y}`);
 assert.deepEqual(nowOptional.features.filter(featureOther),oldOptional.features,`all other optional features ${y}`);
 assert.deepEqual(now.historicalCoverageGaps,ordinary.historicalCoverageGaps);assert.deepEqual(now.historicalTerritorialIssues,ordinary.historicalTerritorialIssues);
 assert.deepEqual(now.historicalRejected,active?ordinary.historicalRejected.filter(r=>r.name!==OLD_LABEL):ordinary.historicalRejected);
 assert.deepEqual(byId(after.records.filter(isOther)),byId(before.records.filter(isOther)),`other source rows ${y}`);
 if(active){assert.deepEqual(after.records.find(isTarget),expected);assert.deepEqual(nextPack.geometries[GEOMETRY],geometry);const f=nowOptional.features.find(f=>!featureOther(f));assert.ok(f);assert.deepEqual(f.geometry,geometry);assert.equal(f.properties.historicalSourceRole,'polity');assert.equal(f.properties.sourceName,'Astrakhan Khanate');assert.equal(f.properties.sourceWikidata,'Q210163');assert.equal(f.properties.NAME,NEW_LABEL);thematic++;}
 const later=after.records.filter(r=>laterPins.has(r.sourceIndex));assert.equal(later.length,+(y>=1648&&y<=1768));
 if(later.length){const r=later[0];assert.deepEqual([r.from,r.to],laterPins.get(r.sourceIndex));assert.equal(r.geometryStatus,'rejected');assert.equal(r.role,'polity');assert.equal(r.nameRu,OLD_LABEL);
 assert.ok(after.rejected.some(x=>x.id===r.id));assert.ok(!nowOptional.features.some(f=>f.properties.sourceIndex===r.sourceIndex));assert.deepEqual(nextPack.geometries[r.geometryId],pack.geometries[r.geometryId]);laterSeen.add(r.sourceIndex);rejected++;}
}
assert.equal(thematic,6);assert.equal(rejected,121);assert.deepEqual(laterSeen,new Set(laterPins.keys()));
console.log(`Don settlements: ${thematic} annual thematic features only; ${rejected} later false Astrakhan years still rejected, identical political features, all raw provenance and all coordinates preserved. ${actual?'Generated comparison':'Actual editorial and map-adapter pass'}.`);
