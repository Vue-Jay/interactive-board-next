// Real map-facing source cards and their dated historical status notices.
// node scripts/test-lektrus-russia-central-asia-context.mjs BASELINE_ATLAS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let cached,pack;
function cards(y){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(cached!==b.file){cached=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,b.file))),b);}
 return historicalYearFeatureCollection(historicalYearState(pack,y)).features;
}
function one(y,source){const found=cards(y).filter(f=>f.properties.sourceName===source);assert.equal(found.length,1,`${source}/${y}`);return found[0];}
// selectedRaw in LektrusMapAtlas.tsx uses properties.NAME.
const uiCtx=(y,source)=>historicalRealmContext(one(y,source).properties.NAME,y);
let count=0;
for(let y=1868;y<=1916;y++){
 const context=uiCtx(y,'Russian Empire');assert.ok(context,`Imperial context ${y}`);
 assert.match(context.description,/Бухарский эмират/);assert.match(context.description,/не означает прямого включения/);
 assert.match(context.description,/Хивинское ханство/);
 if(y<1873)assert.match(context.description,/до договора 1873 года/);
 if(y===1868||y===1873)assert.match(context.description,/переходный год/i);
 if(y>1873)assert.match(context.description,/под российским протекторатом/);
 assert.ok(context.sources.some(s=>s.url==='https://doi.org/10.11588/DATA/10064'));count++;
}
for(let y of [1918,1919])for(const name of ['Khanate of Khiva','Emirate of Bukhara']){
 const context=uiCtx(y,name);assert.ok(context,`${name}/${y}`);
 assert.match(context.title,/контур требует датировки/);
 assert.match(context.description,name==='Khanate of Khiva'?/1864–1872 годов/:/1864–1867 годов/);count++;
}
for(let y=1920;y<=1924;y++){
 const context=uiCtx(y,y<1922?'Republics of the Soviet Union':'Union of Soviet Socialist Republics');assert.ok(context,`Soviet ${y}`);
 if(y===1920)assert.match(context.description,/переходный/);
 else if(y===1924)assert.match(context.description,/27 октября 1924/);
 else assert.match(context.description,/формально самостоятельными/);
 count++;
}
assert.equal(count,58);
// Earlier/later contexts do not leak across historical periods, and existing
// Denmark behavior remains intact. First title-only package's new aliases
// must still reach the period context, even with no regenerated pack here.
for(let y of [1867,1917])assert.equal(historicalRealmContext('Russian Empire',y),null);
assert.equal(historicalRealmContext('Khanate of Khiva',1917),null);
assert.equal(historicalRealmContext('Emirate of Bukhara',1920),null);
const sov1925=historicalRealmContext('USSR',1925);assert.ok(sov1925);assert.doesNotMatch(sov1925.description,/Бухар|Хорезм/);assert.match(sov1925.title,/Рижск/);
assert.equal(historicalRealmContext('USSR',1940),null);
for(let name of ['Soviet republics before the formation of the USSR (source aggregate)','Советские республики до образования СССР (сводный контур источника)'])assert.ok(historicalRealmContext(name,1921));
assert.ok(historicalRealmContext('Denmark',1948));assert.equal(historicalRealmContext('Denmark',1947),null);
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');
assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,imperialYears:49,separatePolityCards1918To1919:4,earlySovietYears:5,geometryChanged:0,scope:'dated card context only, no browser/geometry acceptance'},null,2));
