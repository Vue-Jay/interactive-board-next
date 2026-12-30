// Real annual data + the exact production component-selection and region/marker adapters.
// node scripts/test-lektrus-russia-liaodong.mjs SOURCE.geojson BASE_PACKS [NEW_PACKS]
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import readline from 'node:readline';
import ts from 'typescript';import {createHash} from 'node:crypto';
import {historicalYearState,historicalYearFeatureCollection,validateHistoricalPack,validateHistoricalManifest,HISTORY_FIRST_YEAR,HISTORY_LAST_YEAR} from '../src/lektrusHistoricalTimeline.ts';
import {historicalDatedGapCenters,historicalUnresolvedRegions,historicalCenterSources} from '../src/lektrusHistoricalUnresolvedCenters.ts';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {sha256,componentHash,PINNED_SOURCE_SHA256,editorialSegments,reviewedGeometryParts} from './build-lektrus-historical-timeline.mjs';
import {LIAODONG_GROUP,LIAODONG_POINT,liaodongRows,liaodongSources,liaodongDecision,deriveLiaodongReview} from './atlas-russia-liaodong.mjs';
const [sourcePath,baseDir,outDir,...extra]=process.argv.slice(2);assert.ok(sourcePath&&baseDir&&!extra.length);
const digest=createHash('sha256');for await(const chunk of fs.createReadStream(sourcePath))digest.update(chunk);assert.equal(digest.digest('hex'),PINNED_SOURCE_SHA256);
const ids=new Set(liaodongRows.map(r=>r.i)),byIndex=new Map(liaodongRows.map(r=>[r.i,r]));
const context=[[1894,1894,12100],[1900,1904,12185],[1932,1935,12712],[1936,1937,12777],[1938,1938,12784],[1939,1940,12808],[1941,1941,12873],[1942,1942,12877],[1943,1943,12904],[1944,1944,12923],[1945,1945,12956],[1946,1946,13004],[1947,1947,13029],[1948,1948,13077],[1949,1949,13092],[1950,1952,13106],[1953,1955,13147],[1956,1956,13159]];
const wanted=new Set([...ids,...context.map(r=>r[2])]),source=[];let n=0;
for await(const line of readline.createInterface({input:fs.createReadStream(sourcePath),crlfDelay:Infinity})){if(!/^\s*\{\s*"type"\s*:\s*"Feature"/.test(line))continue;if(wanted.has(n))source[n]=JSON.parse(line.replace(/,\s*$/,''));if(n>=Math.max(...wanted))break;n++;}
assert.equal(source.filter(Boolean).length,wanted.size);
// Independently pin the two already-reviewed Tianjin cells in every post-1905
// Japanese row. They are outside Liaodong and must not reappear.
const tianjinReason='The nine Tianjin concessions were confined to an urban area along the Hai River. The oversized source footprints are not surveyed concession boundaries. For the world map, use the documented surrounding regional authority; the concessions themselves require a separate municipal-scale layer.';
const tianjinReasonRu='Девять концессий Тяньцзиня располагались в городской зоне вдоль Хайхэ, а не на десятках километров вокруг города. Исходные крупные ячейки не являются границами концессий. На мировой карте восстанавливается подтверждённая принадлежность окружающей территории; точные городские границы концессий требуют отдельного слоя.';
const priorRules=liaodongRows.flatMap(r=>r.from>=1905?[r.j-1,r.j+1].map(part=>[r.i,r.parts,r.from,[part],tianjinReason,tianjinReasonRu,'https://journals.open.tudelft.nl/iphs/article/download/2751/2962/',r.to]):[]);
const deps={sha256,componentHash,capitalInsideCountry,existingExclusions:priorRules};
const {exclusions,pending}=deriveLiaodongReview(source,deps);assert.equal(exclusions.length,13);assert.equal(pending.length,13);
for(const row of liaodongRows){const f=source[row.i],part=f.geometry.coordinates[row.j],raw=JSON.stringify(f);
 const tests=[x=>({...x,properties:{...x.properties,Wikidata:'Q000'}}),x=>({...x,properties:{...x.properties,ToYear:x.properties.ToYear+1}}),x=>({...x,geometry:{...x.geometry,coordinates:x.geometry.coordinates.slice(1)}}),x=>{const out=JSON.parse(JSON.stringify(x));out.geometry.coordinates[(row.j+1)%row.parts][0][0][0]+=0.00001;return out;}];
 for(const mutate of tests){const bad=source.slice();bad[row.i]=mutate(f);assert.throws(()=>deriveLiaodongReview(bad,deps));}
 assert.throws(()=>deriveLiaodongReview(source,{...deps,existingExclusions:[...priorRules,[row.i,row.parts,row.from,[row.j],'','','',row.to]]}));
 if(row.from>=1905)assert.throws(()=>deriveLiaodongReview(source,{...deps,existingExclusions:priorRules.filter(r=>r[0]!==row.i)}));
 assert.throws(()=>deriveLiaodongReview(source,{...deps,existingTransfers:[{source:row.i,part:row.j,from:row.from,to:row.to}]}));assert.throws(()=>deriveLiaodongReview(source,{...deps,existingTransfers:[{target:row.i,from:row.from,to:row.to}]}));
 assert.equal(JSON.stringify(f),raw);assert.equal(componentHash(part),row.component);
}
const h1='5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4',h2='2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839';
assert.deepEqual([...new Set(pending.map(p=>p.hash))],[h1,h2]);assert.equal(pending.filter(p=>p.hash===h1).reduce((s,p)=>s+p.to-p.from+1,0),20);assert.equal(pending.filter(p=>p.hash===h2).reduce((s,p)=>s+p.to-p.from+1,0),12);
const point=LIAODONG_POINT,scopePoint=[121.25,38.82],s=liaodongSources;
const markerChecks=[
 [1895,1895,'retrocession-1895',/8 ноября 1895/,s.retrocession],
 [1896,1897,'returned-1896-1897',/возвращён под китайский суверенитет/,s.retrocession],
 [1898,1898,'lease-1898',/сохраняя суверенные права Китая/,s.russianLease],
 [1899,1899,'russian-lease-1899',/25 лет/,s.russianLeaseText],
 [1900,1901,'manchuria-1900-1901',/Огромная материковая исходная заливка не означает/,s.manchuria1902],
 [1902,1903,'manchuria-1902-1903',/Маньчжурия остаётся составной частью Китая/,s.manchuria1902],
 [1904,1904,'war-1904',/2 января 1905/,s.withdrawal1955],
 [1905,1905,'transfer-1905',/уступка арендных прав не означает передачи/,s.portsmouth],
 [1906,1914,'japanese-lease-1906-1914',/с согласия Китая/,s.portsmouth],
 [1915,1915,'extension-1915',/99 лет/,s.extension1915],
 [1916,1931,'japanese-lease-1916-1931',/оспаривал/,s.manchukuo],
 [1932,1944,'kwantung-1932-1944',/не входила в состав Маньчжоу-го/,s.manchukuo],
 [1945,1945,'soviet-chinese-1945',/гражданская администрация оставалась китайской/,s.soviet1945Civil],
 [1946,1949,'joint-use-1946-1949',/гражданская администрация оставалась китайской/,s.soviet1945Civil],
 [1950,1951,'withdrawal-agreement-1950-1951',/не позднее конца 1952/,s.soviet1950],
 [1952,1953,'extension-1952-1953',/15 сентября 1952/,s.extension1952],
 [1954,1954,'withdrawal-agreement-1954',/31 мая 1955/,s.withdrawal1954],
 [1955,1955,'withdrawal-1955',/завершились в мае 1955/,s.withdrawal1955]
];let markerCount=0;
for(let y=HISTORY_FIRST_YEAR;y<=HISTORY_LAST_YEAR;y++){if(y===0)continue;const markers=historicalDatedGapCenters(y).filter(c=>c.id.startsWith('historical-center-rus-liaodong-')||c.title.startsWith('Порт-Артур (Люйшунь) —')||(Math.abs(c.lon-point[0])<0.015&&Math.abs(c.lat-point[1])<0.015));const matches=markerChecks.filter(([from,to])=>y>=from&&y<=to);assert.equal(matches.length,y>=1895&&y<=1955?1:0);assert.equal(markers.length,matches.length,`unique Liaodong locator ${y}`);if(!markers.length)continue;const [m]=markers,[,,id,desc,evidence]=matches[0];assert.equal(m.id,'historical-center-rus-liaodong-'+id);assert.deepEqual([m.lon,m.lat],point);assert.equal(m.year,y);assert.ok(historicalCenterSources(m).includes(s.point));assert.ok(m.sources.includes(evidence));assert.match(m.description,desc);assert.match(m.description,/не восстанавливает границу арендованной территории или зону военного контроля/);markerCount++;}
assert.equal(markerCount,61);
// The production map-path function, bundled without launching Chromium; the
// default annual renderer uses the same adapter for visible and clickable areas.
const modules=new Map();function loadTS(name){if(modules.has(name))return modules.get(name);assert.ok(['lektrusAtlasData','lektrusAtlasModel','regionDisplayNames'].includes(name));const code=fs.readFileSync(new URL('../src/'+name+'.ts',import.meta.url),'utf8'),js=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const ex={};modules.set(name,ex);new Function('exports','require',js)(ex,n=>loadTS(n.replace(/^\.\//,'')));return ex;}const {mapFeaturePath}=loadTS('lektrusAtlasData');
const jsx=fs.readFileSync(new URL('../src/LektrusMapAtlas.tsx',import.meta.url),'utf8');assert.match(jsx,/const unresolvedRegions=historical&&annualSource\(snapshot.year\)&&sourceYear===snapshot.year\?historicalUnresolvedRegions\(snapshot.year,source\?\.historicalTerritorialIssues\?\?\[\]\):\[\]/);assert.match(jsx,/unresolvedRegions\.length>0&&<g data-atlas-unresolved-interiors="true"/);assert.match(jsx,/data-atlas-unresolved-interior=\{region.id\}[\s\S]{0,400}pointerEvents="fill"[\s\S]{0,400}openUnresolvedRegion\(region.id\)/);assert.match(jsx,/data-atlas-unresolved-region=\{region.id\} role="button"[\s\S]{0,700}openUnresolvedRegion\(region.id\)/);assert.match(jsx,/Исключённые исходные атрибуции/);
function reader(dir){const m=validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))));assert.equal(m.source.sha256,PINNED_SOURCE_SHA256);let file,pack,block;return y=>{const b=m.blocks.find(b=>b.from<=y&&y<=b.to);assert.ok(b);if(file!==b.file){file=b.file;block=b;const bytes=fs.readFileSync(path.join(dir,file));assert.equal(sha256(bytes),b.sha256);pack=validateHistoricalPack(JSON.parse(bytes),b);}return {pack,block};};}
const base=reader(baseDir),actual=outDir?reader(outDir):null,byId=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
const polygons=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates,componentCache=new WeakMap();function partHashes(g){if(!componentCache.has(g))componentCache.set(g,polygons(g).map(componentHash).sort());return componentCache.get(g);}
const cache=new Map(),patched=new WeakMap();const expectedGeometryIds=new Set(),issueGeometryIds=new Set(),delta=[];
function expected(r,g){if(cache.has(r.id))return cache.get(r.id);const pin=byIndex.get(r.sourceIndex),p=pending.find(x=>x.source===pin.i),f=source[pin.i],part=f.geometry.coordinates[pin.j];assert.deepEqual([r.sourceFrom,r.sourceTo,r.sourceName,r.sourceWikidata],[pin.from,pin.to,pin.name,pin.qid]);assert.equal(r.sourceGeometryId??r.geometryId,pin.hash);assert.equal(r.role,'polity');assert.equal(r.geometryStatus,'candidate');assert.ok(!r.territorialIssues?.length);assert.equal(partHashes(g).filter(h=>h===pin.component).length,1);
 const bare={entityId:r.entityId,geometryId:pin.hash,role:'polity',components:[],memberOf:[],sourceSeshatId:r.sourceSeshatId,sourceWikipedia:r.sourceWikipedia,name:r.sourceName,sourceName:r.sourceName,sourceWikidata:r.sourceWikidata,sourceIndex:r.sourceIndex,sourceFrom:r.sourceFrom,sourceTo:r.sourceTo,from:r.sourceFrom,to:r.sourceTo,nameStatus:'candidate',geometryStatus:'candidate'};
 const old=editorialSegments(bare,priorRules).find(x=>x.from<=r.from&&x.to>=r.to),rev=editorialSegments(bare,[...priorRules,...exclusions]).find(x=>x.from<=r.from&&x.to>=r.to);assert.ok(old&&rev);assert.equal(rev.name,r.name);assert.equal(rev.nameStatus,r.nameStatus);assert.deepEqual(r.review,old.review);
 const oldSelected=Array.from({length:pin.parts},(_,part)=>({index:pin.i,part})).filter(x=>pin.from<1905||![pin.j-1,pin.j+1].includes(x.part));if(pin.from>=1905){assert.equal(r.geometryRepair,'reviewed-source-components');assert.deepEqual(r.geometryParts,oldSelected);assert.deepEqual(reviewedGeometryParts(old,priorRules),oldSelected);}else{assert.equal(r.geometryRepair,undefined);assert.equal(r.geometryId,pin.hash);assert.deepEqual(g,f.geometry);}
 assert.deepEqual(polygons(g),oldSelected.map(x=>f.geometry.coordinates[x.part]));
 const selection=reviewedGeometryParts(rev,[...priorRules,...exclusions]);assert.deepEqual(selection,oldSelected.filter(x=>x.part!==pin.j));const geometry={type:'MultiPolygon',coordinates:selection.map(({part})=>f.geometry.coordinates[part])};const geometryId=sha256(JSON.stringify(geometry));
 // Exact original component union preserved; no former Tianjin exclusions
 // reintroduced, no other part transferred or new geometry inferred.
 assert.deepEqual([...partHashes(geometry),pin.component].sort(),partHashes(g));assert.ok(!partHashes(geometry).includes(pin.component));assert.notEqual(geometryId,r.geometryId);
 const review=rev.review;assert.ok(review.sources.includes(liaodongDecision(pin).sources[0]));assert.match(review.reasonRu,/неуточнённая область/);
 const issue={part:p.part,hash:p.hash,from:p.from,to:p.to,group:p.group,reason:p.reason,evidence:p.evidence,counterpartName:p.counterpartName,geometryId:pin.issueGeometryId,sources:p.sources};const issueGeometry={type:'Polygon',coordinates:part};assert.deepEqual(issueGeometry,p.geometry);assert.equal(sha256(JSON.stringify(issueGeometry)),issue.geometryId);
 const row={...r,geometryId,sourceGeometryId:pin.hash,geometryRepair:'reviewed-source-components',geometryParts:selection,territorialIssues:[issue],review};row.id=sha256(JSON.stringify(['revision',r.sourceIndex,r.sourceFrom,r.sourceTo,geometryId,r.from,r.to,r.name]));
 expectedGeometryIds.add(geometryId);issueGeometryIds.add(issue.geometryId);delta.push({sourceIndex:r.sourceIndex,from:r.from,to:r.to,oldId:r.id,newId:row.id,oldGeometryId:r.geometryId,newGeometryId:geometryId,issueGeometryId:issue.geometryId});const result={row,geometry,issueGeometry};cache.set(r.id,result);return result;
}
function candidate(pack,block){if(!patched.has(pack)){const geometries={...pack.geometries};const records=pack.records.map(r=>{if(!ids.has(r.sourceIndex))return r;const x=expected(r,pack.geometries[r.geometryId]);geometries[x.row.geometryId]=x.geometry;geometries[x.row.territorialIssues[0].geometryId]=x.issueGeometry;return x.row;});patched.set(pack,validateHistoricalPack({...pack,records,geometries},block));}return patched.get(pack);}
let visibleYears=0,sourceYears=0,contextYears=0,chineseYears=0;const coveredIndex=new Set(),contours=new Set(),scopeChecked=new Set();
for(let y=1894;y<=1956;y++){
 const {pack,block}=base(y),before=historicalYearState(pack,y),next=actual?actual(y).pack:candidate(pack,block),after=historicalYearState(next,y),active=liaodongRows.find(r=>r.from<=y&&y<=r.to);const old=before.records.filter(r=>ids.has(r.sourceIndex)),cur=after.records.filter(r=>ids.has(r.sourceIndex));assert.equal(old.length,active?1:0);assert.equal(cur.length,active?1:0);
 // In the integrated tenth package only these independently checked chronology rows may also change. The isolated production model stays strict.
 const unrelated=r=>!ids.has(r.sourceIndex)&&(!actual||![12492,12515,12947,13000,13026,13105,13076,13449].includes(r.sourceIndex));
 assert.deepEqual(byId(after.records.filter(unrelated)),byId(before.records.filter(unrelated)),`unrelated rows ${y}`);
 for(const showOverlays of [false,true]){const a=historicalYearFeatureCollection(before,showOverlays),b=historicalYearFeatureCollection(after,showOverlays);assert.deepEqual(b.features.filter(f=>unrelated(f.properties)),a.features.filter(f=>unrelated(f.properties)),`other visible layers ${y}`);assert.deepEqual(b.historicalCoverageGaps,a.historicalCoverageGaps);assert.deepEqual(b.historicalRejected,a.historicalRejected);assert.deepEqual(b.historicalTerritorialIssues.filter(i=>i.group!==LIAODONG_GROUP),a.historicalTerritorialIssues);assert.equal(b.historicalTerritorialIssues.filter(i=>i.group===LIAODONG_GROUP).length,active?1:0);}
 const regions=historicalUnresolvedRegions(y,after.territorialIssues).filter(r=>r.issue.group===LIAODONG_GROUP);assert.equal(regions.length,active?1:0,`visible unresolved region ${y}`);
 const prior=active?.i??context.find(([from,to])=>from<=y&&to>=y)?.[2];assert.ok(prior);const matches=(state,pt)=>state.drawable.filter(({geometry})=>capitalInsideCountry(pt,geometry)).map(({record})=>record.sourceIndex);
 assert.deepEqual(matches(before,point),[prior],`prior port source ${y}`);assert.deepEqual(matches(before,scopePoint),[prior],`prior nearby port source ${y}`);
 if(!active){assert.deepEqual(matches(after,point),[prior]);assert.deepEqual(matches(after,scopePoint),[prior]);assert.deepEqual(after.drawable.find(d=>d.record.sourceIndex===prior),before.drawable.find(d=>d.record.sourceIndex===prior));assert.equal(source[prior].properties.Name,y===1894?'Qing Dynasty':y<=1904?'Russian Empire':y<=1945?'Empire of Japan':y<=1947?'Union of Soviet Socialist Republics':y<=1949?'Communist Party of China':"People's Republic of China");if(y>=1948&&y<=1955)chineseYears++;else if(y!==1894&&y!==1956)contextYears++;continue;}
 const [r]=old;const wanted=expected(r,pack.geometries[r.geometryId]);assert.deepEqual(cur[0],wanted.row);assert.deepEqual(next.geometries[cur[0].geometryId],wanted.geometry);const [region]=regions;assert.equal(region.id,'historical-region-'+active.component);assert.equal(region.title,LIAODONG_GROUP);assert.equal(region.rows.length,1);assert.equal(region.rows[0].sourceIndex,active.i);assert.equal(region.rows[0].name,active.name);assert.deepEqual(region.issue.geometry,wanted.issueGeometry);assert.deepEqual(region.sources,liaodongDecision(active).sources);assert.match(region.description,/не перенос к другому государству/);const shape=mapFeaturePath({type:'Feature',properties:null,geometry:region.issue.geometry});assert.ok(shape.includes('L')&&shape.includes('Z'),`nonempty actual SVG path ${y}`);
 assert.deepEqual(matches(after,point),[]);assert.deepEqual(matches(after,scopePoint),[]);assert.ok(capitalInsideCountry(point,region.issue.geometry));assert.ok(capitalInsideCountry(scopePoint,region.issue.geometry));
 assert.equal(after.drawable.filter(({record})=>record.sourceIndex===active.i).length,1);
 assert.ok(!after.drawable.some(({geometry})=>partHashes(geometry).includes(active.component)),`no sovereign copy ${y}`);
 assert.ok(!after.overlays.some(({geometry})=>partHashes(geometry).includes(active.component)),`no other-layer duplicate ${y}`);
 coveredIndex.add(active.i);contours.add(region.issue.hash);visibleYears++;sourceYears++;
}
assert.equal(visibleYears,32);assert.equal(sourceYears,32);assert.equal(contextYears,21);assert.equal(chineseYears,8);assert.deepEqual(coveredIndex,ids);assert.deepEqual(contours,new Set([h1,h2]));assert.equal(cache.size,13);assert.equal(issueGeometryIds.size,4);
console.log('Liaodong geometry/revision delta '+JSON.stringify({visible:[...expectedGeometryIds],unresolved:[...issueGeometryIds],revisions:delta}));
console.log(`Liaodong: 32 literal unresolved annual detached source components, 13 exact raw rows/13 revisions, ${expectedGeometryIds.size} revised geometry IDs/4 raw issue IDs/2 canonical contours; 61 distinct dated year cards, 21 mainland-context and 8 Chinese-map years untouched, 2 negative-control years, prior Tianjin exclusions preserved, exact component union and default visible clickable unresolved SVG verified. ${actual?'Actual generated comparison':'Production editor + actual annual packs'} PASS.`);
