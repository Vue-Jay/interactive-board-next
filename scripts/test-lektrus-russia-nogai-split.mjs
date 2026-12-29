// Outstanding Nogai misattribution: exact split of existing raw components
// for 1564–1587; unresolved aggregate label only for 1588–1635.
// node scripts/test-lektrus-russia-nogai-split.mjs BASELINE [GENERATED]
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import polygonClipping from 'polygon-clipping';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';
import {editorialSegments,reviewedGeometryParts,sha256,componentHash,PINNED_SOURCE_SHA256} from './build-lektrus-historical-timeline.mjs';
import {deriveNogaiSplit,nogaiChronologyCuts,nogaiChronologyReview} from './atlas-russia-nogai-split.mjs';
const [baseDir,outDir,flag,...extra]=process.argv.slice(2);assert.ok(baseDir&&!extra.length&&(!flag||outDir&&flag==='--combined-kalmyk-nogai-sixth'));
const combined=flag==='--combined-kalmyk-nogai-sixth';
// The companion test independently asserts every exact transformed source
// row; allow only the dates at which the two strict comparison windows meet.
const companion=(index,y,enabled=combined)=>enabled&&index===8792&&y===1636;
assert.ok(companion(8792,1636,true));
assert.ok(!companion(8792,1635,true)&&!companion(8792,1637,true)&&!companion(8793,1636,true)&&!companion(8792,1636,false));
const pins=new Map([
 [8257,[1564,1571,'0b02ba20307f6971f069967c8a92efb260d72c57f6a60ca2467fcabdf976446c','6ba81ea9ab6a851b0ee4810ca80c81b60c4486dfc6f7b81b83cffc2910bbaeac','cf80809427fe7a48a9f54295c9e1ec9bc31bbb051b43e71864ea43afacb36e94']],
 [8331,[1572,1587,'f207a4ccac0fccab30aeaf153c4a5d48708cca9a6feb50746d3b50bd6b5dc000','fc9b0e87d35fbedb9e6cdc37456de397cb66b04339a95f429d791a63b4bf5b69','3a0636dac756208eef71ac0c96b696f3439de808c182af45f331dd250bff7d72']],
 [8450,[1588,1635,'a2dcdafbd66f8d8f3f9f401ceda42c466665e7adff576e416b859a950cb6e627','17a0928d6d70fff0e37f1032b4fcb31253c29e3bdd2d0890337d44c61a72e094',null]]
]);
const WEST_ID='fa9e9865a582fbc983b75daebdb6595e4c9b0244faf2a72dd5f76c25fc1fa179';
const GREAT_NAME='Большая Ногайская Орда (заволжский компонент источника)';
const isTarget=r=>pins.has(r.sourceIndex),isOther=r=>!isTarget(r),featureOther=f=>!pins.has(f.properties.sourceIndex),byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
const featureById=rows=>rows.slice().sort((a,b)=>a.properties.historicalRevisionId.localeCompare(b.properties.historicalRevisionId));
const identity=(...args)=>sha256(JSON.stringify(args));
function reader(dir){const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);let cached,pack,block;
 return y=>{const b=m.blocks.find(b=>b.from<=y&&b.to>=y);assert.ok(b);if(cached!==b.file){cached=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,cached));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};}
