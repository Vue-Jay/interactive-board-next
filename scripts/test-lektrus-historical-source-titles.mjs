// Verify the map-facing feature labels and unchanged geometry against the previous build.
// node scripts/test-lektrus-historical-source-titles.mjs UPDATED_ATLAS BASELINE_ATLAS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {historicalYearFeatureCollection,historicalYearState,validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';

const atlas=dir=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
 let cached,pack;
 return year=>{
  const block=manifest.blocks.find(b=>b.from<=year&&b.to>=year);
  if(cached!==block.file){
   cached=block.file;
   pack=validateHistoricalPack(JSON.parse(fs.readFileSync(path.join(dir,cached))),block);
  }
  return historicalYearState(pack,year);
 };
};
const [actualDir,beforeDir]=process.argv.slice(2);
assert.ok(actualDir&&beforeDir,'Pass updated and baseline atlas directories');
const current=atlas(actualDir),before=atlas(beforeDir);
const samples=[
 ['Russian Republic',1918,1919,'Российское правительство (Белое движение)'],
 ['Swedish Empire',1721,1814,'Королевство Швеция'],
 ['Helvetic Republic',1803,1813,'Швейцарская конфедерация (Акт посредничества)'],
 ['Helvetic Republic',1814,1814,'Швейцарская конфедерация (Реставрация)'],
 ['Republic of Florence',1532,1568,'Флорентийское герцогство'],
 ['Republic of Florence',1569,1737,'Великое герцогство Тосканское'],
 ['Libyan Arab Republic',1977,1985,'Социалистическая Народная Ливийская Арабская Джамахирия'],
 ['Libyan Arab Republic',1986,2010,'Великая Социалистическая Народная Ливийская Арабская Джамахирия'],
 ['Libyan Arab Republic',2011,2013,'Ливия'],
];
const touched=new Set();
let count=0;
for(const [source,from,to,ru] of samples)for(let y=from;y<=to;y++){
 const s=current(y);
 const r=s.drawable.filter(({record})=>record.sourceName===source);
 const old=before(y).drawable.filter(({record})=>record.sourceName===source);
 assert.equal(r.length,1,`${y} ${source} current`);
 assert.equal(old.length,1,`${y} ${source} baseline`);
 const {record:a}=r[0],{record:b}=old[0];
 assert.equal(a.sourceIndex,b.sourceIndex);
 assert.equal(a.sourceFrom,b.sourceFrom);
 assert.equal(a.sourceTo,b.sourceTo);
 assert.equal(a.sourceWikidata,b.sourceWikidata);
 assert.equal(a.geometryId,b.geometryId,`${y} ${source} geometry`);
 assert.equal(a.nameStatus,'reviewed');
 assert.notEqual(a.name,b.name,`${y} ${source} label should change`);
 const feature=historicalYearFeatureCollection(s).features.find(f=>f.properties.historicalRevisionId===a.id);
 assert.equal(feature.properties.NAME,ru,`${y} ${source} displayed label`);
 assert.ok(a.review.sources.length);
 touched.add(a.sourceIndex);
 count++;
}
for(const [name,y] of [['Republic of Florence',1531],['Swedish Empire',1720],['Helvetic Republic',1802],['Russian Republic',1917],['Libyan Arab Republic',1976]]){
 const original=before(y).drawable.find(({record})=>record.sourceName===name);
 const updated=current(y).drawable.find(({record})=>record.sourceName===name);
 assert.ok(original&&updated);
 assert.equal(updated.record.name,original.record.name,`${y} ${name} pre-transition`);
 assert.equal(updated.record.geometryId,original.record.geometryId);
}
assert.equal(count,351);
assert.equal(touched.size,21);
console.log(`Verified ${count} annual map labels from ${touched.size} source revisions; geometry and pre-transition labels unchanged.`);
