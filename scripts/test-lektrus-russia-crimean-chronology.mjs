// Actual editorial/map-adapter verification on pinned annual source data;
// for full generated comparison use the prior package as baseline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {historicalDatedGapCenters} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {editorialSegments,sha256} from './build-lektrus-historical-timeline.mjs';
import {crimeanChronologyCuts,crimeanChronologyReview} from './atlas-russia-crimean-chronology.mjs';
const [baseDir,outDir,flag,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length&&(!flag||flag==='--combined-kazan-crimea-fourth'));
const combined=flag==='--combined-kazan-crimea-fourth';
// 7214's 1450–1486 content and 8202's 1558–1563 content stay intact,
// but their revision IDs/intervals necessarily split at the edited boundary.
// The separate Kazan full test checks all of these exact records and IDs.
const kazanCompanionRanges=new Map([
 [7214,[1450,1491]],
 [7612,[1492,1501]],
 [7694,[1502,1546]],
 [8108,[1547,1551]],
 [8184,[1552,1555]],
 [8202,[1556,1563]]
]);
const companion=(index,y,enabled=combined)=>{if(!enabled)return false;if(index===7537)return y>=1482&&y<=1486;const span=kazanCompanionRanges.get(index);return !!(span&&y>=span[0]&&y<=span[1]);};
assert.ok(companion(7214,1450,true)&&companion(7214,1491,true)&&companion(8202,1563,true)&&companion(7537,1486,true));
assert.ok(!companion(7214,1449,true)&&!companion(7214,1492,true)&&!companion(8202,1564,true)&&!companion(7537,1487,true)&&!companion(7538,1485,true)&&!companion(7214,1487,false));
const pins=new Map([
 [7475,[1475,1486,'4c1510d58dbcfa69277e1d1d35ccbd3bdd8352397c42464f28f7314fb8e1681e','808b09779de3f17844daadd922f41c2fe07d707bb95c596f07d1a165e8f10096']],
 [7569,[1487,1501,'320c5014ad1e4d0eed0bbb0980ee5cf635405cc6d83c651d35cd61b7332cf012','0b70d654fb875b3d7c521728eed4d3732e70336d2e34df93f8abb1adbfbe5a68']],
 [7684,[1502,1506,'f065191b943ee8a8d34bee74c077c54d1e44e06ba01b9ac40146d8d3fa0a4f53','0258faf305032843ebcc26cf9dd109d36a1c3b65e193a0071f809a202a2a4c60']],
 [7766,[1507,1551,'136e7ae1f9b0a9d10b4228c140dc196799d2b6ef19626c9a346c12a0edc51e98','c1ccc3b584a3b804e668d0407ac99600ca33eb2037688a9c5374e046d38f7fc1']],
 [8153,[1552,1571,'38d4b7ec39237362c8af269d65d0b7795364d6b698a49d450d8c00e718a14ec7','c9754e989eed6c67f580dccf9dc79b30ab887515f18371eb9fd5462c91547af6']],
 [8305,[1572,1578,'8ebc0328dabaf855f692c64a326b9a676db739a1100fdf14d3aff5f3be2c8e6c','acf66ceefc6e499fe977f1e9927aedac7fee06e227fec9f1049e48cb0fc9888a']],
 [8358,[1579,1594,'828d3784e97e59a0fb41d1c4b2fe1f84ae83495f1d1f54756b11f9a8e32d2cab','b84c094f7686dcabe997881c01996ec8929fbd80f0e1793071b429d49f2b20a0']],
 [8491,[1595,1647,'4972223de93ccd68a77219ea2592f9dcb76dc2d4cb480288abce0828135a8337','6ccb92aa110d7c511462509b2a2bd981ebac271e7649236c160b68f00cf8a14d']],
 [8972,[1648,1661,'291c35e456bc65b1b063d14c09f0e8c27b151bb6f1c45c2e3647e2dfd558ee8e','c0364ec234242c9118ebc1d1e68ffaa4558dda7268f4bba90429d09a2efe708a']],
 [9078,[1662,1669,'b5da9f0ae6a023f544ffb6fe9711dcefbc4d7f91efc659f98100703123cc8352','28e7215e239171953c0e1fd2d83090bd3180a0a06950b19e24d651517ac61418']],
 [9125,[1670,1672,'9ab0ed3a6e92de9ccbd43d3c65c77b1f8df0e39ea04b34a1d6074020e060cf3c','e5b7163aab33f1f7cc626bbdd3538d619fd5d437198b389a89beb3c0a6efc9af']],
 [9150,[1673,1682,'2be33098b0df2d1ebcb90b6af04cdf35dd53251919b41d9b9ba11b11651054d9','b88dd13021d23845a4fd50d8a61ff06a200644332e6762026157f3b47a311fba']],
 [9227,[1683,1686,'b5da9f0ae6a023f544ffb6fe9711dcefbc4d7f91efc659f98100703123cc8352','8b8da966ae9efbae278fda4eed1912c9b00f8693f354b6d7e9e8a5d06f5f96a7']],
 [9293,[1687,1737,'9ab0ed3a6e92de9ccbd43d3c65c77b1f8df0e39ea04b34a1d6074020e060cf3c','02818060f05b1b012a7313d93c1095075e4e0b8aaa0015c628b7d743c8d1248d']],
 [9734,[1738,1768,'163be3b1daa4ce54c16085f43e61892386e1a897acf7966def8d0dcc5c550053','e34991f0d1604b07cf351fbf4c0f18ab19f9397214d9d57d234445ddda465ce5']],
 [10041,[1769,1771,'a344bcc6812639fb9ec035bc42fafdd533ccc99aac5ebe5c8ca724be407e46bb','1f107c62bcecd27ab3f526693f69b593b384d276766acfbdfc5a2b0cf1ccef92']],
 [10099,[1772,1774,'7e3260db0e2c0582b79c6fa643f3e0dfe350ecfea8ec26086ff4eb0cd3e20cab','dc351f065f27147e75fce6bbea6d4e11f79f3276f79e0d9ac7467dc4983db17b']],
 [10155,[1775,1780,'c553b2d9bc611f4b5d8d6f4f1515241821fc7f0b6dab1624334317f4685f698b','a373bb3ecebc077a879ef9b4052616104437368fbb79678a4d3db53f304a4ffd']],
 [10215,[1781,1782,'c553b2d9bc611f4b5d8d6f4f1515241821fc7f0b6dab1624334317f4685f698b','a51d7821af32605bcfe46c3933372fee1a175442dea79b848328a52b680bdf24']],
 [10230,[1783,1787,'6536dbfa772721b4c31216e46bb61c95974843eba9ae1be058f6cd32f15e5bde','0c59d1bc7e7199114794311b2d8bae518145b0309a02e3d3d9eb7c1b0636f37d']],
]);
const crimea=new Set([...pins.keys()].filter(x=>x!==10230));const isTarget=r=>pins.has(r.sourceIndex),byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
const fields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','entityId'];
const scope=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-russia-scope.json',import.meta.url)));const a=scope.anchors.find(x=>x.id==='kerch');const pt=[a.lon,a.lat];assert.deepEqual(pt,[36.47,45.35]);const window=scope.expectedWindows.find(x=>x.anchor==='kerch'&&x.from===1775&&x.to===1782);assert.ok(window);assert.equal(window.pattern,'^Russian Empire$');
function reader(dir){const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));let cached,pack,block;return y=>{const b=m.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};}
const base=reader(baseDir),actual=outDir?reader(outDir):null;const patchedPacks=new WeakMap(),segmentsById=new Map(),seen=new Set();let c=0,rus=0,pre=0,post=0,markers=0;
const title=y=>y<=1477?'Крымское ханство (османская экспансия и борьба за власть, 1475–1477)':y<=1770?'Крымское ханство (османское верховенство)':y===1771?'Крымское ханство (военный переход, 1771)':y===1772?'Крымское ханство (Карасубазарский договор, 1772)':y===1773?'Крымское ханство (отдельный статус по договору 1772 г.)':y===1774?'Крымское ханство (договорное признание независимости, 1774)':y<=1776?'Крымское ханство (формальная независимость, российское влияние)':'Крымское ханство (Шагин-Гирей, формальная независимость)';
function segments(r){if(segmentsById.has(r.id))return segmentsById.get(r.id);
 assert.deepEqual([r.from,r.to,r.geometryId,r.id],pins.get(r.sourceIndex));assert.equal(r.from,r.sourceFrom);assert.equal(r.to,r.sourceTo);assert.equal(r.sourceName,crimea.has(r.sourceIndex)?'Crimean Khanate':'Russian Empire');assert.equal(r.sourceWikidata,crimea.has(r.sourceIndex)?'Q160440':'Q34266');assert.equal(r.geometryStatus,'candidate');assert.equal(r.nameStatus,'candidate');
 const next=editorialSegments(r).map(x=>({...x,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,x.geometryId,x.from,x.to,x.name]))}));
 assert.ok(next.length&&next[0].from===r.from&&next.at(-1).to===r.to);for(let i=1;i<next.length;i++)assert.equal(next[i-1].to+1,next[i].from);
 for(const row of next)for(const f of fields)assert.deepEqual(row[f],r[f]);
 for(const bad of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Not a polity'},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1}]){const wrong={...r,...bad};assert.deepEqual(crimeanChronologyCuts(wrong),[]);assert.equal(crimeanChronologyReview(wrong,r.from,r.from),null);}
 segmentsById.set(r.id,next);return next;}
