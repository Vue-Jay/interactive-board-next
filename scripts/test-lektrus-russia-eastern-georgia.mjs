// Local focused gate: node ... BASELINE_ATLAS
// Full generated candidate gate: node ... BASELINE_ATLAS UPDATED_ATLAS
// No geometry correction/visual acceptance is implied by reviewed chronology.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {easternGeorgiaCuts,easternGeorgiaReview} from './atlas-russia-eastern-georgia.mjs';
import {deriveRussianAnnexationTransfers,editorialSegments,sha256} from './build-lektrus-historical-timeline.mjs';
import {combinedReviewFlag,isExpectedCompanionRevision} from './atlas-russia-combined-allowlist.mjs';
const [baselineDir,updatedDir,flag,...extra]=process.argv.slice(2);
assert.ok(!extra.length&&(!flag||flag===combinedReviewFlag),'Invalid combined test flag');
const combined=flag===combinedReviewFlag;
assert.ok(baselineDir,'Pass baseline and (optionally) updated atlas directories');
function atlas(dir){
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
 let cached,pack;
 return year=>{
  const block=manifest.blocks.find(b=>b.from<=year&&b.to>=year);
  if(cached!==block.file){
   cached=block.file;
   const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),block.sha256);
   pack=validateHistoricalPack(JSON.parse(bytes),block);
  }
  return historicalYearState(pack,year);
 };
}
const old=atlas(baselineDir),actual=updatedDir?atlas(updatedDir):null;
const sources=new Set([9799,9989,10014,10150,10439,10467,10523]);
const pts={tiflis:[44.8015,41.6938],gori:[44.114,41.982],telavi:[45.473,41.918],kutaisi:[42.696,42.266]};
const expected=(index,y)=>index===9989?'Кахетинское царство (объединение с Картли в 1762 г.)':
 y<1762?'Картлийское царство':y===1762?'Картлийское царство (объединение с Кахетией в 1762 г.)':
 y<=1782?'Картли-Кахетинское царство':y===1783?'Картли-Кахетинское царство (Георгиевский трактат 1783 г.)':
 y<=1800?'Картли-Кахетинское царство (под покровительством России)':y===1801?'Картли-Кахетинское царство (присоединение к России в 1801 г.)':
 'Российская империя — бывшее Картли-Кахетинское царство';
