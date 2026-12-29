// node scripts/test-lektrus-russia-bessarabia-context.mjs BASELINE_88b052
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalBessarabiaContext} from '../src/lektrusHistoricalBessarabiaContext.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let pack,file,count=0,missing=[];
for(let y=1918;y<=1947;y++){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(file!==b.file){file=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,file))),b);}
 const features=historicalYearFeatureCollection(historicalYearState(pack,y)).features.filter(f=>f.properties.sourceName==='Kingdom of Romania');
 if([1918,1945,1946].includes(y)){assert.equal(features.length,0);missing.push(y);continue;}
 assert.equal(features.length,1,`${y}`);
 const ctx=historicalRealmContext(features[0].properties.NAME,y);assert.ok(ctx,`${features[0].properties.NAME}/${y}`);
 if(y<=1939){assert.match(ctx.description,/СССР не признал/);assert.match(ctx.description,/именно в 1930 году/);assert.match(ctx.description,/не доказательство международного признания/);}
 else if(y===1940){assert.match(ctx.description,/26 июня.*28 июня/);}
 else if(y<=1943){assert.match(ctx.description,/Военный контроль.*различаются/);}
 else if(y===1944){assert.match(ctx.description,/12 сентября/);}
 else if(y===1947){assert.match(ctx.description,/15 сентября/);assert.match(ctx.description,/29 июня 1945/);}
 assert.ok(ctx.sources.every(s=>s.url.startsWith('https://')));
 count++;
}
assert.equal(count,27);assert.deepEqual(missing,[1918,1945,1946]);
for(let y of [1917,1948,2024,1930.5])assert.equal(historicalBessarabiaContext('Romania',y),null);
for(let name of ['USSR','Russia','Union of Soviet Socialist Republics','Poland','Finland','Denmark'])assert.equal(historicalBessarabiaContext(name,1930),null);
for(let name of ['Romania','Kingdom of Romania','Румыния','Румынское королевство'])assert.ok(historicalBessarabiaContext(name,1930));
assert.ok(historicalBessarabiaContext('Romania',1918));assert.ok(historicalBessarabiaContext('Romania',1945));
assert.ok(historicalRealmContext('Denmark',1948));assert.equal(historicalRealmContext('Denmark',1947),null);
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,missingRomanianSourceCardYears:missing,geometryChanged:0,scope:'dated administrative context, not legal or browser/geometry acceptance'},null,2));
