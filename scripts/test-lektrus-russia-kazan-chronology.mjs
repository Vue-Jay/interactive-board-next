// Actual editorial/map-adapter comparison. Full generated run must use the
// previous package as baseline; unrelated records cannot change silently.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {historicalDatedGapCenters} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {editorialSegments,sha256} from './build-lektrus-historical-timeline.mjs';
import {kazanChronologyCuts,kazanChronologyReview} from './atlas-russia-kazan-chronology.mjs';
const [baseDir,outDir,flag,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length&&(!flag||flag==='--with-7537-review'||flag==='--combined-kazan-crimea-fourth'));
const combined=flag==='--combined-kazan-crimea-fourth';
const companion=(index,y,enabled=flag==='--with-7537-review'||combined)=>enabled&&index===7537&&y>=1482&&y<=1486;
// Every admitted Crimean record is independently verified by the companion
// full test, including exact revision IDs and the unchanged-content splits.
const crimeaCompanionRanges=new Map([
 [7475,[1475,1486]],
 [7569,[1487,1501]],
 [7684,[1502,1506]],
 [7766,[1507,1551]],
 [8153,[1552,1571]],
 [8305,[1572,1578]],
 [8358,[1579,1594]],
 [8491,[1595,1647]],
 [8972,[1648,1661]],
 [9078,[1662,1669]],
 [9125,[1670,1672]],
 [9150,[1673,1682]],
 [9227,[1683,1686]],
 [9293,[1687,1737]],
 [9734,[1738,1768]],
 [10041,[1769,1771]],
 [10099,[1772,1774]],
 [10155,[1775,1780]],
 [10215,[1781,1782]],
 [10230,[1783,1787]]
]);
const crimeaCompanion=(index,y,enabled=combined)=>{const span=crimeaCompanionRanges.get(index);return !!(enabled&&span&&y>=span[0]&&y<=span[1]);};
assert.ok(crimeaCompanion(7475,1475,true)&&crimeaCompanion(8153,1571,true));
assert.ok(!crimeaCompanion(7475,1474,true)&&!crimeaCompanion(8153,1572,true)&&!crimeaCompanion(7476,1475,true)&&!crimeaCompanion(7475,1480,false));
assert.ok(companion(7537,1482,true)&&companion(7537,1486,true));assert.ok(!companion(7537,1481,true)&&!companion(7537,1487,true)&&!companion(7538,1485,true)&&!companion(7537,1483,false));
const pins=new Map([
 [7214,[1450,1491,'a64efcc75b48609669cabbed0e4244c4bb631a3d76d471e03dd75222589e90f4','70cc4a1bfdcdac00ecfc3058d4c33575c88d79fdb1b8b54f4b4fe4e0a9fb73b1']],
 [7612,[1492,1501,'690a33584736ecfc724bb8bdfe952efd26549b198eb16b2e8c3f8b016c2b3993','b08e9cc308c88e988ef549db40ceea49a94355f4ba88eb9b0f3762c105de6958']],
 [7694,[1502,1546,'381e4d9c8a7cfe21032784990606879988ced4a50145c1d3a72ae96572c277f7','40efe2dc3406bf386e0db138f2b40d2cb978ee963d9b93e9bdec8342c9b1c4e2']],
 [8108,[1547,1551,'381e4d9c8a7cfe21032784990606879988ced4a50145c1d3a72ae96572c277f7','dc6c921861a850699a3e874b144706cca0a875c9ec3a550dc976ae4693f7f67f']],
 [8184,[1552,1555,'8bdd0a3e53ee73099c731ba19ca8069d6d11e863d12f37e43c5fe9874b0ab6cf','1fdcbc4ee2923965aacadea0a58b4fa0e96828a941095d065b9619792abfdee3']],
 [8202,[1556,1563,'eefa2ae68e7d6b3830735abfe8c9a9546ff0656a5a393c3a3940b9b17723e934','417cc9d18efef55e709cb135c935ba6baf25abfec165d2249641b5db05f0f77b']],
]);
const khan=new Set([7214,7612,7694,8108]);const russia=new Set([8184,8202]);
const isTarget=r=>pins.has(r.sourceIndex),byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
const fields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','entityId'];
const pt=[48.65277778,55.77027778];assert.ok(Math.abs(pt[0]-(48+39/60+10/3600))<1e-8&&Math.abs(pt[1]-(55+46/60+13/3600))<1e-8);
function reader(dir){const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));let cached,pack,block;return y=>{const b=m.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};}
const base=reader(baseDir),actual=outDir?reader(outDir):null;
const patchedPacks=new WeakMap(),segmentsById=new Map(),seen=new Set();let k=0,rus=0,pre=0,post=0,markers=0;
const title=y=>y===1487?'Казанское ханство (начало московского протектората, 1487)':y<=1494?'Казанское ханство (московский протекторат)':y<=1501?'Казанское ханство (оспариваемое московское влияние)':y<=1504?'Казанское ханство (возвращение Мухаммад-Амина, 1502)':y<=1506?'Казанское ханство (война с Москвой, 1505–1506)':y<=1518?'Казанское ханство (мир с Москвой после 1507)':y<=1520?'Казанское ханство (Шах-Али, московское влияние)':y===1521?'Казанское ханство (разрыв протектората, 1521)':y<=1530?'Казанское ханство (правители из династии Гиреев)':y<=1534?'Казанское ханство (Джан-Али, промосковское правительство)':y===1535?'Казанское ханство (смена правителя, 1535)':y<=1544?'Казанское ханство (Сафа-Гирей)':y<=1546?'Казанское ханство (борьба за престол, 1545–1546)':y<=1548?'Казанское ханство (возвращение Сафа-Гирея)':y<=1550?'Казанское ханство (регентство Сююмбике)':'Казанское ханство (Свияжск и переход Горной стороны, 1551)';
function segments(r){if(segmentsById.has(r.id))return segmentsById.get(r.id);
 assert.deepEqual([r.from,r.to,r.geometryId,r.id],pins.get(r.sourceIndex));assert.equal(r.from,r.sourceFrom);assert.equal(r.to,r.sourceTo);assert.equal(r.sourceName,khan.has(r.sourceIndex)?'Khanate of Kazan':'Tsardom of Russia');assert.equal(r.sourceWikidata,khan.has(r.sourceIndex)?'Q186537':'Q186096');assert.equal(r.geometryStatus,'candidate');assert.equal(r.nameStatus,'candidate');
 const next=editorialSegments(r).map(x=>({...x,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,x.geometryId,x.from,x.to,x.name]))}));
 assert.ok(next.length&&next[0].from===r.from&&next.at(-1).to===r.to);for(let i=1;i<next.length;i++)assert.equal(next[i-1].to+1,next[i].from);
 for(const row of next)for(const f of fields)assert.deepEqual(row[f],r[f]);
 for(const bad of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Not a polity'},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1}]){const wrong={...r,...bad};assert.deepEqual(kazanChronologyCuts(wrong),[]);assert.equal(kazanChronologyReview(wrong,r.from,r.from),null);}
 segmentsById.set(r.id,next);return next;}
