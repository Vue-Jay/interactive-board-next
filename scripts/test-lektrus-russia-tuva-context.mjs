// node scripts/test-lektrus-russia-tuva-context.mjs BASELINE_88b052
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalTuvaContext} from '../src/lektrusHistoricalTuvaContext.ts';
import {historicalDatedGapCenters} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let pack,file,count=0,markerYears=0;
for(let y=1911;y<=1946;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(file!==b.file){file=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,file))),b);}
 const features=historicalYearFeatureCollection(historicalYearState(pack,y)).features.filter(f=>f.properties.historicalRole==='polity');
 const active=features.filter(f=>historicalTuvaContext(f.properties.sourceName,y));
 assert.equal(active.length,(y>=1912&&y<=1944)?1:0,`${y} ${active.map(f=>f.properties.sourceName)}`);
 for(const f of active){
  const ctx=historicalTuvaContext(f.properties.sourceName,y);assert.ok(ctx);
  assert.match(ctx.description,/границ/);
  assert.ok(ctx.sources.length>=2&&ctx.sources.every(s=>s.url.startsWith('https://')));
  if(y<=1913)assert.match(ctx.description,/не доказывает международно признанный суверенитет/);
  else if(y<=1916){assert.match(ctx.description,/17 апреля/);assert.match(ctx.description,/протекторате/);}
  else if(y<=1920)assert.match(ctx.description,/не доказывает неизменный контроль/);
  else if(y===1921){assert.match(ctx.description,/14 августа 1921/);assert.match(ctx.description,/переходный год/);}
  else if(y===1944){assert.match(ctx.description,/17 августа 1944/);assert.match(ctx.description,/11 октября/);assert.match(ctx.description,/13 октября/);assert.match(ctx.description,/не означает принадлежность с января/);}
  else {
   assert.match(ctx.description,/отдельно от СССР/);assert.match(ctx.description,/известное несоответствие/);
   assert.match(ctx.description,/22 июля 1925/);
   if(y<=1925)assert.match(ctx.description,/1926 года/);
   if(y===1922)assert.match(ctx.description,/правительство переехало из Турана/);
   if(y===1942||y===1943){assert.match(ctx.description,/января 1942 года \(основа ноября 1940-го\)/);assert.match(ctx.description,/по карте 1943 года Кызыл отмечен как национальная столица/);}
   else assert.doesNotMatch(ctx.description,/по карте 1943 года/);
  }
  count++;
 }
 const marker=historicalDatedGapCenters(y).filter(x=>x.id==='historical-center-rus-kyzyl-tuva');
 assert.equal(marker.length,y>=1922&&y<=1943?1:0,`${y}`);
 if(marker.length){
  assert.equal(marker[0].lon,94.4534);assert.equal(marker[0].lat,51.7191);assert.match(marker[0].title,/ныне Кызыл/);
  assert.match(marker[0].description,/не точное положение/);assert.ok(marker[0].sources.includes('https://www.rcin.org.pl/dlibra/publication/225425/edition/216470'));
  markerYears++;
 }
}
assert.equal(count,33);assert.equal(markerYears,22);
for(const n of ['СССР','Soviet Union','Тувинская Народная Республика'])assert.ok(historicalTuvaContext(n,1943));
for(const n of ['Mongolian People\'s Republic','Qing Dynasty','Tuvalu','Denmark','Romania'])assert.equal(historicalTuvaContext(n,1943),null);
for(const y of [1900,1911,1945,1946,2024,1943.5,NaN])assert.equal(historicalTuvaContext('USSR',y),null);
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');
assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
assert.match(ui,/historicalTuvaContext\(String\(selected\?\.properties\?\.sourceName\?\?selectedRaw\),snapshot\.year\)/);
assert.match(ui,/data-atlas-tuva-context/);assert.match(ui,/selectedTuvaContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,updatedExistingMarkerYears:markerYears,years:'1912–1944',geometryChanged:0,scope:'dated card and point locator; no browser/geometry acceptance'},null,2));
