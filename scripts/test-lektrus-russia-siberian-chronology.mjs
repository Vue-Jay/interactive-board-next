// Focused local: node ... BASELINE_ATLAS. Full generated comparison: pass
// prior-package baseline and next atlas. No global or year-wide exception.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {editorialSegments,sha256} from './build-lektrus-historical-timeline.mjs';
import {siberianChronologyCuts,siberianChronologyReview} from './atlas-russia-siberian-chronology.mjs';
const [baseDir,outDir,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length);
const pins=new Map([
 [7084,[1429,1439,'89b74e65d357a40e45457dc3e11cf9a937c126c5304fd58deb759613f859663b','a82f3708564311bdc32b90e403a683865e195537aa36e04db0c75e8d92508b68']],
 [7182,[1440,1449,'53d6e8a5546b2aef373461657bb1a121d7a8d1c19f715cb7cc1539799b83aad6','4c4d1ab434051401d29c1fa3133cf3c2640c86509c20f9c507708fca85f57c31']],
 [7222,[1450,1474,'0a67801c14505f153f59badc4ff7f41dbf82dce1cb96068f95dec72c4664f59d','b77fa0bf3a4869457d8d1329d74153475eb25a5da0141c83dc1c47b2064a51ac']],
 [7489,[1475,1481,'e52f3b2a560539533a774758e3aa5bbb2d570f6e5d8a774bbda35e6dc76d383c','2130c871e38e081f234e7db991ec46af95e98cbbc633ea6a0c55ffdede1255bc']],
 [7552,[1482,1486,'1eae170b02fbbc9c2d6348a52710023b597dca6b17de840338c6c367731f6af2','22ae499b50df58736260f2f33787c5257afe0818c5c3fb4f964d0116635675b6']],
 [7556,[1487,1491,'c31a1bd4f65214ff01a57c058ee7a7f1b3bf8daf9136fb89819fa266a4e23800','7ec7510b326cc12c5242fe1edea9647b0b8eb17ffdc5e50caca21f6b482b32aa']],
 [7605,[1492,1496,'c31a1bd4f65214ff01a57c058ee7a7f1b3bf8daf9136fb89819fa266a4e23800','b95913467dd4200c0cba78333d6164b49c1670ce36ff5e4e58a2acb0bed370ff']],
 [7667,[1497,1520,'6107fb48ee887b6a98c254038e49b07b42d0582ed03e7146b0cb370abdd79dfc','56b4028faea57dff5bd5226bbdefb4b1aaeb8b8c30be34f59cb6ba5bd5adb3bd']],
 [7934,[1521,1555,'d1658348ff5c183cb9242aa9deb1120a7033646307e3be91fd1465043e99b22e','d8d7fb5d8fdae37a7c477904a40bd04c60f356b392d99f66beb23fe764d5297a']],
 [8236,[1556,1581,'996d33f37e924c534af502f33c1e371a73e0cd272c1cc77e2ee6eaf2ce8e770b','6b39a4c203cf87d8ffc9f3506753915f8d0daa92205fc5ee26fcb4ac3390ec3f']],
 [8387,[1582,1587,'51805a5811ffe026061676cd4f3c52faed8a3fcb45ef165183dd5e0a5cf655fe','a227964c99123069c64d3023e762b432d329c698a40d96732397626b42b11815']],
 [8406,[1582,1587,'beaf35ba718f6d921aa64d36623b4af2fc03e9b18fcb32e5c3216ce9dcabd83f','8bcd657a7e9612a1e414627e1f812173832cf7c46e84097420d9fe5b1dd93523']],
 [8427,[1588,1594,'fcae369914849959a18f99147108feb6a23b2fc6f84cf3c464a02fc53755512a','5323ea8505598e4780ac434fbd886ce191d71cfad7a61d84821bf3fb9422ceae']],
 [8464,[1595,1599,'18ed99018e5ed1139aa2ccda300f940beee3fba39501cb70ce6663bb426d58fe','25962c69c543f118d899896d5d81af9c2d27f132fa7fa94dacc49d19f8b51479']],
]);
const sibir=new Set([...pins.keys()].filter(x=>x<=8387));
const russian=new Set([8406,8427,8464]);
const isTarget=r=>pins.has(r.sourceIndex);
const byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
const fields=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf','entityId'];
function packReader(dir){
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));let cached,pack,block;
 return year=>{const b=manifest.blocks.find(b=>b.from<=year&&b.to>=year);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};
}
const base=packReader(baseDir),actual=outDir?packReader(outDir):null;
const patchedPacks=new WeakMap(),segmentsById=new Map(),seen=new Set();let sCount=0,rCount=0,openAfter=0;
function expectedName(y){return y<=1494?'Сибирские владения (тюменский этап)':y===1495?'Сибирские владения (смена власти, 1495)':y<=1554?'Сибирское ханство (Тайбугиды, Кашлык)':y<=1556?'Сибирское ханство (соглашение Едигера с Москвой, 1555)':y<=1562?'Сибирское ханство (данническая зависимость от Москвы)':y===1563?'Сибирское ханство (возвращение Шибанидов, 1563)':y<=1570?'Сибирское ханство (Шибаниды, меняющиеся отношения с Москвой)':y<=1573?'Сибирское ханство (соглашение и разрыв, 1571–1573)':y<=1580?'Сибирское ханство (Кучум, конфликт с Москвой)':y<=1582?'Сибирское ханство (поход Ермака и переход 1581–1582 гг.)':y<=1584?'Сибирские улусы (после потери Кашлыка)':'Сибирские улусы (борьба за прежний центр, 1585–1587)';}
function segments(r){
 if(segmentsById.has(r.id))return segmentsById.get(r.id);
 assert.deepEqual([r.sourceFrom,r.sourceTo,r.geometryId,r.id],pins.get(r.sourceIndex));assert.equal(r.from,r.sourceFrom);assert.equal(r.to,r.sourceTo);
 assert.equal(r.sourceName,sibir.has(r.sourceIndex)?'Khanate of Sibir':'Tsardom of Russia');assert.equal(r.sourceWikidata,sibir.has(r.sourceIndex)?'Q190513':'Q186096');assert.equal(r.geometryStatus,'candidate');assert.equal(r.nameStatus,'candidate');
 const next=editorialSegments(r).map(x=>({...x,id:sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,x.geometryId,x.from,x.to,x.name]))}));
 assert.ok(next.length>0&&next[0].from===r.from&&next.at(-1).to===r.to);
 for(let i=1;i<next.length;i++)assert.equal(next[i-1].to+1,next[i].from);
 for(const row of next)for(const f of fields)assert.deepEqual(row[f],r[f]);
 for(const bad of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Not a polity'},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1}]){const wrong={...r,...bad};assert.deepEqual(siberianChronologyCuts(wrong),[]);assert.equal(siberianChronologyReview(wrong,r.from,r.from),null);}
 segmentsById.set(r.id,next);return next;
}
function patch(pack,block){if(!patchedPacks.has(pack))patchedPacks.set(pack,validateHistoricalPack({...pack,records:pack.records.flatMap(r=>isTarget(r)?segments(r).filter(x=>x.from<=block.to&&x.to>=block.from):[r])},block));return patchedPacks.get(pack);}
for(let y=1428;y<=1600;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patch(pack,block),after=historicalYearState(nextPack,y);
 const originals=before.records.filter(isTarget),cur=after.records.filter(isTarget);
 const expectedS=y>=1429&&y<=1587?1:0,expectedR=y>=1582&&y<=1599?1:0;
 assert.equal(originals.filter(r=>sibir.has(r.sourceIndex)).length,expectedS,`source Siberia ${y}`);assert.equal(originals.filter(r=>russian.has(r.sourceIndex)).length,expectedR,`source Russia ${y}`);
 assert.equal(cur.length,expectedS+expectedR);assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,cur.length);
 // The combined third package also has one exact five-year Vladimir-Suzdal role correction.
 // Its own dedicated test proves geometry, identity and complete Moscow cover.
 // Only that exact source/year is excluded in generated-comparison mode.
 const companion=index=>Boolean(actual)&&y>=1482&&y<=1486&&index===7537;
 if(companion(7537)){
  const oldCompanion=before.records.find(r=>r.sourceIndex===7537),newCompanion=after.records.find(r=>r.sourceIndex===7537);
  assert.equal(oldCompanion.role,"polity");assert.equal(newCompanion.role,"settlement");
  assert.equal(newCompanion.id,oldCompanion.id);assert.equal(newCompanion.geometryId,oldCompanion.geometryId);
 }
 assert.deepEqual(byId(after.records.filter(r=>!isTarget(r)&&!companion(r.sourceIndex))),byId(before.records.filter(r=>!isTarget(r)&&!companion(r.sourceIndex))),`unrelated rows ${y}`);
 const oldFC=historicalYearFeatureCollection(before,true),newFC=historicalYearFeatureCollection(after,true);
 assert.deepEqual(newFC.features.filter(f=>!pins.has(f.properties.sourceIndex)&&!companion(f.properties.sourceIndex)),oldFC.features.filter(f=>!pins.has(f.properties.sourceIndex)&&!companion(f.properties.sourceIndex)),`other visible layers ${y}`);
 assert.deepEqual(newFC.historicalCoverageGaps,oldFC.historicalCoverageGaps);
 for(const r of originals){
  const row=cur.find(x=>x.sourceIndex===r.sourceIndex);assert.ok(row);assert.deepEqual(row,segments(r).find(x=>x.from<=y&&x.to>=y));const g=pack.geometries[r.geometryId];assert.deepEqual(nextPack.geometries[row.geometryId],g);
  const f=newFC.features.find(x=>x.properties.sourceIndex===r.sourceIndex);assert.ok(f);assert.deepEqual(f.geometry,g);
  for(const key of fields)assert.deepEqual(row[key],r[key]);
  if(y===1599){assert.equal(row.to,1599);assert.equal(row.from,1599);assert.equal(row.name,r.name);assert.equal(row.nameStatus,r.nameStatus);assert.equal(row.nameRu,r.nameRu);assert.deepEqual(row.review,r.review);continue;}
  const review=siberianChronologyReview(r,y,y);assert.ok(review);assert.equal(row.nameStatus,'reviewed');assert.equal(row.name,review.name);assert.equal(row.review.reasonRu,review.reasonRu);assert.deepEqual(row.review.sources,review.sources);assert.equal(f.properties.NAME,row.nameRu);
  if(sibir.has(r.sourceIndex)){
   assert.equal(row.nameRu,expectedName(y));assert.match(row.review.reasonRu,/не является независимо установленной границей/);
   assert.ok(capitalInsideCountry([70,71],g),'Arctic source check');
   assert.equal(capitalInsideCountry([65.54,57.15],g),y<=1581);assert.equal(capitalInsideCountry([68.25,58.2],g),y<=1581);
   if(y===1555)assert.match(row.review.reasonRu,/1557 г\./);if(y===1563)assert.match(row.review.reasonRu,/Муртазы и Кучума/);if(y>=1571&&y<=1573)assert.match(row.review.reasonRu,/1572 или 1573 г\./);if(y>=1581&&y<=1582)assert.match(row.review.reasonRu,/занятие сибирского центра к 1582/);
   if(y>=1585)assert.match(row.review.reasonRu,/исходный сибирский контур исчезает/);sCount++;
  }else if(russian.has(r.sourceIndex)){
   assert.equal(row.name,'Tsardom of Russia');assert.equal(row.nameRu,'Русское царство');assert.match(row.review.reasonRu,/не прошли независимую проверку/);
   assert.ok(capitalInsideCountry([65.54,57.15],g));assert.ok(capitalInsideCountry([68.25,58.2],g));
   // The approximate Isker site is still under the imported Russian fill;
   // that is a documented attribution uncertainty, NOT an invented boundary.
   assert.ok(capitalInsideCountry([68.52,58.149],g));
   if(y>=1585&&y<=1587)assert.match(row.review.reasonRu,/Сейдяк/);
   if(y>=1588&&y<=1597)assert.match(row.review.reasonRu,/продолжал сопротивление/);
   if(y===1598){assert.match(row.review.reasonRu,/не устанавливает его гибель/);assert.ok(row.review.sources.includes('https://docs.historyrussia.org/ru/nodes/344762'));}
   rCount++;
  }
  seen.add(r.sourceIndex);
 }
 if(y>=1588&&y<=1598){assert.ok(!after.records.some(r=>r.sourceName==='Khanate of Sibir'));openAfter++;}
}
assert.equal(sCount,159);assert.equal(rCount,17);assert.equal(openAfter,11);assert.deepEqual(seen,new Set(pins.keys()));
console.log(`Western Siberia: ${sCount} Siberian annual cards + ${rCount} Russian cards = ${sCount+rCount}, ${seen.size} pinned source records; 11 no-polygon years 1588–1598 expressly unresolved; all geometries/other rows unchanged. ${actual?'Generated comparison':'Actual editorial pass + real annual baseline geometry'}.`);
