// Verify the map-facing historical names against the pinned baseline.
// node scripts/test-lektrus-russia-adjacent-chronology.mjs UPDATED_ATLAS BASELINE_ATLAS
// This is an annual data/adapter test, not physical browser or boundary QA.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearFeatureCollection,historicalYearState,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const [afterDir,beforeDir]=process.argv.slice(2);
assert.ok(afterDir&&beforeDir,'Pass updated and baseline atlas directories');
const atlas=dir=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
 assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
 let cached,pack;
 return year=>{
  const block=manifest.blocks.find(b=>b.from<=year&&b.to>=year);
  if(cached!==block.file){cached=block.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,cached))),block);}
  return historicalYearState(pack,year);
 };
};
const expected=[
 ["Serbia-Montenegro","Q37024",1992,2002,"Federal Republic of Yugoslavia","Союзная Республика Югославия","https://unterm.un.org/unterm2/en/view/unhq/0b3c64ba-d186-4140-be0d-bea8bf803d76"],
 ["Czech Republic","Q213",1992,1992,"Czech Republic (constituent republic of Czechoslovakia)","Чешская Республика (в составе ЧСФР)","https://www.psp.cz/docs/laws/1992/542.html"],
 ["Slovakia","Q33946",1992,1992,"Slovak Republic (constituent republic of Czechoslovakia)","Словацкая Республика (в составе ЧСФР)","https://www.slov-lex.sk/ezbierky/pravne-predpisy/SK/ZZ/1992/542/"],
 ["Turkish Republic of Northern Cyprus","Q23681",1976,1982,"Turkish Federated State of Cyprus (declared administration)","Турецкое федеративное государство Кипра (самопровозглашённая администрация)","https://digitallibrary.un.org/record/93485/files/S_RES_367%281975%29-EN.pdf"],
 ["Islamic Republic of Pakistan","Q843",1962,1963,"Republic of Pakistan","Республика Пакистан","https://molaw.gov.pk/SiteImage/Misc/files/Collections/1964.pdf#page=3"],
 ["Islamic Republic of Pakistan","Q843",1947,1955,"Pakistan (independent dominion)","Пакистан (независимый доминион)","https://www.legislation.gov.uk/ukpga/Geo6/10-11/30/section/1/enacted"],
 ["Republic of India","Q668",1947,1949,"India (independent dominion)","Индия (независимый доминион)","https://www.legislation.gov.uk/ukpga/Geo6/10-11/30/section/1/enacted"],
 ["Kingdom of Romania","Q203493",1947,1947,"Romania (transition to the People's Republic on 30 December)","Румыния (переход к народной республике 30 декабря)","https://mfinante.gov.ro/static/10/Mfp/prezentare/Albumministridefinante1859-2023_iunie2023.pdf#page=160"],
 ["Hungarian Republic","Q28",1920,1943,"Kingdom of Hungary (regency)","Венгерское королевство (регентство)","https://net.jogtar.hu/ezer-ev-torveny?docid=92000001.TV"],
 ["Pahlavi Dynasty","Q207991",1924,1924,"Qajar Iran (Reza Khan as prime minister)","Каджарский Иран (Реза-хан — глава правительства)","https://www.iranicaonline.org/articles/ahmad-shah-qajar-1909-1925-the-seventh-and-last-ruler-of-the-qajar-dynasty/"],
 ["Republics of the Soviet Union","Q236036",1920,1921,"Soviet republics before the formation of the USSR (source aggregate)","Советские республики до образования СССР (сводный контур источника)","https://www.prlib.ru/node/1417130"],
 ["Kingdom of Lithuania","Q1656775",1920,1939,"Republic of Lithuania","Литовская Республика","https://www.lrs.lt/sip/portal.show?p_k=2&p_r=35549"],
 ["Kingdom of Lithuania","Q1656775",1919,1919,"Lithuanian State (provisional institutions)","Литовское государство (временное устройство)","https://www6.lrs.lt/kronikos/pdf/j52c-51as-uijrF31754Lithuanian_Parliamentary_Mirror_No%204.pdf#page=10"],
 ["German Empire","Q43287",1919,1919,"German Republic (Weimar period)","Германская республика (Веймарский период)","https://www.bundestag.de/en/parliament/history/parliamentarism/empire"],
];
const before=atlas(beforeDir),after=atlas(afterDir);
const touchedIndices=new Set(),annualKeys=new Set(),changedYearSet=new Set();
for(const [source,qid,first,last,en,ru,citation] of expected){
 for(let y=first;y<=last;y++){
  const key=y+':'+source+':'+qid;
  assert.ok(!annualKeys.has(key),'Overlapping historical naming rules: '+key);
  annualKeys.add(key);changedYearSet.add(y);
 }
}
const geometryIdentity=r=>JSON.stringify([r.sourceIndex,r.sourceName,r.sourceWikidata,r.sourceFrom,r.sourceTo,r.role,r.geometryId]);
const geometryMap=s=>s.drawable.map(({record})=>geometryIdentity(record)).sort();
let annual=0,unchangedAnnualComparisons=0;
for(let y=1918;y<=2024;y++){
 const b=before(y),a=after(y);
 assert.deepEqual(geometryMap(a),geometryMap(b),'Historical geometry and original source rows changed in '+y);
 const bByGeometry=new Map(b.drawable.map(({record:r})=>[geometryIdentity(r),r]));
 const currentRules=expected.filter(r=>r[2]<=y&&y<=r[3]);
 for(const [source,qid,first,last,en,ru,citation] of currentRules){
  const found=a.drawable.filter(({record})=>record.sourceName===source&&record.sourceWikidata===qid);
  const old=b.drawable.filter(({record})=>record.sourceName===source&&record.sourceWikidata===qid);
  assert.equal(found.length,1,`${y} ${source} after`);
  assert.equal(old.length,1,`${y} ${source} before`);
  const curr=found[0].record,prev=old[0].record;
  assert.equal(geometryIdentity(curr),geometryIdentity(prev));
  assert.equal(curr.name,en);assert.equal(curr.nameRu,ru);assert.equal(curr.nameStatus,'reviewed');
  assert.notEqual(curr.name,prev.name);
  assert.ok(curr.review?.sources?.includes(citation),'Missing historical authority in '+source+': '+y);
  const displayed=historicalYearFeatureCollection(a).features.find(f=>f.properties.historicalRevisionId===curr.id);
  assert.equal(displayed?.properties.NAME,ru,'Map-facing annual display: '+source+': '+y);
  touchedIndices.add(curr.sourceIndex);annual++;
 }
 // No unlisted current source alters its name or verified status.
 for(const {record:r} of a.drawable){
  if(currentRules.some(([source,qid])=>r.sourceName===source&&r.sourceWikidata===qid))continue;
  const prev=bByGeometry.get(geometryIdentity(r));assert.ok(prev);
  assert.deepEqual([r.name,r.nameRu,r.nameStatus],[prev.name,prev.nameRu,prev.nameStatus],`${y} ${r.sourceName} accidental change`);
  unchangedAnnualComparisons++;
 }
}
assert.equal(annual,84);
console.log(JSON.stringify({annualCorrectedLabels:annual,uniqueSourceRows:touchedIndices.size,calendarYearsWithCorrection:changedYearSet.size,yearlyStateChecks:107,unchangedAnnualComparisons,geometry:'identical',scope:'names/status precision only, no historical border or physical browser claim'},null,2));
