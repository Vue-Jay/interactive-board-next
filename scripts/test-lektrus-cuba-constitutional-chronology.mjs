import assert from'node:assert/strict';
import fs from'node:fs';
import path from'node:path';
import{editorialSegments,sha256,PINNED_SOURCE_SHA256}from'./build-lektrus-historical-timeline.mjs';
import{cubaChronologyWitness as w,cubaChronologyCuts,cubaChronologyReview}from'./atlas-cuba-constitutional-chronology.mjs';
import{historicalYearState,historicalYearFeatureCollection,validateHistoricalPack}from'../src/lektrusHistoricalTimeline.ts';
import{capitalInsideCountry}from'./atlas-2026-capitals.mjs';
const [dir,rawPath,nextDir]=process.argv.slice(2);assert.ok(dir&&rawPath);
const raw=fs.readFileSync(rawPath);assert.equal(sha256(raw),PINNED_SOURCE_SHA256);const features=JSON.parse(raw).features;
const target=r=>w.rows.some(([i])=>r.sourceIndex===i);
for(const [i,n,f,t,h]of w.rows){const x=features[i];assert.deepEqual([x.properties.Name,x.properties.Wikidata,x.properties.FromYear,x.properties.ToYear,x.properties.Type],[n,w.qid,f,t,'POLITY']);assert.equal(sha256(JSON.stringify(x.geometry)),h);}
assert.equal(sha256(JSON.stringify(w.identity)),w.priorEntityId);
const expected=[
 [1959,1959,'Республика Куба (революция и Основной закон 7 февраля)'],[1960,1960,'Республика Куба (революционное правительство)'],[1961,1961,'Республика Куба (социалистический характер революции провозглашён 16 апреля)'],[1962,1975,'Республика Куба (социалистическая революция)'],[1976,1976,'Республика Куба (Конституция провозглашена 24 февраля)'],[1977,2018,'Республика Куба (социалистическое государство по Конституции 1976 г.)'],[2019,2019,'Республика Куба (Конституция провозглашена 10 апреля)'],[2020,2024,'Республика Куба (социалистическое государство по Конституции 2019 г.)']];
const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);
const read=(folder,manifest,y)=>{const b=manifest.blocks.find(b=>b.from<=y&&b.to>=y),raw=fs.readFileSync(path.join(folder,b.file));assert.equal(sha256(raw),b.sha256);return validateHistoricalPack(JSON.parse(raw),b);};
let packs=new Map(),fixed=0,crosswalk=0,control=0,seen=new Set();let nextManifest=nextDir&&JSON.parse(fs.readFileSync(path.join(nextDir,'manifest.json')));
const invariant=['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo','geometryId','geometryStatus','role','components','memberOf'];
for(let y=1956;y<=2024;y++){
 const b=m.blocks.find(b=>b.from<=y&&b.to>=y);
 if(!packs.has(b.file)){
  const p=read(dir,m,y),records=p.records.flatMap(r=>{if(!target(r))return[r];const segs=editorialSegments(r).map(q=>({...q,id:sha256(JSON.stringify(['revision',q.sourceIndex,q.sourceFrom,q.sourceTo,q.geometryId,q.from,q.to,q.name]))}));
   for(const s of segs){for(const k of invariant)assert.deepEqual(s[k],r[k]);assert.strictEqual(p.geometries[s.geometryId],p.geometries[r.geometryId]);}
   for(const wrong of [{sourceIndex:-1},{sourceWikidata:'Q000'},{sourceWikipedia:'Unknown'},{entityId:'0'.repeat(64)},{sourceName:'Wrong'},{geometryId:'0'.repeat(64)},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1},{role:'composite'},{geometryStatus:'rejected'},{components:['x']},{memberOf:['x']}]){const changed={...r,...wrong};assert.deepEqual(cubaChronologyCuts(changed),[]);assert.equal(cubaChronologyReview(changed,r.from,r.to),undefined);}
   return segs.filter(s=>s.from<=b.to&&s.to>=b.from);
  });
  const after=validateHistoricalPack({...p,records},b);assert.strictEqual(after.geometries,p.geometries);
  const actual=nextManifest&&read(nextDir,nextManifest,y);packs.set(b.file,{p,after,actual});
 }
 const {p,after,actual}=packs.get(b.file);const x=historicalYearState(p,y),z=historicalYearState(after,y);const ex=expected.find(([f,t])=>f<=y&&y<=t);
 assert.deepEqual(z.records.filter(r=>!target(r)),x.records.filter(r=>!target(r)));assert.deepEqual(z.coverageGaps,x.coverageGaps);assert.deepEqual(z.territorialIssues,x.territorialIssues);assert.equal(z.drawable.length,x.drawable.length);assert.equal(z.overlays.length,x.overlays.length);
 if(!ex){let a=z.records.find(r=>r.sourceWikidata==='Q241'),o=x.records.find(r=>r.sourceWikidata==='Q241');assert.deepEqual({...a,from:0,to:0,id:''},{...o,from:0,to:0,id:''});assert.equal(a.entityId,w.priorEntityId);control++;continue;}
 const old=x.records.filter(target),cur=z.records.filter(target);assert.equal(old.length,1);assert.equal(cur.length,1);let r=cur[0];seen.add(r.sourceIndex);assert.equal(r.nameRu,ex[2]);assert.equal(r.nameStatus,'reviewed');assert.equal(r.entityId,w.priorEntityId);assert.equal(z.records.filter(q=>q.entityId===r.entityId).length,1);assert.ok(!x.records.some(q=>[...q.components,...q.memberOf,...(q.sourceComponents??[]),...(q.sourceMemberOf??[])].some(n=>n.includes('Communist Cuba')||n.includes('Republic of Cuba'))));
 const f=historicalYearFeatureCollection(z).features.find(f=>f.properties.historicalRevisionId===r.id);assert.ok(f);assert.equal(f.properties.NAME,ex[2]);assert.equal(f.properties.historicalEntityId,w.priorEntityId);const g=x.drawable.find(o=>o.record.id===old[0].id).geometry;assert.strictEqual(f.geometry,g);assert.ok(capitalInsideCountry([-82.37,23.13],g));
 if(y>=1960){assert.notEqual(old[0].entityId,r.entityId);assert.equal(x.records.filter(q=>q.entityId===w.priorEntityId).length,0);crosswalk++;}else{assert.ok(z.records.some(q=>q.sourceIndex===13190));assert.deepEqual(z.records.find(q=>q.sourceIndex===13190),x.records.find(q=>q.sourceIndex===13190));}
 if(actual){let a=historicalYearState(actual,y).records.filter(target);assert.deepEqual(a,cur);assert.deepEqual(actual.geometries[r.geometryId],g);}
 fixed++;
}
assert.equal(fixed,66);assert.equal(crosswalk,65);assert.equal(control,3);assert.equal(seen.size,3);
console.log(`Cuba: ${fixed} annual status corrections, ${crosswalk} continuity crosswalks to existing Q241 witness, ${control} unchanged controls; exact geometry/source/relationship data preserved; 1959 rival polygon unchanged. ${nextDir?'Generated comparison':'Actual production transform + annual map adapter'} PASS.`);
