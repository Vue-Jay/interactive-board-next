// Focused local: node ... BASELINE_ATLAS
// Full annual validation: node ... BASELINE_ATLAS UPDATED_ATLAS [--combined-eastern-georgia-kazakh]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {historicalDatedGapCenters} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {kazakhChronologyCuts,kazakhChronologyReview} from './atlas-russia-kazakh-chronology.mjs';
import {editorialSegments,sha256} from './build-lektrus-historical-timeline.mjs';
import {combinedReviewFlag,isExpectedCompanionRevision} from './atlas-russia-combined-allowlist.mjs';
const [baselineDir,updatedDir,flag,...extra]=process.argv.slice(2);
assert.ok(baselineDir&&!extra.length&&(!flag||flag===combinedReviewFlag),'Pass baseline, optional updated atlas and exact combined flag');
const combined=flag===combinedReviewFlag;
assert.equal(isExpectedCompanionRevision('georgia',9597,1731,true),true);
assert.equal(isExpectedCompanionRevision('georgia',9597,1744,true),false);
assert.equal(isExpectedCompanionRevision('georgia',9597,1731,false),false);
assert.equal(isExpectedCompanionRevision('kazakh',10523,1802,true),true);
assert.equal(isExpectedCompanionRevision('kazakh',10523,1803,true),false);
assert.equal(isExpectedCompanionRevision('kazakh',1,1802,true),false);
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
const sources=new Set([9597,9720,9794,9842,9889,9908,9968,10001,10055,10109,10250,10282,10324,10430,10602,10649,10795,11100,11440]);
const expected=y=>y===1731?'Казахское ханство (присяга Абулхаира, 1731)':
 y===1740?'Казахское ханство (присяга Абулмамбета, 1740)':
 y<=1821?'Казахское ханство (различное подданство жузов)':
 y<=1823?'Казахские земли (реформа управления Средним жузом, 1822)':
 y<=1836?'Казахские земли (реформы жузов 1822–1824 гг.)':
 y<=1840?'Казахские земли (движение Кенесары с 1837 г.)':
 y===1841?'Казахские земли (избрание Кенесары ханом, 1841)':
 y<=1846?'Казахские земли (ханство Кенесары и имперское управление)':
 'Казахские земли (гибель Кенесары, 1847)';
