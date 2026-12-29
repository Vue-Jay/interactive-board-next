// Confirm exact editorial authority chronology without transferring a polygon.
// node scripts/test-lektrus-russia-kalmyk-chronology.mjs BASELINE [GENERATED]
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {kalmykChronologyCuts,kalmykChronologyReview} from './atlas-russia-kalmyk-chronology.mjs';
const [baseDir,outDir,flag,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length&&(!flag||outDir&&flag==='--combined-kalmyk-nogai-sixth'));
const combined=flag==='--combined-kalmyk-nogai-sixth';
// The companion test independently asserts every exact transformed source
// row; allow only the dates at which the two strict comparison windows meet.
const companion=(index,y,enabled=combined)=>enabled&&index===8450&&y>=1631&&y<=1635;
assert.ok(companion(8450,1631,true)&&companion(8450,1635,true));
assert.ok(!companion(8450,1630,true)&&!companion(8450,1636,true)&&!companion(8451,1631,true)&&!companion(8450,1631,false));
const pins=new Map([
 [8792,[1636,1737,'918c0a92fb1cfc3e67a3a5a10873d13837daba39380e5e59677e0cd65fae818d','0635d9eef62c7477949d0ce6293ccecc14fee301b2d5802d8b716240642c8ca5']],
 [9725,[1738,1768,'27441a59d1112edc1bf95bb85758d4022dcca4be5f2acbaf98ea5db15d387ded','8e730c8c08fdcf94d3166c0d7f2a3351b4d5b86fc68cc1e8ce5853d91da9a5ad']],
 [10053,[1769,1771,'3c330ba029d240c956dc2a442e62dc4f9dac79a9b9bd38a0a92f34cf2c685c5e','75803634d524f16c1d92c886fafa5bfe018770f57474425367c72dbe352a344a']],
]);
const isTarget=r=>pins.has(r.sourceIndex),isOther=r=>!isTarget(r),featureOther=f=>!pins.has(f.properties.sourceIndex),byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
const fields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','entityId'];
function reader(dir){const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);let cached,pack,block;
 return y=>{const b=m.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};}
