// Verify the year-end transition against the actual annual map payload.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import clipping from 'polygon-clipping';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {historicalYearState,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';

const [root,priorRoot]=process.argv.slice(2);
assert.ok(root,'Pass an atlas output directory');
const open=root=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
 const saved=new Map();
 return {manifest,state:y=>{
  const b=manifest.blocks.find(b=>b.from<=y&&y<=b.to);
  if(!saved.has(b.file))saved.set(b.file,validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(root,b.file),'utf8')),b));
  return historicalYearState(saved.get(b.file),y);
 }};
};
const now=open(root);
const anchor=[35.9176,56.8587];
const owners=state=>state.drawable.filter(x=>capitalInsideCountry(anchor,x.geometry)).map(x=>x.record.sourceIndex).sort();
let changed=0;
for(let y=1482;y<=1486;y++){
 const s=now.state(y);
 assert.deepEqual(owners(s),[y<1485?7517:7533],String(y));
 const moscow=s.drawable.find(x=>x.record.sourceIndex===7533);
 const tver=s.drawable.find(x=>x.record.sourceIndex===7517);
 if(y<1485){
  assert.ok(tver&&moscow);
  assert.deepEqual(moscow.record.geometrySubtractions,[{index:7517,part:0}]);
  assert.deepEqual(clipping.intersection(tver.geometry.coordinates,moscow.geometry.coordinates),[]);
  changed++;
 }else{
  assert.ok(!tver&&s.rejected.some(r=>r.sourceIndex===7517));
  assert.equal(moscow.record.geometrySubtractions,undefined);
 }
}
assert.equal(changed,3);
if(priorRoot){
 const prior=open(priorRoot);
 assert.deepEqual(now.manifest.source,prior.manifest.source);
 const ids=(state)=>state.drawable.map(x=>[x.record.sourceIndex,x.record.geometryId]).sort((a,b)=>a[0]-b[0]);
 assert.equal(now.manifest.blocks.length,prior.manifest.blocks.length);
 for(const [i,b] of now.manifest.blocks.entries()){
  const old=prior.manifest.blocks[i];
  assert.deepEqual([b.from,b.to],[old.from,old.to]);
  if(b.to<1482||b.from>1484)assert.deepEqual(b,old);
  else for(let y=b.from;y<=b.to;y++){
   if(y>=1482&&y<=1484){
    assert.deepEqual(owners(prior.state(y)),[7517,7533],String(y));
    assert.deepEqual(ids(now.state(y)).filter(([s])=>s!==7533),ids(prior.state(y)).filter(([s])=>s!==7533));
   }else assert.deepEqual(ids(now.state(y)),ids(prior.state(y)),String(y));
  }
 }
}
console.log('1482–1484: Tver only, no overlap; 1485–1486: Moscow only');