const identityFields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf'];
const found=new Set();let count=0;
let mergedId,kartliId;
const original=(year,index)=>old(year).drawable.find(({record})=>record.sourceIndex===index);
const targetYear=(s,y)=>[...new Set([s.from,...easternGeorgiaCuts(s).filter(c=>s.from<c&&c<=s.to),s.to+1])].sort((a,b)=>a-b).findLast(c=>c<=y);
for(let y=1743;y<=1803;y++){
 const baseline=old(y),present=actual?.(y);
 const sourceRecords=baseline.drawable.filter(({record})=>sources.has(record.sourceIndex));
 assert.equal(sourceRecords.length,y===1743||y===1803?0:y===1762?2:1,`source count ${y}`);
 if(present){
  // Everything outside the reviewed group must stay byte/geometry-identical
  // on the map in each tested year. Revision IDs of reviewed rows may split.
  const untouched=s=>s.records.filter(r=>!sources.has(r.sourceIndex)&&!isExpectedCompanionRevision('georgia',r.sourceIndex,y,combined)).map(r=>[r.id,r.geometryId]).sort();
  assert.deepEqual(untouched(present),untouched(baseline),`unrelated records ${y}`);
 }
 for(const source of sourceRecords){
  const r=source.record;
  const from=targetYear(r,y);
  const to=Math.min(r.to,...easternGeorgiaCuts(r).filter(c=>c>from).map(c=>c-1));
  const review=easternGeorgiaReview(r,from,to);
  assert.ok(review,`pinned source failed at ${y}/${r.sourceIndex}`);
  assert.equal(review.nameRu,expected(r.sourceIndex,y));
  assert.ok(review.sources.length>=2&&review.reasonRu&&review.reason);
  // The actual source identity is pinned, not inferred merely from name.
  assert.equal(easternGeorgiaReview({...r,geometryId:'0'.repeat(64)},from,to),null);
  assert.equal(easternGeorgiaReview({...r,sourceWikidata:'Qwrong'},from,to),null);
  assert.equal(easternGeorgiaReview({...r,sourceFrom:r.sourceFrom-1},from,to),null);
  // Focused local mode invokes the builder's actual editorial pass on
  // the complete pinned revision; the optional second directory verifies
  // it also survives normalization and full annual pack generation.
  const generated=present?.drawable.filter(({record})=>record.sourceIndex===r.sourceIndex);
  if(present)assert.equal(generated?.length,1,`${y} exact generated row`);
  const mapRow=present?generated[0].record:editorialSegments(r).find(row=>row.from<=y&&row.to>=y);
  assert.ok(mapRow);
  for(const field of identityFields)assert.deepEqual(mapRow[field],r[field],`${y} ${field}`);
  assert.equal(mapRow.nameStatus,'reviewed');
  assert.equal(mapRow.nameRu,review.nameRu);
  assert.equal(mapRow.name,review.name);
  if(present)assert.equal(mapRow.id,sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,from,to,review.name])));
  assert.equal(mapRow.entityId,review.entityId);
  assert.equal(mapRow.from,from);assert.equal(mapRow.to,to);
  assert.ok(review.sources.every(url=>mapRow.review.sources.includes(url)));
  const feature=historicalYearFeatureCollection({year:y,drawable:[{record:mapRow,geometry:source.geometry}],overlays:[],rejected:[],territorialIssues:[],coverageGaps:[]}).features[0];
  assert.equal(feature.properties.NAME,expected(r.sourceIndex,y));
  // Independent pinned geometries, not just label dictionaries, separate
  // the eastern kingdoms from Kutaisi and separate pre-union Kakheti.
  assert.equal(capitalInsideCountry(pts.kutaisi,source.geometry),false);
  if(r.sourceIndex===9989){assert.equal(capitalInsideCountry(pts.telavi,source.geometry),true);assert.equal(capitalInsideCountry(pts.tiflis,source.geometry),false);}
  else{
   assert.equal(capitalInsideCountry(pts.tiflis,source.geometry),true);
   assert.equal(capitalInsideCountry(pts.gori,source.geometry),true);
   assert.equal(capitalInsideCountry(pts.telavi,source.geometry),y>=1763);
   if(y<=1762){kartliId??=mapRow.entityId;assert.equal(mapRow.entityId,kartliId);}
   else if(y<=1801){mergedId??=mapRow.entityId;assert.equal(mapRow.entityId,mergedId);assert.notEqual(mergedId,kartliId);}
   else{assert.notEqual(mapRow.entityId,mergedId);assert.match(mapRow.review.reasonRu,/граница не подтверждена/);}
  }
  if(y===1795)assert.match(mapRow.review.reasonRu,/заняли Тифлис/);
  const imereti=baseline.drawable.find(({record})=>record.sourceName==='Kingdom of Imereti');
  assert.ok(imereti&&capitalInsideCountry(pts.kutaisi,imereti.geometry));
  found.add(r.sourceIndex);count++;
 }
}
assert.equal(count,60);assert.deepEqual(found,sources);
const oldKartli=original(1705,9427);assert.equal(oldKartli.record.entityId,kartliId);
const early=original(1734,9676).record;assert.equal(easternGeorgiaReview(early,early.from,early.to),null);
const later=old(1803).drawable.find(({record,geometry})=>record.sourceName==='Russian Empire'&&capitalInsideCountry(pts.tiflis,geometry));assert.ok(later);
// Re-run the existing component transfer gate on the exact three unchanged
// source geometries. Its containment condition deliberately rejects moving
// the complete 1802 contour into the Russian polygon, despite matching cities.
const raw=[];
for(const [year,index] of [[1802,10523],[1802,10509],[1803,10581]]){
 const {record:r,geometry}=original(year,index);
 assert.equal(sha256(JSON.stringify(geometry)),r.geometryId);
 raw[index]={properties:{Type:'POLITY',Name:r.sourceName,FromYear:r.sourceFrom,ToYear:r.sourceTo},geometry};
}
const gate=deriveRussianAnnexationTransfers(raw,[],[{source:10523,target:10509,witness:10581,from:1802,to:1802,
 names:[10523,10509,10581].map(i=>raw[i].properties.Name),
 hashes:[10523,10509,10581].map(i=>sha256(JSON.stringify(raw[i].geometry))),
 requiredAnchor:pts.tiflis,blockedAnchors:[pts.kutaisi],
 sources:['https://base.garant.ru/58101064/'],reasonRu:'1801: присоединение; gate only',
}]);
assert.deepEqual(gate.transfers,[]);assert.deepEqual(gate.exclusions,[]);
assert.deepEqual(gate.checks,[{source:10523,target:10509,from:1802,to:1802,status:'no-safe-component'}]);
console.log(`Eastern Georgia: ${count} annual candidate cards / ${found.size} pinned source records, separate 1762 pieces, 1783 treaty and 1801 transition. Exact 1802 transfer gate rejects; geometry remains open. ${actual?'Generated comparison':'Actual editorial pass + real annual baseline geometry'}.`);