const base=reader(baseDir),actual=outDir?reader(outDir):null;
const patchedPacks=new WeakMap(),segmentsById=new Map(),seen=new Set();let changed=0,unchangedBefore=0,authority=0,transition=0,preExisting=0;
function segments(r){
 if(segmentsById.has(r.id))return segmentsById.get(r.id);
 assert.deepEqual([r.from,r.to,r.geometryId,r.id],pins.get(r.sourceIndex));assert.equal(r.from,r.sourceFrom);assert.equal(r.to,r.sourceTo);
 assert.equal(r.sourceName,'Kalmyk Khanate');assert.equal(r.sourceWikidata,'Q4210248');assert.equal(r.role,'polity');assert.equal(r.geometryStatus,'candidate');assert.equal(r.nameStatus,'candidate');
 const rows=editorialSegments(r).map(x=>({...x,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,x.geometryId,x.from,x.to,x.name]))}));
 assert.ok(rows.length&&rows[0].from===r.from&&rows.at(-1).to===r.to);for(let i=1;i<rows.length;i++)assert.equal(rows[i-1].to+1,rows[i].from);
 for(const row of rows)for(const f of fields)assert.deepEqual(row[f],r[f]);
 for(const bad of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Not a polity'},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1},{role:'settlement'}]){const wrong={...r,...bad};assert.deepEqual(kalmykChronologyCuts(wrong),[]);assert.equal(kalmykChronologyReview(wrong,r.from,r.from),null);}
 segmentsById.set(r.id,rows);return rows;
}
function patch(pack,block){if(!patchedPacks.has(pack))patchedPacks.set(pack,validateHistoricalPack({...pack,records:pack.records.flatMap(r=>isTarget(r)?segments(r).filter(x=>x.from<=block.to&&x.to>=block.from):[r])},block));return patchedPacks.get(pack);}
const expectedTitle=y=>y<=1723?'Калмыцкое ханство (шертные договоры с Россией; самоуправление)':y===1724?'Калмыцкое ханство (борьба за преемство после Аюки, 1724)':y<=1770?'Калмыцкое ханство (утверждение правителей имперской властью)':'Калмыцкая степь (ханство упразднено в 1771 г.; граница не уточнена)';
for(let y=1631;y<=1773;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patch(pack,block),after=historicalYearState(nextPack,y);
 const olds=before.records.filter(isTarget),cur=after.records.filter(isTarget),exp=+(y>=1636&&y<=1771);
 assert.equal(olds.length,exp);assert.equal(cur.length,exp);assert.equal(before.records.filter(r=>r.sourceName==='Kalmyk Khanate').length,+(y>=1632&&y<=1771));
 assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,exp);assert.equal(after.overlays.filter(({record})=>isTarget(record)).length,0);
 assert.deepEqual(byId(after.records.filter(r=>isOther(r)&&!companion(r.sourceIndex,y))),byId(before.records.filter(r=>isOther(r)&&!companion(r.sourceIndex,y))),`other source rows ${y}`);
 const old=historicalYearFeatureCollection(before,true),now=historicalYearFeatureCollection(after,true);
 assert.deepEqual(now.features.filter(f=>featureOther(f)&&!companion(f.properties.sourceIndex,y)),old.features.filter(f=>featureOther(f)&&!companion(f.properties.sourceIndex,y)),`all other features ${y}`);
 if(companion(8450,y)){
  const prior=before.records.find(r=>r.sourceIndex===8450),current=after.records.find(r=>r.sourceIndex===8450);
  assert.ok(prior&&current);assert.equal(prior.geometryId,'a2dcdafbd66f8d8f3f9f401ceda42c466665e7adff576e416b859a950cb6e627');
  const expected=editorialSegments(prior).find(r=>r.from<=y&&r.to>=y);assert.ok(expected);
  const completed={...expected,id:sha256(JSON.stringify(['revision',8450,prior.sourceFrom,prior.sourceTo,expected.geometryId,expected.from,expected.to,expected.name]))};
  assert.deepEqual(current,completed);assert.deepEqual([current.from,current.to],y<=1633?[1588,1633]:[1634,1635]);
  assert.equal(current.nameRu,y<=1633?'Большие и Малые Ногаи (непроверенный сводный контур)':'Ногайские улусы (распад Большой Орды; непроверенный сводный контур)');
  assert.equal(current.geometryStatus,'candidate');assert.equal(current.role,'polity');assert.equal(current.geometryId,prior.geometryId);assert.deepEqual(nextPack.geometries[current.geometryId],pack.geometries[prior.geometryId]);
  const cf=now.features.find(f=>f.properties.sourceIndex===8450);assert.equal(cf.properties.historicalRevisionId,current.id);assert.deepEqual(cf.geometry,pack.geometries[prior.geometryId]);
 }
 assert.deepEqual(now.historicalCoverageGaps,old.historicalCoverageGaps);assert.deepEqual(now.historicalRejected,old.historicalRejected);assert.deepEqual(now.historicalTerritorialIssues,old.historicalTerritorialIssues);
 // Geometry, counts, and original source cells are unchanged for political map.
 assert.deepEqual(now.features.map(f=>[f.properties.sourceIndex,f.geometry]),old.features.map(f=>[f.properties.sourceIndex,f.geometry]));
 if(y>=1632&&y<=1635){assert.equal(before.records.find(r=>r.sourceIndex===8780).id,'8781b64821bda142113bbede5c06b2c07675ec5fb5bc8d33c15d94faac09aedd');preExisting++;}
 if(!exp)continue;
 const r=olds[0],x=cur[0],g=pack.geometries[r.geometryId];assert.deepEqual(x,segments(r).find(v=>v.from<=y&&v.to>=y));assert.deepEqual(nextPack.geometries[x.geometryId],g);
 const f=now.features.find(f=>f.properties.sourceIndex===r.sourceIndex);assert.ok(f);assert.deepEqual(f.geometry,g);for(const field of fields)assert.deepEqual(x[field],r[field]);
 if(y<1655){assert.equal(x.name,r.name);assert.equal(x.nameStatus,r.nameStatus);assert.equal(x.nameRu,r.nameRu);assert.deepEqual(x.review,r.review);unchangedBefore++;continue;}
 const v=kalmykChronologyReview(r,y,y);assert.ok(v);assert.equal(x.name,v.name);assert.equal(x.nameRu,expectedTitle(y));assert.equal(x.nameStatus,'reviewed');assert.equal(x.review.reasonRu,v.reasonRu);assert.deepEqual(x.review.sources,v.sources);assert.match(x.review.reasonRu,/юридический статус не определяет точную границу/);
 if(y<=1723){assert.match(x.review.reasonRu,/4 февраля 1655/);assert.match(x.review.reasonRu,/собственные улусные институты/);}
 else if(y===1724){assert.match(x.review.reasonRu,/19 февраля 1724/);}
 else if(y<=1770){assert.match(x.review.reasonRu,/22 февраля 1725/);assert.match(x.review.reasonRu,/не является датой нового территориального присоединения/);authority++;}
 else {assert.match(x.review.reasonRu,/19 октября и указом от 12 декабря 1771/);assert.match(x.review.reasonRu,/не самостоятельное ханство в конце года/);assert.match(x.review.reasonRu,/территория не переносится/);assert.equal(x.geometryStatus,'candidate');transition++;}
 changed++;seen.add(r.sourceIndex);
}
assert.equal(changed,117);assert.equal(preExisting,4);assert.equal(unchangedBefore,19);assert.equal(authority,46);assert.equal(transition,1);assert.deepEqual(seen,new Set(pins.keys()));
// Russian neighbor pins and geometry, including the 1771 hole, remain unchanged.
const russian=[{y:1771,source:10072,hash:'1418a6e465ed70591bef5a0db7286a3639f1ad31c467ebf412d26ef45db228e4'},{y:1772,source:10086,hash:'5d918c887914f52415f22485688236de23089ad0e92f1d23152c97f7be47df71'}];
for(const {y,source,hash} of russian){const p=base(y).pack,r=historicalYearState(p,y).records.find(x=>x.sourceIndex===source);assert.equal(r.geometryId,hash);if(actual)assert.deepEqual(historicalYearState(actual(y).pack,y).records.find(x=>x.sourceIndex===source),r);}
console.log(`Kalmyk authority: ${changed} annual cards; 3 exact source rows, 23 earlier content years unchanged; 1771 dated abolition with unchanged candidate geometry, all other political and optional shapes untouched. ${actual?'Generated comparison':'Actual editorial and map-adapter pass'}.`);