const scope=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-russia-scope.json',import.meta.url)));
const anchor=scope.anchors.find(x=>x.id==='semey');
assert.deepEqual([anchor.lon,anchor.lat],[80.25,50.41]);
const window=scope.expectedWindows.find(x=>x.anchor==='semey'&&x.from===1782&&x.to===1847);
assert.ok(window);assert.equal(window.pattern,'^Russian Empire$');
const exactEmpire=new RegExp(window.pattern);
const identityFields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','entityId'];
const spanCache=new Map();let count=0,markerYears=0;
const found=new Set();
function mapLabel(record,geometry,year){return historicalYearFeatureCollection({year,drawable:[{record,geometry}],overlays:[],rejected:[],territorialIssues:[],coverageGaps:[]}).features[0].properties.NAME}
for(let y=1720;y<=1848;y++){
 const baseline=old(y),present=actual?.(y);
 const sourceRecords=baseline.drawable.filter(({record})=>sources.has(record.sourceIndex));
 assert.equal(sourceRecords.length,y===1720||y===1848?0:1,`source count ${y}`);
 if(present){
  const untouched=s=>s.records.filter(r=>!sources.has(r.sourceIndex)&&!isExpectedCompanionRevision('kazakh',r.sourceIndex,y,combined)).map(r=>[r.id,r.geometryId]).sort();
  assert.deepEqual(untouched(present),untouched(baseline),`unrelated rows ${y}`);
 }
 for(const source of sourceRecords){
  const r=source.record;
  if(!spanCache.has(r.id))spanCache.set(r.id,editorialSegments(r));
  const segments=spanCache.get(r.id);
  const editorial=segments.find(row=>row.from<=y&&row.to>=y);assert.ok(editorial);
  const current=present?.drawable.filter(({record})=>record.sourceIndex===r.sourceIndex);
  if(present)assert.equal(current.length,1,`one generated record ${y}`);
  const mapRow=present?current[0].record:editorial;
  for(const field of identityFields)assert.deepEqual(mapRow[field],r[field],`${y} ${field}`);
  assert.equal(mapRow.from,editorial.from);assert.equal(mapRow.to,editorial.to);
  if(present){
   assert.equal(mapRow.id,sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,editorial.from,editorial.to,editorial.name])));
   assert.deepEqual(current[0].geometry,source.geometry);
  }
  if(y<1731){
   // The original 1721–1730 title and evidence are untouched. Only the
   // first revision's interval gets shorter because of the 1731 boundary.
   assert.equal(mapRow.name,r.name);assert.equal(mapRow.nameRu,r.nameRu);
   assert.equal(mapRow.nameStatus,r.nameStatus);assert.deepEqual(mapRow.review,r.review);
   assert.equal(mapRow.to,1730);continue;
  }
  const review=kazakhChronologyReview(r,editorial.from,editorial.to);
  assert.ok(review&&review.sources.length>=2);
  assert.equal(kazakhChronologyReview({...r,geometryId:'0'.repeat(64)},editorial.from,editorial.to),null);
  assert.equal(kazakhChronologyReview({...r,sourceWikidata:'Qwrong'},editorial.from,editorial.to),null);
  assert.equal(kazakhChronologyReview({...r,sourceFrom:r.sourceFrom-1},editorial.from,editorial.to),null);
  assert.equal(mapRow.nameStatus,'reviewed');assert.equal(mapRow.name,review.name);assert.equal(mapRow.nameRu,expected(y));
  assert.equal(mapLabel(mapRow,source.geometry,y),expected(y));
  assert.match(mapRow.review.reasonRu,/Сводный исходный контур не является границей единой суверенной власти/);
  assert.ok(review.sources.every(url=>mapRow.review.sources.includes(url)));
  if(y===1731)assert.match(mapRow.review.reasonRu,/10 \(21\) октября/);
  if(y===1740)assert.match(mapRow.review.reasonRu,/Абулмамбета/);
  if(y===1822)assert.match(mapRow.review.reasonRu,/№ 29127/);
  if(y===1824)assert.match(mapRow.review.reasonRu,/31 января 1824/);
  if(y===1841)assert.match(mapRow.review.reasonRu,/не доказательство подчинения/);
  if(y===1847)assert.match(mapRow.review.reasonRu,/не устанавливает одномоментного присоединения/);
  found.add(r.sourceIndex);count++;
 }
 const marker=historicalDatedGapCenters(y).filter(x=>x.id==='historical-center-rus-semipalatinsk-city-gap');
 assert.equal(marker.length,y>=1782&&y<=1847?1:0,`dated locator ${y}`);
 if(marker.length){
  const p=[marker[0].lon,marker[0].lat];
  assert.deepEqual(p,[anchor.lon,anchor.lat]);assert.ok(marker[0].sources.length>=2);
  assert.match(marker[0].description,/с 1782 г. Семипалатинск — уездный город/);
  assert.match(marker[0].description,/не точная граница/);
  assert.ok(sourceRecords.length===1&&capitalInsideCountry(p,sourceRecords[0].geometry));
  // The actual source paints this approximate city point as Kazakh; the
  // new audit must continue to flag rather than accept a mixed label that
  // merely contains "Russian". No boundary or sovereign transfer is made.
  const covered=baseline.drawable.filter(({geometry})=>capitalInsideCountry(p,geometry));
  assert.ok(covered.some(({record})=>sources.has(record.sourceIndex))&&!covered.some(({record})=>exactEmpire.test(record.name)),`open Semipalatinsk ${y}`);
  if(present)assert.ok(!present.drawable.some(({record,geometry})=>exactEmpire.test(record.name)&&capitalInsideCountry(p,geometry)),`unexpected transfer ${y}`);
  markerYears++;
 }
}
assert.equal(count,117);assert.deepEqual(found,sources);assert.equal(markerYears,66);
const early=old(1720).drawable.find(({record})=>record.sourceName==='Kazakh Khanate').record;
assert.equal(kazakhChronologyCuts(early).length,0);assert.equal(kazakhChronologyReview(early,early.from,early.to),null);
assert.ok(!old(1848).drawable.some(({record})=>sources.has(record.sourceIndex)));
console.log(`Kazakh chronology: ${count} annual candidate cards / ${found.size} pinned source records, 10 pre-transition years unchanged in content, ${markerYears} city-locator years remain geographically open. ${actual?'Generated comparison':'Actual editorial pass + real annual baseline geometry'}.`);
