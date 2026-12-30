// node scripts/test-lektrus-russia-bukovina-context.mjs BASELINE_88b052
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalBukovinaContext} from '../src/lektrusHistoricalBukovinaContext.ts';
import {historicalDatedGapCenters} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let pack,file,count=0,markers=0;
for(let y=1918;y<=1949;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(file!==b.file){file=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,file))),b);}
 const features=historicalYearFeatureCollection(historicalYearState(pack,y)).features.filter(f=>f.properties.historicalRole==='polity');
 const active=features.filter(f=>historicalBukovinaContext(f.properties.sourceName,y));
 assert.equal(active.length,y<1919||y>1947?0:y<1940||y===1945||y===1946?1:2,`${y} ${active.map(f=>f.properties.sourceName)}`);
 for(const f of active){
  const ctx=historicalBukovinaContext(f.properties.sourceName,y);assert.ok(ctx);assert.match(ctx.title,/Герца/);
  assert.ok(ctx.sources.length>=2&&ctx.sources.every(s=>s.url.startsWith('https://')));
  if(y<=1939){assert.match(ctx.description,/Дорохой/);assert.match(ctx.description,/1930 года/);assert.match(ctx.description,/не в Бессарабию/);}
  else if(y===1940){assert.match(ctx.description,/28 июня/);assert.match(ctx.description,/не названная в тексте ноты/);assert.match(ctx.description,/не фронт 1942 года/);assert.match(ctx.description,/целиком нельзя/);}
  else if(y===1941){assert.match(ctx.description,/№790/);assert.match(ctx.description,/4 сентября 1941/);assert.match(ctx.description,/Военный и правовой статус различны/);}
  else if(y===1942||y===1943){assert.match(ctx.description,/румынская провинциальная администрация/);assert.match(ctx.description,/Немецкая заливка/);assert.match(ctx.description,/Не означает немецкий суверенитет/);assert.match(ctx.description,y===1942?/налоговый округ Герцы/:/решение суда Дорохоя/);}
  else if(y===1944){assert.match(ctx.description,/12 сентября/);assert.match(ctx.description,/неизменной линией/);}
  else if(y===1945||y===1946){assert.match(ctx.description,/отдельным государством/);assert.match(ctx.description,/1 июля 1946/);assert.match(ctx.description,/отдельная Румыния отсутствует/);assert.equal(f.properties.sourceName,'Union of Soviet Socialist Republics');assert.ok(!features.some(f=>f.properties.sourceName.includes('Romania')));}
  else assert.match(ctx.description,/15 сентября 1947/);
  count++;
 }
 const markerIds=['historical-center-rus-bucharest-1945-46','historical-center-rus-chernauti-bukovina-1942-43','historical-center-rus-hertsa-romanian-administration-1942-43'];
 const activeMarkers=historicalDatedGapCenters(y).filter(x=>markerIds.includes(x.id));
 assert.equal(activeMarkers.length,y===1942||y===1943?2:y===1945||y===1946?1:0,`${y}`);
 for(const m of activeMarkers){assert.ok(m.sources.length>=3);assert.match(m.description,/границ|границ[ыа]|не реконструирована|не переносить/i);markers++;}
}
assert.equal(count,35);assert.equal(markers,6);
for(const y of [1900,1918,1948,2024,1943.5])assert.equal(historicalBukovinaContext('Kingdom of Romania',y),null);
for(const n of ['Denmark','Finland','Bulgaria','Poland','Hungary'])assert.equal(historicalBukovinaContext(n,1943),null);
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');
assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
assert.match(ui,/historicalBukovinaContext\(String\(selected\?\.properties\?\.sourceName\?\?selectedRaw\),snapshot\.year\)/);
assert.match(ui,/data-atlas-bukovina-context/);assert.match(ui,/selectedBukovinaContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,newLocatorYearStates:markers,years:'1919–1947',geometryChanged:0,scope:'dated card and point locator; no browser/geometry acceptance'},null,2));