const base=reader(baseDir),actual=outDir?reader(outDir):null;
// Reconstruct the exact raw witness features from the immutable, unmodified
// baseline records. The production guard uses the full pinned raw release.
const sparse=[],rawRows=new Map(),rawGeometry=new Map();
for(const [i,y] of [[8191,1563],...[...pins].map(([i,p])=>[i,p[0]])]){const {pack}=base(y),r=historicalYearState(pack,y).records.find(x=>x.sourceIndex===i);assert.ok(r);const g=pack.geometries[r.geometryId];assert.equal(sha256(JSON.stringify(g)),r.geometryId);
 if(i===8191)assert.deepEqual([r.id,r.geometryId],['ebeff488e0742a2eba7ce2b3a1ff3f14cfcaf8239e8aef5b3bd61c951b4feeb9','22eb159a65f5ae72dfc0737848948e52bfcfd4934815551230b181d6bf1f60cb']);
 else assert.deepEqual([r.from,r.to,r.geometryId,r.id],pins.get(i).slice(0,4));assert.equal(r.role,'polity');assert.equal(r.geometryStatus,'candidate');assert.equal(r.nameStatus,i===8191?'candidate':'reviewed');if(i!==8191)assert.equal(r.nameRu,'Малая Ногайская Орда (Казыев улус)');
 rawRows.set(i,r);rawGeometry.set(i,g);sparse[i]={properties:{Name:r.sourceName,Wikidata:r.sourceWikidata,Type:'POLITY',FromYear:r.sourceFrom,ToYear:r.sourceTo},geometry:g};
}
const opts={sha256,componentHash,intersection:polygonClipping.intersection};
const result=deriveNogaiSplit(sparse,opts);
assert.deepEqual(result.exclusions.map(r=>[r[0],r[2],r[3],r[7]]),[[8257,1564,[1],1571],[8331,1572,[1],1587]]);
assert.deepEqual(result.restorations.map(r=>[r.source,r.part,r.from,r.to]),[[8257,1,1564,1571],[8331,1,1572,1587]]);
assert.equal(componentHash(rawGeometry.get(8191).coordinates),componentHash(rawGeometry.get(8257).coordinates[1]));
assert.equal(componentHash(rawGeometry.get(8257).coordinates[0]),componentHash(rawGeometry.get(8331).coordinates[0]));
assert.equal(componentHash(rawGeometry.get(8257).coordinates[0]),componentHash(rawGeometry.get(8450).coordinates[0]));
assert.notEqual(componentHash(rawGeometry.get(8257).coordinates[1]),componentHash(rawGeometry.get(8331).coordinates[1]));
assert.notEqual(componentHash(rawGeometry.get(8331).coordinates[1]),componentHash(rawGeometry.get(8450).coordinates[1]));
for(const i of [8191,8257,8331,8450]){const broken=sparse.slice();broken[i]={...broken[i],properties:{...broken[i].properties,Wikidata:'Q000'}};assert.throws(()=>deriveNogaiSplit(broken,opts));}
const altered=sparse.slice();altered[8331]={...altered[8331],geometry:{...altered[8331].geometry,coordinates:[...altered[8331].geometry.coordinates].reverse()}};assert.throws(()=>deriveNogaiSplit(altered,opts));
assert.throws(()=>deriveNogaiSplit(sparse,{...opts,existingExclusions:[[8257,2,1565,[0],'','','',1566]]}));
const generatedGeometries=new Map(),expectedRows=new Map();
for(const [i,pin] of pins){
 const r=rawRows.get(i),g=rawGeometry.get(i);
 const segments=editorialSegments(r,result.exclusions);assert.ok(segments.length&&segments[0].from===r.from&&segments.at(-1).to===r.to);
 const rows=[];
 for(const x of segments){const selected=reviewedGeometryParts(x,result.exclusions);let next=x;
  if(i!==8450){assert.deepEqual(selected,[{index:i,part:0}]);const geometry={type:'MultiPolygon',coordinates:[g.coordinates[0]]};assert.equal(sha256(JSON.stringify(geometry)),WEST_ID);generatedGeometries.set(WEST_ID,geometry);
   next={...next,geometryId:WEST_ID,sourceGeometryId:r.geometryId,geometryRepair:'reviewed-source-components',geometryParts:selected};
  }else assert.equal(selected,null);
  rows.push({...next,id:identity('revision',i,r.sourceFrom,r.sourceTo,next.geometryId,next.from,next.to,next.name)});
 }
 if(i!==8450){const restoration=result.restorations.find(x=>x.source===i),d=restoration.decision,orig=rows.find(x=>x.from<=restoration.from&&x.to>=restoration.from);
  const gid=sha256(JSON.stringify(restoration.geometry));assert.equal(gid,pin[4]);generatedGeometries.set(gid,restoration.geometry);
  assert.deepEqual(restoration.geometry,{type:'MultiPolygon',coordinates:[g.coordinates[1]]});
  assert.equal(polygonClipping.intersection(g.coordinates[0],g.coordinates[1]).length,0);
  assert.equal(polygonClipping.difference(g.coordinates,[g.coordinates[0]],[g.coordinates[1]]).length,0);
  assert.equal(polygonClipping.difference(polygonClipping.union([g.coordinates[0]],[g.coordinates[1]]),g.coordinates).length,0);
  rows.push({...orig,id:identity('restoration',i,restoration.hash,restoration.from,restoration.to,d.entity),entityId:rawRows.get(8191).entityId,name:d.name,nameRu:d.nameRu,role:'polity',nameStatus:'reviewed',geometryStatus:'candidate',geometryId:gid,sourceGeometryId:r.geometryId,geometryRepair:'reviewed-source-components',geometryParts:[{index:i,part:1}],from:restoration.from,to:restoration.to,editorialRestoration:true,components:[],memberOf:[],sourceComponents:orig.sourceComponents??orig.components,sourceMemberOf:orig.sourceMemberOf??orig.memberOf,review:{reason:d.reason,reasonRu:d.reasonRu,sources:d.sources}});
 }
 for(const bad of [{sourceIndex:1},{geometryId:'0'.repeat(64)},{sourceWikidata:'Q000'},{sourceName:'Other'},{sourceFrom:r.sourceFrom-1},{sourceTo:r.sourceTo+1},{role:'settlement'}]){assert.deepEqual(nogaiChronologyCuts({...r,...bad}),[]);assert.equal(nogaiChronologyReview({...r,...bad},r.from,r.from),null);}
 expectedRows.set(i,rows);
}
const patchedPacks=new WeakMap();function patch(pack,block){if(!patchedPacks.has(pack)){
 const records=pack.records.flatMap(r=>isTarget(r)?expectedRows.get(r.sourceIndex).filter(x=>x.from<=block.to&&x.to>=block.from):[r]);const geometries={...pack.geometries};
 for(const r of records)if(generatedGeometries.has(r.geometryId))geometries[r.geometryId]=generatedGeometries.get(r.geometryId);
 patchedPacks.set(pack,validateHistoricalPack({...pack,records,geometries},block));}return patchedPacks.get(pack);}
