// Inspect the current source-component backlog without regenerating the atlas.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {exactConflictGroupPrefix} from './build-lektrus-historical-timeline.mjs';
import {historicalYearFromOrdinal as year, historicalYearOrdinal as ordinal, validateHistoricalManifest} from '../src/lektrusHistoricalTimeline.ts';

function readQueue(directory) {
 const manifest=validateHistoricalManifest(JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'))));
 const rows=new Map();
 for(const block of manifest.blocks){
  const bytes=fs.readFileSync(path.join(directory,block.file));
  assert.equal(bytes.length,block.bytes,block.file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),block.sha256,block.file);
  const pack=JSON.parse(bytes);
  assert.deepEqual([pack.schema,pack.from,pack.to],[manifest.schema,block.from,block.to]);
  for(const record of pack.records)for(const issue of record.territorialIssues??[]){
   const from=ordinal(Math.max(block.from,record.from,issue.from));
   const to=ordinal(Math.min(block.to,record.to,issue.to));
   const {sourceIndex,sourceName}=record,{part,hash,group,reason,evidence,sources}=issue;
   for(let o=from;o<=to;o++){
    const key=`${sourceIndex}/${part}/${o}`;
    assert.ok(!rows.has(key),`Multiple queue rows for ${key}`);
    rows.set(key,{sourceIndex,sourceName,part,hash,group,reason,evidence,sources,ordinal:o});
   }
  }
 }
 return {sourceHash:manifest.source.sha256,rows};
}

function summarize(rows){
 const groups=new Map();
 for(const row of rows){
  let g=groups.get(row.group);
  if(!g){
   g={group:row.group,rows:[],contours:new Set(),regions:new Set(),first:row.ordinal,last:row.ordinal};
   groups.set(row.group,g);
  }
  g.rows.push(row);
  g.contours.add(row.hash);
  g.regions.add(`${row.hash}/${row.ordinal}`);
  g.first=Math.min(g.first,row.ordinal);
  g.last=Math.max(g.last,row.ordinal);
 }
 return [...groups.values()].sort((a,b)=>b.last-a.last||b.rows.length-a.rows.length);
}

function ranges(rows){
 const byComponent=new Map();
 for(const row of rows){
  const key=JSON.stringify([row.sourceIndex,row.part,row.group,row.hash,row.reason,row.evidence,row.sources]);
  if(!byComponent.has(key))byComponent.set(key,[]);
  byComponent.get(key).push(row);
 }
 const spans=[];
 for(const items of byComponent.values()){
  let current;
  for(const row of items.sort((a,b)=>a.ordinal-b.ordinal)){
   if(current?.end===row.ordinal-1){current.end=row.ordinal;continue;}
   current={row,end:row.ordinal};
   spans.push(current);
  }
 }
 return spans.sort((a,b)=>b.end-a.end||a.row.sourceIndex-b.row.sourceIndex);
}

function printRanges(rows){
 for(const {row,end} of ranges(rows)){
  const span=row.ordinal===end?year(end):`${year(row.ordinal)}…${year(end)}`;
  console.log(`  ${span}  ${row.sourceIndex}/${row.part}  ${row.sourceName}  ${row.hash.slice(0,12)}`);
 }
}

const {values,positionals}=parseArgs({allowPositionals:true,options:{group:{type:'string'},against:{type:'string'}}});
assert.equal(positionals.length,1,'Usage: node scripts/list-lektrus-territorial-queue.mjs PACK_DIR [--group TEXT] [--against BASE_PACK_DIR]');
const queue=readQueue(positionals[0]);
const before=values.against?readQueue(values.against):null;
if(before)assert.equal(before.sourceHash,queue.sourceHash,'Queue comparison requires the same pinned source');
const matches=group=>!values.group||group.toLowerCase().includes(values.group.toLowerCase());
const groups=summarize(queue.rows.values());
const output=groups.filter(g=>matches(g.group));
assert.ok(!values.group||output.length||before&&[...before.rows.values()].some(row=>matches(row.group)),`Нет групп по фильтру ${values.group}`);
for(const [title,exact] of [['Территориальная очередь',false],['Отдельный реестр точных совпадений',true]]){
 const all=groups.filter(g=>g.group.startsWith(exactConflictGroupPrefix)===exact);
 console.log(`${title} · ${all.reduce((n,g)=>n+g.rows.length,0)} исходных ячеек-лет · ${all.reduce((n,g)=>n+g.regions.size,0)} областей-лет`);
 for(const g of output.filter(g=>g.group.startsWith(exactConflictGroupPrefix)===exact)){
  console.log(`${year(g.first)}…${year(g.last)}  ${g.rows.length} / ${g.contours.size}  ${g.group.replace(exactConflictGroupPrefix,'')}`);
  if(values.group){
   printRanges(g.rows);
   for(const reason of new Set(g.rows.map(r=>r.reason)))console.log(`  ${reason}`);
   for(const source of new Set(g.rows.flatMap(r=>[r.evidence,...(r.sources??[])])))console.log(`  ${source}`);
  }
 }
}

if(before){
 const removed=[],added=[],changed=[];
 for(const [key,row] of before.rows){
  const next=queue.rows.get(key);
  if(!next){if(matches(row.group))removed.push(row);}
  else if((row.hash!==next.hash||row.group!==next.group)&&(matches(row.group)||matches(next.group)))changed.push(next);
 }
 for(const [key,row] of queue.rows)if(!before.rows.has(key)&&matches(row.group))added.push(row);
 // A disappeared row stays an audit candidate until substantive evidence and checks confirm the fix.
 for(const [title,rows] of [['Ушло из очереди, требуется подтверждение исправления',removed],['Добавлено в очередь',added],['Изменена группа или геометрия при том же исходном ключе',changed]]){
  console.log(`${title} · ${rows.length}`);
  printRanges(rows);
 }
}
