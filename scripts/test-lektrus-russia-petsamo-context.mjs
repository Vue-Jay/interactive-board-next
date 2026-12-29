// node scripts/test-lektrus-russia-petsamo-context.mjs BASELINE_ATLAS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalPetsamoContext} from '../src/lektrusHistoricalPetsamoContext.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let cache,pack,count=0;
for(let y=1918;y<=1947;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(cache!==b.file){cache=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,b.file))),b);}
 const f=historicalYearFeatureCollection(historicalYearState(pack,y)).features.filter(f=>f.properties.sourceName==='Republic of Finland');assert.equal(f.length,1,`${y}`);
 const ctx=historicalRealmContext(f[0].properties.NAME,y);assert.ok(ctx,`${f[0].properties.NAME}/${y}`);
 if(y<=1919){assert.match(ctx.description,/позднее.*14 октября 1920/);assert.match(ctx.description,/31 декабря/);}
 else if(y===1920)assert.match(ctx.title,/переходный 1920/);
 else if(y<=1939){assert.match(ctx.description,/именно 1927 года/);assert.match(ctx.description,/недостаёт территории/);if(y===1939)assert.match(ctx.description,/линия|линию военного контроля/);}
 else if(y===1940)assert.match(ctx.description,/Рыбачьего и Среднего/);
 else if(y<=1943)assert.match(ctx.description,/не равнозначны юридической/);
 else if(y===1944)assert.match(ctx.description,/19 сентября 1944/);
 else if(y<1947)assert.match(ctx.description,/послевоенное межевание/);
 else{assert.match(ctx.description,/3 февраля.*18 апреля/);assert.match(ctx.description,/15 сентября/);}
 count++;
}
assert.equal(count,30);
for(let y of [1917,1948,2024,1920.5])assert.equal(historicalPetsamoContext('Finland',y),null);
for(let name of ['USSR','Russia','Sweden','Kingdom of Norway','Denmark','Poland'])assert.equal(historicalPetsamoContext(name,1927),null);
for(let alias of ['Finland','Republic of Finland','Финляндия','Финляндская Республика'])assert.ok(historicalPetsamoContext(alias,1927));
assert.ok(historicalRealmContext('Denmark',1948));assert.equal(historicalRealmContext('Denmark',1947),null);
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,finlandYears:'1918–1947',geometryChanged:0,scope:'dated context, not browser/geometry acceptance'},null,2));
