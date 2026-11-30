// Diagnostics only: distinguish raw unreviewed names from visible Russian label gaps.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const root=path.resolve('src'),cache=new Map();
function load(file){
 file=path.resolve(file.endsWith('.ts')?file:file+'.ts');
 if(cache.has(file))return cache.get(file);
 const exp={};cache.set(file,exp);
 const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('exports','require',js)(exp,id=>{
   if(!id.startsWith('.'))throw Error('Unexpected nonlocal dependency '+id);
   return load(path.resolve(path.dirname(file),id));
 });
 return exp;
}
const {geoFeatureName,historicalCountryName,isRussianAtlasName}=load(root+'/lektrusAtlasData.ts');
const {findHistoricalArticle}=load(root+'/lektrusHistoryEncyclopedia.ts');
const {findHistoricalReference}=load(root+'/lektrusHistoricalReferences.ts');
const ledger=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const findings=ledger.findings.filter(r=>r.kind==='record-metadata-review'),ids=new Set(findings.map(r=>r.key));
const results=[],counts={};
for(const r of ledger.reviewUnits){
 if(!ids.has(r.id))continue;
 const raw=r.nameRu??((r.role==='polity'||r.role==='settlement')?r.name:r.name.replace(/^\((.*)\)$/,'$1'));
 const direct=geoFeatureName({type:'Feature',geometry:null,properties:{NAME:raw}});
 const spans=[];
 for(let y=r.from;y<=r.to;y++){
  if(y===0)continue;
  const article=findHistoricalArticle(raw,y),ref=findHistoricalReference(raw,y);
  const title=r.nameRu??article?.name??ref?.title??historicalCountryName(raw);
  const visible=isRussianAtlasName(title)?title:direct;
  const category=r.geometryStatus==='rejected'?'rejected-provenance':!isRussianAtlasName(visible)?'visible-russian-label-missing':r.nameRu?'explicit-russian-label':'fallback-russian-label';
  const last=spans.at(-1);
  if(last&&last.to+1===y&&last.category===category&&last.visible===visible)last.to=y;
  else spans.push({from:y,to:y,category,visible});
 }
 for(const category of new Set(spans.map(s=>s.category)))counts[category]=(counts[category]??0)+1;
 results.push({id:r.id,name:r.name,sourceName:r.sourceName,role:r.role,spans});
}
fs.writeFileSync(process.argv[3],JSON.stringify({notice:'Classification of existing candidate metadata, NOT historical validation or closure. Categories may overlap across intervals.',reviewedCandidateRevisions:results.length,counts,results},null,2)+'\n');
console.log('RUSSIA_METADATA_CLASSIFICATION '+JSON.stringify({reviewedCandidateRevisions:results.length,counts}));
