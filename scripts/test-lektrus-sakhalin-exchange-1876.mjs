// Actual pinned source gate and map-facing annual adapter test.
// node scripts/test-lektrus-sakhalin-exchange-1876.mjs SOURCE.geojson AFTER BASELINE
// Omitted or uncertain islands are not reconstructed; no browser claim.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import {createHash} from 'node:crypto';
import polygonClipping from 'polygon-clipping';
import {deriveSakhalinExchange1876,PINNED_SOURCE_SHA256,componentHash} from './build-lektrus-historical-timeline.mjs';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const [sourceFile,updated,baseline]=process.argv.slice(2);
assert.ok(sourceFile&&updated&&baseline,'Pass pinned source and generated atlas directories');
const hash=createHash('sha256');for await(const chunk of fs.createReadStream(sourceFile))hash.update(chunk);assert.equal(hash.digest('hex'),PINNED_SOURCE_SHA256);
// Read only 1876 active source records and the two exact later witnesses.
// Source format is immutable because the whole input was hash-verified.
const raw=[];let sourceIndex=-1;
for await(const line of readline.createInterface({input:fs.createReadStream(sourceFile)})){
 if(!line.trimStart().startsWith('{ "type": "Feature"'))continue;
 sourceIndex++;
 const h=line.slice(0,2000),from=Number(h.match(/"FromYear":\s*(-?\d+)/)?.[1]),to=Number(h.match(/"ToYear":\s*(-?\d+)/)?.[1]);
 assert.ok(Number.isInteger(from)&&Number.isInteger(to));
 if(from<=1876&&to>=1876||[11955,11959].includes(sourceIndex))raw[sourceIndex]=JSON.parse(line.trim().replace(/,$/,''));
}
const gates=deriveSakhalinExchange1876(raw);
const expectedMoves=[[11882,11915,19],[11915,11882,16],[11915,11882,17],[11915,11882,18],[11915,11882,19]];
assert.deepEqual(gates.transfers.map(t=>[t.source,t.target,t.part]),expectedMoves);
assert.equal(gates.exclusions.length,5);
assert.ok(gates.transfers.every(t=>t.from===1876&&t.to===1876));
assert.ok(gates.checks[0].islandSymmetricDifferenceFraction<0.0075);
const reject=(result,reason)=>{
 assert.equal(result.exclusions.length,0);assert.equal(result.transfers.length,0);
 assert.equal(result.checks[0].status,'no-safe-bilateral-exchange');assert.ok(result.checks[0].reason.startsWith(reason));
};
// Any one blocked half invalidates the entire bilateral correction.
reject(deriveSakhalinExchange1876(raw,[[11915,30,1876,[18],'fixture','fixture','https://example.com',1876]]),'previously-excluded-component');
const wrong=[...raw];wrong[11959]={...raw[11959],geometry:raw[11955].geometry};
reject(deriveSakhalinExchange1876(wrong),'source-mismatch');
const third=[...raw];third.push({type:'Feature',properties:{Type:'POLITY',Name:'Fixture',FromYear:1876,ToYear:1876},geometry:{type:'Polygon',coordinates:raw[11915].geometry.coordinates[17]}});
reject(deriveSakhalinExchange1876(third),'recipient-or-third-polity-overlap');
const json=(dir,file)=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
const atlas=dir=>{
 const m=json(dir,'manifest.json');assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
 let cached,pack;
 return y=>{const b=m.blocks.find(b=>b.from<=y&&b.to>=y);if(cached!==b.file){cached=b.file;pack=validateHistoricalPack(json(dir,b.file),b);}return historicalYearState(pack,y);};
};
const after=atlas(updated),before=atlas(baseline);
const changed=new Set([11882,11915]);
const identity=r=>JSON.stringify([r.sourceIndex,r.sourceName,r.sourceWikidata,r.sourceFrom,r.sourceTo,r.role,r.geometryId]);
const geometries=(state,skip=false)=>state.drawable.filter(x=>!skip||!changed.has(x.record.sourceIndex)).map(x=>identity(x.record)).sort();
const get=(state,source)=>{const a=state.drawable.filter(x=>x.record.sourceIndex===source);assert.equal(a.length,1);return a[0];};
for(let y=1870;y<=1880;y++)assert.deepEqual(geometries(after(y),y===1876),geometries(before(y),y===1876),'Unrelated annual drawable geometry changed '+y);
for(const source of changed){
 const transitional=get(after(1875),source).record;
 assert.equal(transitional.from,1875);assert.equal(transitional.to,1875);
 assert.ok(transitional.review.reasonRu.includes('переходный'));
 assert.ok(transitional.review.sources.includes('https://www.prlib.ru/history/619225'));
 assert.equal(transitional.geometryId,get(before(1875),source).record.geometryId);
}
const old=before(1876),now=after(1876);
const bJp=get(old,11882),bRu=get(old,11915),aJp=get(now,11882),aRu=get(now,11915);
const polygons=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
const area=g=>g.reduce((n,p)=>n+p.reduce((a,r,i)=>a+(i===0?1:-1)*Math.abs(r.slice(1).reduce((sum,q,j)=>sum+r[j][0]*q[1]-q[0]*r[j][1],0))/2,0),0);
const eps=1e-8;
const unionOld=polygonClipping.union(polygons(bJp.geometry),polygons(bRu.geometry));
const unionNew=polygonClipping.union(polygons(aJp.geometry),polygons(aRu.geometry));
assert.ok(area(polygonClipping.difference(unionOld,unionNew))<eps,'Lost old land');
assert.ok(area(polygonClipping.difference(unionNew,unionOld))<eps,'Added new land');
assert.ok(area(polygonClipping.intersection(polygons(aJp.geometry),polygons(aRu.geometry)))<eps,'New overlap');
for(const [from,to,part] of expectedMoves){
 const polygon=raw[from].geometry.coordinates[part];
 const dst=get(now,to),src=get(now,from);
 assert.ok(dst.record.geometryParts.some(p=>p.index===from&&p.part===part));
 assert.ok(!src.record.geometryParts.some(p=>p.index===from&&p.part===part));
 assert.ok(area(polygonClipping.difference(polygon,...polygons(dst.geometry)))<eps,'Missing moved land');
 assert.ok(area(polygonClipping.intersection(polygon,polygons(src.geometry)))<eps,'Old owner retained');
 assert.ok(dst.record.review.sources.includes('https://www.mofa.go.jp/region/europe/russia/territory/edition92/period2.html'));
}
// Mainland/eastern uncertain island stays unchanged, and the counterpart's
// four demonstrated witness components are exact, not proximity-only claims.
assert.ok(aJp.record.geometryParts.some(p=>p.index===11882&&p.part===20));
assert.ok(!aRu.record.geometryParts.some(p=>p.index===11882&&p.part===20));
for(let part=16;part<=19;part++)assert.equal(componentHash(raw[11915].geometry.coordinates[part]),componentHash(raw[11959].geometry.coordinates[part+3]));
const map=historicalYearFeatureCollection(now);
const p=[142.733,46.965];
assert.ok(capitalInsideCountry(p,map.features.find(f=>f.properties.historicalRevisionId===aRu.record.id).geometry));
assert.ok(!capitalInsideCountry(p,map.features.find(f=>f.properties.historicalRevisionId===aJp.record.id).geometry));
console.log(JSON.stringify({exchangedSourceComponents:5,sakhalinMainIslandComponents:1,kurilSourceComponents:4,correctedAnnualPoliticalCards:2,transitionalCardsWithWarning:2,annualComparisons:11,wholeIslandWitnessFraction:gates.checks[0].islandSymmetricDifferenceFraction,negativeTests:3,scope:'1876 generalized attribution only; existing land preserved; precise coastline, unresolved east cell and omitted islands open'},null,2));
