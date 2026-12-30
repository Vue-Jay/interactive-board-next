import assert from'node:assert/strict';
import fs from'node:fs';
import path from'node:path';
import {editorialSegments,sha256,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {northYemenAuthorityWitness as w,northYemenAuthorityIntervals as intervals,northYemenAuthorityReview,northYemenAuthorityCuts} from './atlas-north-yemen-authority.mjs';
import {validateHistoricalPack,historicalYearState,historicalYearFeatureCollection} from '../src/lektrusHistoricalTimeline.ts';
const dir=process.argv[2];assert.ok(dir);const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
const pins=new Map(w.rows.map(row=>[row[0],row]));const keys=['sourceIndex','sourceName','sourceWikidata','sourceFrom','sourceTo','geometryId','geometryStatus','role','entityId','components','memberOf','sourceSeshatId','sourceWikipedia'];
let count=0,controls=0;const observed=new Set(),blocks=[];
for(const b of m.blocks.filter(b=>b.from<=1991&&b.to>=1917)){
 const raw=fs.readFileSync(path.join(dir,b.file));assert.equal(sha256(raw),b.sha256);const p=validateHistoricalPack(JSON.parse(raw),b);blocks.push([b.from,b.to,b.sha256]);
 const records=p.records.flatMap(r=>{if(!pins.has(r.sourceIndex))return[r];const[i,f,t,g]=pins.get(r.sourceIndex);assert.equal(r.sourceName,w.name);assert.equal(r.sourceWikidata,w.qid);assert.equal(r.entityId,w.entityId);assert.deepEqual([r.sourceFrom,r.sourceTo,r.geometryId],[f,t,g]);assert.equal(r.name,'North Yemen');assert.ok(northYemenAuthorityCuts(r).length>0);observed.add(i);const rs=editorialSegments(r).map(q=>({...q,id:sha256(JSON.stringify(['revision',q.sourceIndex,q.sourceFrom,q.sourceTo,q.geometryId,q.from,q.to,q.name]))}));for(const q of rs){for(const k of keys)assert.deepEqual(q[k],r[k],k);assert.equal(q.nameStatus,'reviewed');assert.ok(q.review.sources.length);assert.equal(q.name,northYemenAuthorityReview(r,q.from,q.to).name);}return rs;});
 const after={...p,records};for(let y=Math.max(b.from,1917);y<=Math.min(b.to,1991);y++){
  const old=historicalYearState(p,y),next=historicalYearState(after,y);const targets=next.records.filter(r=>pins.has(r.sourceIndex));const original=old.records.filter(r=>pins.has(r.sourceIndex));assert.deepEqual(old.records.filter(r=>!pins.has(r.sourceIndex)),next.records.filter(r=>!pins.has(r.sourceIndex)));assert.deepEqual(old.coverageGaps,next.coverageGaps);assert.deepEqual(old.territorialIssues,next.territorialIssues);assert.equal(old.drawable.length,next.drawable.length);
  if(y<1919||y>1989){assert.equal(targets.length,0);controls++;if(y>=1990)assert.ok(next.records.some(r=>r.sourceWikidata==='Q199841'&&r.name==='Republic of Yemen'));continue;}
  assert.equal(targets.length,1);assert.equal(original.length,1);const r=targets[0],o=original[0],interval=intervals.find(([a,z])=>a<=y&&z>=y);assert.equal(r.name,interval[2]);assert.equal(r.nameRu,interval[3]);for(const k of keys)assert.deepEqual(r[k],o[k]);assert.equal(next.records.filter(r=>r.entityId===w.entityId).length,1);assert.strictEqual(p.geometries[r.geometryId],after.geometries[o.geometryId]);const feature=historicalYearFeatureCollection(next).features.find(f=>f.properties.historicalRevisionId===r.id);assert.equal(feature.properties.NAME,r.nameRu);assert.equal(feature.properties.historicalEntityId,w.entityId);assert.equal(feature.properties.geometryStatus,'candidate');count++;
 }
}
assert.equal(count,71);assert.equal(controls,4);assert.deepEqual([...observed].sort((a,b)=>a-b),w.rows.map(r=>r[0]));console.log(JSON.stringify({years:count,controls,sourceRows:[...observed],blocks,geometryChanged:0}));
