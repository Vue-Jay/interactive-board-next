// node scripts/test-lektrus-russia-memel-context.mjs BASELINE_88b052
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalMemelContext} from '../src/lektrusHistoricalMemelContext.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let pack,file,count=0;
for(let y=1919;y<=1939;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(file!==b.file){file=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,file))),b);}
 const features=historicalYearFeatureCollection(historicalYearState(pack,y)).features.filter(f=>['Kingdom of Lithuania','Free City of Danzig'].includes(f.properties.sourceName));
 assert.equal(features.length,2,`${y}`);
 for(const f of features){
  const ctx=historicalRealmContext(f.properties.NAME,y);assert.ok(ctx,`${f.properties.NAME}/${y}`);
  if(y===1919){assert.match(ctx.description,/10 января 1920/);assert.match(ctx.description,/15 ноября 1920/);}
  else if(y<=1922){assert.match(ctx.description,/не входил в Вольный город Данциг/);}
  else if(y===1923){assert.match(ctx.description,/16 февраля/);assert.match(ctx.description,/13 марта/);}
  else if(y<=1935){assert.match(ctx.description,/1924–1935/);assert.match(ctx.description,/25 августа 1925/);assert.match(ctx.description,/GIS по карте 1929/);assert.match(ctx.description,/точная граница всех лет не доказана/);}
  else if(y<=1938){assert.match(ctx.description,/уже отсутствует/);assert.match(ctx.description,/не приёмка точной границы/);}
  else{assert.match(ctx.description,/22 марта 1939/);assert.match(ctx.description,/1 сентября 1939/);}
  assert.ok(ctx.sources.every(s=>s.url.startsWith('https://')));
  count++;
 }
}
assert.equal(count,42);
// Support the titles corrected by the prior 84-label package too.
for(const n of ['Kingdom of Lithuania','Republic of Lithuania','Литовская Республика','Lithuanian State (provisional institutions)','Литовское государство (временное устройство)','Free City of Danzig','Вольный город Данциг'])assert.ok(historicalMemelContext(n,1929));
for(const y of [1918,1940,2024,1929.5])assert.equal(historicalMemelContext('Lithuania',y),null);
for(const n of ['Union of Soviet Socialist Republics','Poland','Germany','Weimar Republic','Finland','Denmark'])assert.equal(historicalMemelContext(n,1929),null);
assert.ok(historicalRealmContext('Denmark',1948));assert.equal(historicalRealmContext('Denmark',1947),null);
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,years:'1919–1939',geometryChanged:0,scope:'dated context, not browser/geometry acceptance'},null,2));