function patch(pack,block){if(!patchedPacks.has(pack))patchedPacks.set(pack,validateHistoricalPack({...pack,records:pack.records.flatMap(r=>isTarget(r)?segments(r).filter(x=>x.from<=block.to&&x.to>=block.from):[r])},block));return patchedPacks.get(pack);}
for(let y=1439;y<=1564;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patch(pack,block),after=historicalYearState(nextPack,y);
 const originals=before.records.filter(isTarget),cur=after.records.filter(isTarget);
 const expK=y>=1450&&y<=1551?1:0,expR=y>=1552&&y<=1563?1:0;
 assert.equal(originals.filter(r=>khan.has(r.sourceIndex)).length,expK);assert.equal(originals.filter(r=>russia.has(r.sourceIndex)).length,expR);assert.equal(cur.length,expK+expR);assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,cur.length);
 const oldK=before.records.filter(r=>r.sourceName==='Khanate of Kazan');assert.equal(oldK.length,y>=1440&&y<=1551?1:0,`source count ${y}`);
 assert.deepEqual(byId(after.records.filter(r=>!isTarget(r)&&!companion(r.sourceIndex,y)&&!crimeaCompanion(r.sourceIndex,y))),byId(before.records.filter(r=>!isTarget(r)&&!companion(r.sourceIndex,y)&&!crimeaCompanion(r.sourceIndex,y))),`unrelated rows ${y}`);
 const oldFC=historicalYearFeatureCollection(before,true),newFC=historicalYearFeatureCollection(after,true);
 assert.deepEqual(newFC.features.filter(f=>!pins.has(f.properties.sourceIndex)&&!companion(f.properties.sourceIndex,y)&&!crimeaCompanion(f.properties.sourceIndex,y)),oldFC.features.filter(f=>!pins.has(f.properties.sourceIndex)&&!companion(f.properties.sourceIndex,y)&&!crimeaCompanion(f.properties.sourceIndex,y)),`other visible layers ${y}`);assert.deepEqual(newFC.historicalCoverageGaps,oldFC.historicalCoverageGaps);
 if(y>=1440&&y<=1486)pre++;
 for(const r of originals){
  const row=cur.find(x=>x.sourceIndex===r.sourceIndex);assert.ok(row);assert.deepEqual(row,segments(r).find(x=>x.from<=y&&x.to>=y));const g=pack.geometries[r.geometryId];assert.deepEqual(nextPack.geometries[row.geometryId],g);
  const f=newFC.features.find(x=>x.properties.sourceIndex===r.sourceIndex);assert.ok(f);assert.deepEqual(f.geometry,g);for(const field of fields)assert.deepEqual(row[field],r[field]);
  if(y<1487||y>=1558){assert.equal(row.name,r.name);assert.equal(row.nameStatus,r.nameStatus);assert.equal(row.nameRu,r.nameRu);assert.deepEqual(row.review,r.review);if(y>=1558)post++;continue;}
  const review=kazanChronologyReview(r,y,y);assert.ok(review);assert.equal(row.nameStatus,'reviewed');assert.equal(row.name,review.name);assert.equal(row.review.reasonRu,review.reasonRu);assert.deepEqual(row.review.sources,review.sources);assert.equal(f.properties.NAME,row.nameRu);assert.match(row.review.reasonRu,/Точный внутригодовой объём власти/);
  if(khan.has(r.sourceIndex)){assert.equal(row.nameRu,title(y));assert.ok(capitalInsideCountry([49.12,55.79],g));if(y===1487)assert.match(row.review.reasonRu,/не произошло одномоментное включение/);if(y===1521)assert.match(row.review.reasonRu,/Прекратился московский протекторат, а не Казанское ханство/);if(y===1551)assert.match(row.review.reasonRu,/Горная сторона/);k++;}
  else{assert.equal(row.name,'Tsardom of Russia');assert.equal(row.nameRu,'Русское царство');assert.ok(capitalInsideCountry([49.12,55.79],g));if(y===1552)assert.match(row.review.reasonRu,/не русский контроль в течение всего календарного года/);if(y>=1553&&y<=1556)assert.match(row.review.reasonRu,/сопротивление/);if(y===1557)assert.match(row.review.reasonRu,/последние крупные очаги/);rus++;}
  seen.add(r.sourceIndex);
 }
 const marker=historicalDatedGapCenters(y).filter(x=>x.id==='historical-center-rus-sviyazhsk-fort-1551');assert.equal(marker.length,y===1551?1:0,`marker ${y}`);
 if(y===1551){assert.deepEqual([marker[0].lon,marker[0].lat],pt);assert.ok(marker[0].sources.includes('https://whc.unesco.org/en/list/1525/maps/'));assert.match(marker[0].description,/не точной границей/);const owners=after.drawable.filter(({geometry})=>capitalInsideCountry(pt,geometry)).map(({record})=>record);assert.ok(owners.some(r=>khan.has(r.sourceIndex)));assert.ok(!owners.some(r=>r.name==='Tsardom of Russia'));markers++;}
 if(y===1552)assert.ok(after.drawable.some(({record,geometry})=>record.name==='Tsardom of Russia'&&capitalInsideCountry(pt,geometry)));
}
assert.equal(k,65);assert.equal(rus,6);assert.equal(pre,47);assert.equal(post,6);assert.equal(markers,1);assert.deepEqual(seen,new Set(pins.keys()));
console.log(`Kazan chronology: ${k} Kazan + ${rus} Russia annual cards = ${k+rus}; ${seen.size} pinned source rows; 47 pre-1487 and 6 later unaffected years; UNESCO Sviyazhsk 1551 unresolved locator. ${actual?'Generated comparison':'Actual editorial pass + real annual baseline geometry'}.`);
