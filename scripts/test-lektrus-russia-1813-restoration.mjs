// Verify the generated, map-facing owners against the pre-change annual build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {historicalYearState,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
const [updated,baseline]=process.argv.slice(2);
assert.ok(updated&&baseline,'Pass updated and baseline atlas directories');
const json=(dir,file)=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
const manifest=dir=>json(dir,'manifest.json');
const blockFor=(m,y)=>m.blocks.find(b=>b.from<=y&&b.to>=y);
const now=manifest(updated),old=manifest(baseline);
assert.deepEqual(now.source,old.source);
assert.equal(now.blocks.length,old.blocks.length);
const affected=blockFor(now,1813);
for(const [i,b] of now.blocks.entries()){
 const before=old.blocks[i];
 assert.deepEqual([b.from,b.to],[before.from,before.to]);
 if(b.from!==affected.from)assert.deepEqual(b,before);
}
const currentPack=validateHistoricalPack(json(updated,affected.file),affected);
const beforeBlock=blockFor(old,1813);
const beforePack=validateHistoricalPack(json(baseline,beforeBlock.file),beforeBlock);
const current=y=>historicalYearState(currentPack,y);
const prior=y=>historicalYearState(beforePack,y);
const ids=y=>y.drawable.map(x=>[x.record.sourceIndex,x.record.geometryId]).sort((a,b)=>a[0]-b[0]);
for(let y=affected.from;y<=affected.to;y++){
 if(y!==1813)assert.deepEqual(ids(current(y)),ids(prior(y)),String(y));
}
assert.deepEqual(ids(current(1813)).filter(([s])=>s!==10852&&s!==10872),ids(prior(1813)).filter(([s])=>s!==10852&&s!==10872));
const points={Smolensk:[32.045,54.782],Minsk:[27.5615,53.9045],Vilna:[25.2797,54.6872]};
const covers=(state,source,p)=>state.drawable.some(({record,geometry})=>record.sourceIndex===source&&capitalInsideCountry(p,geometry));
for(const [name,p] of Object.entries(points)){
 assert.equal(covers(prior(1813),10852,p),true,name+' old French footprint');
 assert.equal(covers(prior(1813),10872,p),false,name+' old Russian gap');
 assert.equal(covers(current(1813),10852,p),false,name+' French carry-over');
 assert.equal(covers(current(1813),10872,p),true,name+' Russian restitution');
}
const restored=current(1813).drawable.find(({record})=>record.sourceIndex===10872).record;
assert.ok(restored.geometryParts.some(p=>p.index===10852&&p.part===13));
assert.ok(restored.review.sources.includes('https://www.prlib.ru/history/618922'));
console.log('1813: Smolensk, Minsk and Vilna restored; other annual drawable geometries unchanged');
