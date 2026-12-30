// A dated fortress/city locator, not a sovereign-area or a new boundary.
// This also pins the precise unchanged Ottoman candidate component on real annual packs.
// node scripts/test-lektrus-russia-azov-locator.mjs BASE_PACKS [NEW_PACKS]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack,validateHistoricalManifest,HISTORY_FIRST_YEAR,HISTORY_LAST_YEAR} from '../src/lektrusHistoricalTimeline.ts';
import {historicalDatedGapCenters,historicalCenterSources} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {sha256,componentHash,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
const [baseDir,outDir,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length);
const pt=[39.416951,47.1169197],museum='https://azovmuseum.ru/upload/medialibrary/6d3/ca5469ozusxtvqafzd2uyoiwm8n1oe5d.pdf#page=9';
const report1637='https://feb-web.ru/feb/irl/il0/i22/i22-2572.htm?cmd=p',primary1641='https://www.vostlit.info/Texts/rus7/Azov2/text.phtml?id=1668',letter1642='https://www.vostlit.info/Texts/Dokumenty/Rumanien/XV/1400-1420/Russ_Rum_II/21-40/22.htm';
const markerId=y=>y===1637?'historical-center-rus-azov-cossack-capture-1637':y>=1638&&y<=1640?'historical-center-rus-azov-cossack-control-1638-1640':y===1641?'historical-center-rus-azov-cossack-siege-1641':'historical-center-rus-azov-ottoman-return-1642';
const expectedMarkerRange=y=>y>=1638&&y<=1640?[1638,1640]:[y,y];
let markers=0;
for(let y=HISTORY_FIRST_YEAR;y<=HISTORY_LAST_YEAR;y++){
 if(y===0)continue;
 const active=historicalDatedGapCenters(y),atAzov=active.filter(c=>c.id.startsWith('historical-center-rus-azov-')||(/^Азов\b/u.test(c.title))||c.title.startsWith('Азов —')||(Math.abs(c.lon-pt[0])<0.015&&Math.abs(c.lat-pt[1])<0.015));
 assert.equal(atAzov.length,y>=1637&&y<=1642?1:0,`unique dated Azov locator ${y}`);
 if(!atAzov.length)continue;
 const [c]=atAzov;assert.equal(c.id,markerId(y));assert.equal(c.year,y);assert.deepEqual([c.from,c.to],expectedMarkerRange(y));assert.deepEqual([c.lon,c.lat],pt);assert.match(c.description,/современный городской ориентир/);assert.match(c.description,/не устанавливает границу крепости/);
 const urls=historicalCenterSources(c);assert.equal(c.url,urls[0]);assert.equal(urls.length,new Set(urls).size);assert.ok(urls.includes(museum));
 if(y===1637){assert.match(c.description,/переходный год/);assert.match(c.description,/сначала крепостью владели османы, затем казаки/);assert.match(c.description,/присоединения к Русскому государству не произошло/);assert.ok(urls.includes(report1637));}
 if(y>=1638&&y<=1640){assert.match(c.description,/оставался за казаками/);assert.match(c.description,/присоединения к Русскому государству не произошло/);assert.ok(urls.includes(report1637));}
 if(y===1641){assert.match(c.description,/осадили Азов, но не вернули крепость/);assert.match(c.description,/просьба не означала формального присоединения/);assert.ok(urls.includes(primary1641));}
 if(y===1642){assert.match(c.description,/Москва отказалась принять Азов/);assert.match(c.description,/22 мая/);assert.match(c.description,/28 мая/);assert.match(c.description,/османы вернулись в крепость/);assert.match(c.description,/переходный год/);assert.match(c.description,/не всему году/);assert.ok(urls.includes(letter1642));}
 markers++;
}
assert.equal(markers,6);
const pins=new Map([
 [8824,{from:1636,to:1639,part:29,count:30,geometryId:'f66b743dcb0270a419a9eb70a89564b3d5dca830bb8d29e601ea0aad2d73f1ed',id:'aa060f8d3ce15da51f7218f5241dc7252ca6094ac188342ad85a0a47e7eea79e'}],
 [8853,{from:1640,to:1644,part:28,count:29,geometryId:'f665390b38f8eaa62b6518176c34bcb7fd50d9c292407db2692b135c6a12aab2',id:'f69960f18698d448f0b1cc556d97bba7cb43165872750e3615cd067e7117eb34'}]
]);
const hash='500b7efa7b0317164a480e1170d8faeae52d17c9313503cb9e57ff00f3fc139e';
const bbox=[39.1145133972168,47.005828857421875,39.52638626098633,47.46647262573242];
function reader(dir){const m=validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);let file,pack;return y=>{const b=m.blocks.find(b=>b.from<=y&&y<=b.to);assert.ok(b);if(file!==b.file){file=b.file;const bytes=fs.readFileSync(path.join(dir,file));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return historicalYearState(pack,y);};}
const base=reader(baseDir),actual=outDir?reader(outDir):null;
function ownersAt(state){return state.drawable.filter(({geometry})=>capitalInsideCountry(pt,geometry));}
let controlYears=0,transitionYears=0;
for(let y=1636;y<=1644;y++){
 const prior=base(y),next=actual?actual(y):prior,index=y<=1639?8824:8853,pin=pins.get(index);
 assert.deepEqual(next.records,prior.records,`all annual candidates unchanged ${y}`);
 assert.deepEqual(historicalYearFeatureCollection(next,true),historicalYearFeatureCollection(prior,true),`all annual visible layers/gaps/rejected unchanged ${y}`);
 const oldOwners=ownersAt(prior),owners=ownersAt(next);assert.equal(oldOwners.length,1);assert.equal(owners.length,1);assert.deepEqual(owners,oldOwners);
 const [{record:r,geometry:g}]=owners;assert.equal(r.sourceIndex,index);assert.equal(r.sourceName,'Ottoman Empire');assert.equal(r.sourceWikidata,'Q12560');assert.equal(r.sourceSeshatId,'tr_ottoman_emp_2');assert.equal(r.name,'Ottoman Empire');assert.equal(r.id,pin.id);assert.equal(r.geometryId,pin.geometryId);assert.equal(r.role,'polity');assert.equal(r.geometryStatus,'candidate');assert.deepEqual([r.from,r.to,r.sourceFrom,r.sourceTo],[pin.from,pin.to,pin.from,pin.to]);
 assert.equal(sha256(JSON.stringify(g)),pin.geometryId);assert.equal(g.type,'MultiPolygon');assert.equal(g.coordinates.length,pin.count);const part=g.coordinates[pin.part];assert.equal(componentHash(part),hash);assert.ok(capitalInsideCountry(pt,{type:'Polygon',coordinates:part}));assert.equal(g.coordinates.filter(p=>capitalInsideCountry(pt,{type:'Polygon',coordinates:p})).length,1);
 const coords=part.flat();assert.deepEqual([Math.min(...coords.map(p=>p[0])),Math.min(...coords.map(p=>p[1])),Math.max(...coords.map(p=>p[0])),Math.max(...coords.map(p=>p[1]))],bbox);
 assert.ok(!next.overlays.some(({record,geometry})=>record.sourceWikidata==='Q1057292'&&capitalInsideCountry(pt,geometry)),`Don thematic contour must not imply fortress ${y}`);
 if(y===1637||y===1642)transitionYears++;
 if(y>=1638&&y<=1641)controlYears++;
}
assert.equal(transitionYears,2);assert.equal(controlYears,4);
console.log(`Azov fortress: ${markers} unique dated locators (2 transition years, 4 continuing control years), 2 pinned unchanged Ottoman source candidates/parts across 9 years 1636–1644; no sovereign polygon, no border transfer. ${actual?'Generated comparison':'Actual annual pack + map locator'} PASS.`);