function patch(pack,block){if(!patchedPacks.has(pack))patchedPacks.set(pack,validateHistoricalPack({...pack,records:pack.records.flatMap(r=>isTarget(r)?segments(r).filter(x=>x.from<=block.to&&x.to>=block.from):[r])},block));return patchedPacks.get(pack);}
for(let y=1450;y<=1788;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patch(pack,block),after=historicalYearState(nextPack,y);
 const originals=before.records.filter(isTarget),cur=after.records.filter(isTarget);const expC=y>=1475&&y<=1782?1:0,expR=y>=1783&&y<=1787?1:0;
 assert.equal(originals.filter(r=>crimea.has(r.sourceIndex)).length,expC);assert.equal(originals.filter(r=>r.sourceIndex===10230).length,expR);assert.equal(cur.length,expC+expR);assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,cur.length);
 assert.equal(before.records.filter(r=>r.sourceName==='Crimean Khanate').length,y<=1782?1:0,`source count ${y}`);
 assert.deepEqual(byId(after.records.filter(r=>!isTarget(r)&&!companion(r.sourceIndex,y))),byId(before.records.filter(r=>!isTarget(r)&&!companion(r.sourceIndex,y))),`unrelated rows ${y}`);
 const oldFC=historicalYearFeatureCollection(before,true),newFC=historicalYearFeatureCollection(after,true);
 assert.deepEqual(newFC.features.filter(f=>!pins.has(f.properties.sourceIndex)&&!companion(f.properties.sourceIndex,y)),oldFC.features.filter(f=>!pins.has(f.properties.sourceIndex)&&!companion(f.properties.sourceIndex,y)),`other visible layers ${y}`);assert.deepEqual(newFC.historicalCoverageGaps,oldFC.historicalCoverageGaps);
 if(y<1475)pre++;
 for(const r of originals){
  const row=cur.find(x=>x.sourceIndex===r.sourceIndex);assert.ok(row);assert.deepEqual(row,segments(r).find(x=>x.from<=y&&x.to>=y));const g=pack.geometries[r.geometryId];assert.deepEqual(nextPack.geometries[row.geometryId],g);
  const f=newFC.features.find(x=>x.properties.sourceIndex===r.sourceIndex);assert.ok(f);assert.deepEqual(f.geometry,g);for(const field of fields)assert.deepEqual(row[field],r[field]);
  if(y>=1785){assert.equal(row.name,r.name);assert.equal(row.nameStatus,r.nameStatus);assert.equal(row.nameRu,r.nameRu);assert.deepEqual(row.review,r.review);post++;continue;}
  const review=crimeanChronologyReview(r,y,y);assert.ok(review);assert.equal(row.nameStatus,'reviewed');assert.equal(row.name,review.name);assert.equal(row.review.reasonRu,review.reasonRu);assert.deepEqual(row.review.sources,review.sources);assert.equal(f.properties.NAME,row.nameRu);assert.match(row.review.reasonRu,/Исходный контур остаётся кандидатом/);
  assert.ok(capitalInsideCountry([33.86,44.75],g),'Bakhchisarai screening point');
  if(crimea.has(r.sourceIndex)){
   assert.equal(row.nameRu,title(y));assert.ok(!capitalInsideCountry(pt,g));if(y<=1477)assert.match(row.review.reasonRu,/1478 г\./);if(y>=1478&&y<=1770)assert.match(row.review.reasonRu,/собственную династию и местные институты/);if(y===1772)assert.match(row.review.reasonRu,/Керчи и Еникале/);if(y===1774)assert.match(row.review.reasonRu,/Статья XIX/);c++;
  }else{assert.equal(row.name,'Russian Empire');assert.equal(row.nameRu,'Российская империя');if(y===1783)assert.match(row.review.reasonRu,/8 \(19\) апреля 1783/);if(y===1784)assert.match(row.review.reasonRu,/Очаков остался у Порты/);rus++;}
  seen.add(r.sourceIndex);
 }
 const marker=historicalDatedGapCenters(y).filter(x=>x.id==='historical-center-rus-kerch-treaty-1772-1774');assert.equal(marker.length,y>=1773&&y<=1782?1:0,`marker ${y}`);
 if(marker.length){assert.deepEqual([marker[0].lon,marker[0].lat],pt);assert.match(marker[0].description,/не является восстановленной границей/);assert.ok(marker[0].sources.includes(window.source));const owners=after.drawable.filter(({geometry})=>capitalInsideCountry(pt,geometry)).map(({record})=>record);assert.ok(!owners.some(r=>r.name==='Russian Empire'||crimea.has(r.sourceIndex)),`open point ${y}`);markers++;}
}
assert.equal(c,308);assert.equal(rus,2);assert.equal(pre,25);assert.equal(post,3);assert.equal(markers,10);assert.deepEqual(seen,new Set(pins.keys()));
console.log(`Crimean historical status: ${c} khanate + ${rus} Russia annual cards = ${c+rus}; ${seen.size} pinned source rows; 25 pre-1475 and 3 later unchanged years; 10 Kerch locator years 1773–1782 geographically unresolved. ${actual?'Generated comparison':'Actual editorial pass + real annual baseline geometry'}.`);
