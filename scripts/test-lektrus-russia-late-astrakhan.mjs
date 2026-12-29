// Run against the baseline (editorial/map-adapter test) or the next generated
// atlas too (strict full-row comparison, where baseline is the prior package).
// node scripts/test-lektrus-russia-late-astrakhan.mjs BASELINE [UPDATED]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {editorialSegments,sha256} from './build-lektrus-historical-timeline.mjs';
const [baseDir,outDir,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length);
const pins=new Map([
 [8903,[1642,1647,'742b78ae126d93cb73eda2217f369aa4ccc0366b65f487a1195a66a1164b166f','a53272897ef218b8ec812e88e7be0f78a7c111a0dd07bf560ab355319ab76b81']],
 [8971,[1648,1661,'fa103a78e5dbd49e5275aa32cf4638f02c86f543c5d13ab06f74bebf2d3b91f2','9a7f0b59dacdd7cf66cca033e825d1fa167dff5a8b67ccb30dfbd10ab23110dc']],
 [9079,[1662,1669,'93a37ce79d7310b38ed6f99bfc6337a0f24f5b320f5232c7b4189b188a557542','6adbe93e7ad77fd320d044f7b33ca366849b34ac8719889ca9159572aeef2e25']],
 [9123,[1670,1762,'2c943650a24dad861f217a9aa06244619c673b2deff1a3f78751c28265040e94','3fd20ec65f9ff979d5b5769e2827065931a58690a5dd1ec55ee50bbead2ad692']],
 [10015,[1763,1768,'2c943650a24dad861f217a9aa06244619c673b2deff1a3f78751c28265040e94','8c77ab8a741759ee9588a137c4910bda28f59730cfe0fa44b8217dd02dbe2292']],
]);
const isTarget=r=>pins.has(r.sourceIndex);
const isOther=r=>!isTarget(r);
const name='Misattributed Astrakhan Khanate (ceased in 1556)';
const nameRu='Астраханское ханство (ошибочная атрибуция после 1556 г.)';
const select=a=>a.slice().sort((x,y)=>x.id.localeCompare(y.id));
function packReader(dir){
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
 let cached,pack,block;
 return year=>{const b=manifest.blocks.find(b=>b.from<=year&&b.to>=year);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};
}
const base=packReader(baseDir),actual=outDir?packReader(outDir):null;
const patchedPacks=new WeakMap();const seen=new Set();let count=0;
function rejectedRow(r){
 const pin=pins.get(r.sourceIndex);assert.deepEqual([r.sourceFrom,r.sourceTo,r.geometryId,r.id],pin);assert.equal(r.from,r.sourceFrom);assert.equal(r.to,r.sourceTo);
 assert.equal(r.sourceName,'Astrakhan Khanate');assert.equal(r.sourceWikidata,'Q210163');assert.equal(r.role,'polity');assert.equal(r.nameStatus,'candidate');assert.equal(r.geometryStatus,'candidate');
 const segments=editorialSegments(r);assert.equal(segments.length,1);const next=segments[0];
 const {name:n,nameRu:ru,nameStatus,geometryStatus,review,...unchanged}=next;const {name:oldName,nameStatus:oldNameStatus,geometryStatus:oldGeometryStatus,...oldUnchanged}=r;
 assert.deepEqual(unchanged,oldUnchanged,`preserve all source data ${r.sourceIndex}`);
 assert.equal(n,name);assert.equal(ru,nameRu);assert.equal(nameStatus,'reviewed');assert.equal(geometryStatus,'rejected');
 assert.match(review.reasonRu,/в 1556 г\./);assert.match(review.reasonRu,/грамота астраханским воеводам 1643 г\./);assert.match(review.reasonRu,/1717 г\./);assert.match(review.reasonRu,/без передачи земель/);
 assert.ok(review.sources.includes('https://docs.historyrussia.org/ru/nodes/345415'));assert.ok(review.sources.includes('https://www.prlib.ru/history/619351'));
 for(const mispin of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Other'},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1}]){
  const wrong=editorialSegments({...r,...mispin});assert.ok(wrong.every(x=>x.geometryStatus==='candidate'&&x.name===r.name),`reject unsafe pin ${JSON.stringify(mispin)}`);
 }
 const id=sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,next.from,next.to,next.name]));
 return {...next,id};
}
function patched(pack,block){if(!patchedPacks.has(pack))patchedPacks.set(pack,validateHistoricalPack({...pack,records:pack.records.map(r=>isTarget(r)?rejectedRow(r):r)},block));return patchedPacks.get(pack);}
// Confirm every true pre-annexation record is untouched (1468–1555), not
// merely an artificial object with the same name. The actual figure is 88.
let genuine=0;
for(let y=1467;y<=1556;y++){
 const {pack}=base(y);const old=historicalYearState(pack,y);const trueRows=old.records.filter(r=>r.sourceName==='Astrakhan Khanate');
 assert.equal(trueRows.length,y>=1468&&y<=1555?1:0,`genuine ${y}`);
 for(const r of trueRows){assert.deepEqual(editorialSegments(r),[r]);genuine++;}
 if(actual){const p=actual(y).pack,newState=historicalYearState(p,y);assert.deepEqual(select(newState.records.filter(r=>r.sourceName==='Astrakhan Khanate')),select(trueRows));}
}
assert.equal(genuine,88);
for(let y=1641;y<=1769;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patched(pack,block),after=historicalYearState(nextPack,y);
 const late=before.records.filter(isTarget),expected=y>=1642&&y<=1768?1:0;
 assert.equal(late.length,expected);assert.equal(before.drawable.filter(({record})=>isTarget(record)).length,expected);
 assert.equal(after.records.filter(isTarget).length,expected);assert.equal(after.rejected.filter(isTarget).length,expected);
 assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,0);assert.equal(after.overlays.filter(({record})=>isTarget(record)).length,0);
 const map=historicalYearFeatureCollection(after,true),oldMap=historicalYearFeatureCollection(before,true);
 assert.equal(map.features.filter(f=>pins.has(f.properties.sourceIndex)).length,0);
 assert.equal(map.historicalRejected.filter(r=>r.name===nameRu).length,expected);
 // Strict: removing false attribution must not erase/change any other layer,
 // geometry, title, membership or review metadata, or fabricate a new owner.
 assert.deepEqual(select(after.records.filter(isOther)),select(before.records.filter(isOther)),`unrelated rows ${y}`);
 assert.deepEqual(map.features,oldMap.features.filter(f=>!pins.has(f.properties.sourceIndex)),`other visible layers ${y}`);
 assert.deepEqual(map.historicalCoverageGaps,oldMap.historicalCoverageGaps,`existing gaps ${y}`);
 if(!expected)continue;
 const r=late[0],fixed=after.rejected.find(isTarget),geometry=pack.geometries[r.geometryId];assert.deepEqual(fixed,rejectedRow(r));
 assert.deepEqual(nextPack.geometries[fixed.geometryId],geometry);assert.equal(geometry.type,'Polygon');
 // The five false outlines are far west/north of both the modern city and
 // old site (12km from it). Coordinates below are only screening anchors.
 const pts=geometry.coordinates.flat();assert.ok(pts.every(p=>p[0]<46&&p[1]>47));
 assert.ok(!capitalInsideCountry([48.04,46.35],geometry));
 const owner=after.drawable.filter(({geometry})=>capitalInsideCountry([48.04,46.35],geometry));
 assert.ok(owner.some(({record})=>['Tsardom of Russia','Russian Empire'].includes(record.name)),`Astrakhan owner ${y}`);
 assert.ok(after.drawable.some(({record})=>record.name==='Kalmyk Khanate'),`preserve distinct Kalmyk row ${y}`);
 seen.add(r.sourceIndex);count++;
}
assert.equal(count,127);assert.deepEqual(seen,new Set(pins.keys()));
console.log(`Late Astrakhan: ${count} false annual sovereign footprints / ${seen.size} pinned source records excluded from political and overlay rendering; rejected provenance retained, unchanged 88 genuine years before 1556, all other visible layers unchanged. ${actual?'Generated comparison':'Actual editorial pass + real annual baseline geometry'}.`);
