// node scripts/test-lektrus-russia-poland-riga-context.mjs BASELINE_ATLAS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalRealmContext} from '../src/lektrusHistoricalRealmContext.ts';
import {historicalRigaBorderContext} from '../src/lektrusHistoricalRigaBorderContext.ts';
import {historicalYearState,validateHistoricalPack,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.source.sha256,'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a');
let cached,pack,count=0;
function card(name,y){
 const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y);
 if(cached!==b.file){cached=b.file;pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,b.file))),b);}
 const found=historicalYearFeatureCollection(historicalYearState(pack,y)).features.filter(f=>f.properties.sourceName===name);
 assert.equal(found.length,1,`${name}/${y}`);return found[0].properties.NAME;
}
for(let y=1920;y<=1939;y++){
 const name=card('Second Polish Republic',y),ctx=historicalRealmContext(name,y);
 assert.ok(ctx,`${name}/${y}`);
 if(y===1920)assert.match(ctx.description,/12 октября 1920/);
 else if(y===1921)assert.match(ctx.description,/30 апреля/);
 else if(y===1939)assert.match(ctx.description,/переход|Нельзя считать весь 1939/);
 else{assert.match(ctx.description,/Глубокого.*Турова/);assert.match(ctx.description,/не переносится автоматически/);assert.equal(ctx.sources.length,6);}
 count++;
 if(y>=1925){const s=historicalRealmContext(card('Union of Soviet Socialist Republics',y),y);assert.deepEqual(s,ctx);count++;}
}
assert.equal(count,35);
for(let y of [1919,1940,1945,2024,1934.5])assert.equal(historicalRigaBorderContext('Poland',y),null);
// Do not override Central Asia context in the already separate 1920–24 Soviet card.
for(let y=1920;y<=1924;y++)assert.equal(historicalRigaBorderContext('USSR',y),null);
assert.equal(historicalRigaBorderContext('Republic of Finland',1934),null);
assert.ok(historicalRealmContext('Denmark',1948));assert.equal(historicalRealmContext('Denmark',1947),null);
for(let alias of ['Poland','Second Polish Republic','Польша','Вторая Речь Посполитая'])assert.ok(historicalRigaBorderContext(alias,1934));
const ui=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');
assert.match(ui,/historicalRealmContext\(selectedRaw,snapshot\.year\)/);assert.match(ui,/selectedRealmContext\.description/);
console.log(JSON.stringify({mapFacingCardContexts:count,polishYears:20,sovietYears:15,unappliedGeometryCards:0,scope:'dated context only; no geometry or browser acceptance'},null,2));