let splitYears=0,aggregateYears=0,transitionYears=0,formative=0;
for(let y=1563;y<=1636;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),nextPack=actual?actual(y).pack:patch(pack,block),after=historicalYearState(nextPack,y);
 const olds=before.records.filter(isTarget),cur=after.records.filter(isTarget),active=y>=1564&&y<=1635,split=y>=1564&&y<=1587;
 assert.equal(olds.length,+active);assert.equal(cur.length,active?(split?2:1):0);
 assert.equal(after.drawable.filter(({record})=>isTarget(record)).length,cur.length);assert.equal(after.overlays.filter(({record})=>isTarget(record)).length,0);assert.equal(after.rejected.filter(isTarget).length,0);
 assert.deepEqual(byId(after.records.filter(r=>isOther(r)&&!companion(r.sourceIndex,y))),byId(before.records.filter(r=>isOther(r)&&!companion(r.sourceIndex,y))),`other source rows ${y}`);
 const old=historicalYearFeatureCollection(before,true),now=historicalYearFeatureCollection(after,true);
 assert.deepEqual(featureById(now.features.filter(f=>featureOther(f)&&!companion(f.properties.sourceIndex,y))),featureById(old.features.filter(f=>featureOther(f)&&!companion(f.properties.sourceIndex,y))),`other features ${y}`);
 if(companion(8792,y)){
  const prior=before.records.find(r=>r.sourceIndex===8792),current=after.records.find(r=>r.sourceIndex===8792);
  assert.ok(prior&&current);assert.equal(prior.geometryId,'918c0a92fb1cfc3e67a3a5a10873d13837daba39380e5e59677e0cd65fae818d');
  const expected=editorialSegments(prior).find(r=>r.from<=y&&r.to>=y);assert.ok(expected);
  const completed={...expected,id:identity('revision',8792,prior.sourceFrom,prior.sourceTo,expected.geometryId,expected.from,expected.to,expected.name)};
  assert.deepEqual(current,completed);assert.deepEqual([current.from,current.to],[1636,1654]);
  for(const field of Object.keys(prior))if(!['id','from','to'].includes(field))assert.deepEqual(current[field],prior[field]);
  assert.equal(current.geometryStatus,'candidate');assert.equal(current.role,'polity');assert.equal(current.geometryId,prior.geometryId);assert.deepEqual(nextPack.geometries[current.geometryId],pack.geometries[prior.geometryId]);
  const cf=now.features.find(f=>f.properties.sourceIndex===8792);assert.equal(cf.properties.historicalRevisionId,current.id);assert.deepEqual(cf.geometry,pack.geometries[prior.geometryId]);
 }
 assert.deepEqual(now.historicalCoverageGaps,old.historicalCoverageGaps);assert.deepEqual(now.historicalRejected,old.historicalRejected);assert.deepEqual(now.historicalTerritorialIssues,old.historicalTerritorialIssues);
 if(!active)continue;
 const oldRow=olds[0],i=oldRow.sourceIndex,g=pack.geometries[oldRow.geometryId];const expected=expectedRows.get(i).filter(r=>r.from<=y&&r.to>=y);
 assert.deepEqual(byId(cur),byId(expected));
 for(const r of cur)for(const f of ['sourceIndex','sourceName','sourceWikidata','sourceWikipedia','sourceSeshatId','sourceFrom','sourceTo'])assert.deepEqual(r[f],oldRow[f]);
 if(split){const east=cur.find(r=>r.editorialRestoration),west=cur.find(r=>!r.editorialRestoration);assert.ok(east&&west);assert.equal(east.nameRu,GREAT_NAME);assert.notEqual(east.entityId,west.entityId);assert.equal(east.entityId,rawRows.get(8191).entityId);
  assert.deepEqual(nextPack.geometries[east.geometryId],{type:'MultiPolygon',coordinates:[g.coordinates[1]]});assert.deepEqual(nextPack.geometries[west.geometryId],{type:'MultiPolygon',coordinates:[g.coordinates[0]]});
  assert.equal(west.sourceGeometryId,oldRow.geometryId);assert.equal(east.sourceGeometryId,oldRow.geometryId);assert.deepEqual(east.geometryParts,[{index:i,part:1}]);assert.deepEqual(west.geometryParts,[{index:i,part:0}]);assert.equal(east.geometryStatus,'candidate');assert.equal(west.geometryStatus,'candidate');
  assert.match(west.review.reasonRu,/границы/);assert.match(east.review.reasonRu,/границ|периметр/);
  if(y<=1568){assert.match(west.nameRu,/формирование Малой Ногайской Орды/);formative++;}else assert.match(west.nameRu,/Малая Ногайская Орда \(Казыев улус/);
  splitYears++;
 }else{const r=cur[0];assert.equal(r.geometryId,oldRow.geometryId);assert.deepEqual(nextPack.geometries[r.geometryId],g);assert.equal(r.editorialRestoration,undefined);assert.equal(r.geometryRepair,undefined);
  if(y>=1634){assert.match(r.nameRu,/распад Большой Орды/);assert.match(r.review.reasonRu,/передача земель.*не выводятся/);transitionYears++;}
  else assert.match(r.nameRu,/Большие и Малые Ногаи/);
  aggregateYears++;
 }
}
assert.equal(splitYears,24);assert.equal(aggregateYears,48);assert.equal(transitionYears,2);assert.equal(formative,5);
console.log(`Nogai source correction: ${splitYears} exact component split years / 48 candidate annual cards; ${aggregateYears} later unresolved aggregate years (2 collapse transition years); no new territory, no overlaps or omitted source parts, untouched adjoining years and other records. ${actual?'Generated comparison':'Actual source gate, editor, selection and map-adapter pass'}.`);
