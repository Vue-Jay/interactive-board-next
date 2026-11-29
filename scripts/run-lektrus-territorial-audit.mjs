import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const {values,positionals}=parseArgs({
 allowPositionals:true,
 options:{archive:{type:'string'},against:{type:'string'}},
});
assert.ok(positionals.length===2&&values.archive,'Usage: npm run atlas:audit -- SOURCE OUTPUT --archive ARCHIVE_DIR [--against BASE_OUTPUT]');
const [source,output]=positionals.map(file=>path.resolve(file));
const baseline=values.against&&path.resolve(values.against);
assert.notEqual(output,baseline,'The baseline must be a separate atlas output directory');
for(const file of [source,path.join(values.archive,'ne_10m_admin_0_countries.geojson')]){
 assert.ok(fs.statSync(file).isFile(),`Missing input file: ${file}`);
}
if(baseline){
 assert.ok(fs.statSync(path.join(baseline,'manifest.json')).isFile());
 assert.notEqual(fs.realpathSync(baseline),fs.existsSync(output)?fs.realpathSync(output):output,'The baseline must be a separate atlas output directory');
}

const logs=path.join(output,'logs');
fs.mkdirSync(logs,{recursive:true});
const steps=[
 ['build','build-lektrus-historical-timeline.mjs',[source,output]],
 ['annual','test-lektrus-historical-timeline.mjs',[output,source]],
 ['changes','audit-lektrus-historical-changes.mjs',[output,source]],
];
for(const [label,script,args] of steps){
 const start=performance.now();
 const log=path.join(logs,`${label}.log`);
 const fd=fs.openSync(log,'w');
 let result;
 try{
  result=spawnSync(process.execPath,['--max-old-space-size=4096',fileURLToPath(new URL(script,import.meta.url)),...args],{
   stdio:['ignore',fd,fd],
   env:{...process.env,LEKTRUS_GAP_LOCATOR_SOURCE_FILE:path.resolve(values.archive,'ne_10m_admin_0_countries.geojson')},
  });
 }finally{fs.closeSync(fd);}
 if(result.error)throw result.error;
 if(result.status!==0){
  console.error(`${label} failed (${result.signal??result.status}); ${log}`);
  console.error(fs.readFileSync(log,'utf8').trimEnd().split('\n').slice(-24).join('\n'));
  process.exit(result.status??1);
 }
 console.log(`${label} OK · ${((performance.now()-start)/1000).toFixed(1)} s`);
}
const ledgerLine=fs.readFileSync(path.join(logs,'annual.log'),'utf8').split('\n').find(line=>line.startsWith('Historical audit ledger: '));
assert.ok(ledgerLine,'Annual report did not publish its audit ledger');
const {territorial}=JSON.parse(ledgerLine.slice('Historical audit ledger: '.length));
console.log(`Territorial ledger · ${territorial.resolved}/${territorial.total} closed · ${territorial.open} open`);

if(baseline){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('list-lektrus-territorial-queue.mjs',import.meta.url)),output,'--against',baseline],{stdio:'inherit'});
 if(result.error)throw result.error;
 if(result.status!==0)process.exit(result.status??1);
}
console.log(`Full verification logs · ${logs}`);
