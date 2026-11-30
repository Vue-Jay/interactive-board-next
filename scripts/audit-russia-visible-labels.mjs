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
const {atlasCountrySymbol}=load(root+'/lektrusAtlasCountrySymbols.ts');
const {historicalConflictContext}=load(root+'/lektrusHistoricalConflictContext.ts');
const ledger=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const findings=ledger.findings.filter(r=>r.kind==='record-metadata-review'),ids=new Set(findings.map(r=>r.key));
const results=[],counts={},cardResults=[],cardCounts={};
for(const r of ledger.reviewUnits){
 const candidate=ids.has(r.id);
 const raw=r.nameRu??((r.role==='polity'||r.role==='settlement')?r.name:r.name.replace(/^\((.*)\)$/,'$1'));
 const direct=geoFeatureName({type:'Feature',geometry:null,properties:{NAME:raw}});
 const spans=[],cardSpans=[];
 for(let y=r.from;y<=r.to;y++){
  if(y===0)continue;
  const article=findHistoricalArticle(raw,y),ref=findHistoricalReference(raw,y);
  const title=r.nameRu??article?.name??ref?.title??historicalCountryName(raw);
  const visible=isRussianAtlasName(title)?title:direct;
  const category=r.geometryStatus==='rejected'?'rejected-provenance':!isRussianAtlasName(visible)?'visible-russian-label-missing':r.nameRu?'explicit-russian-label':'fallback-russian-label';
  if(r.geometryStatus!=='rejected'){
   const feature={type:'Feature',geometry:{type:'Polygon',coordinates:[]},properties:{NAME:raw,ATLAS_HISTORICAL_LABEL:r.nameRu,historicalRole:r.role}};
   const symbol=atlasCountrySymbol(feature,visible||raw,y,true);
   const independentCard=r.role==='polity'&&!r.nameRu?!!(article||ref):false;
   const sourceReview=!!r.review?.sources?.length;
   const conflict=!!historicalConflictContext(raw,y);
   const card={symbolKind:symbol.kind,symbolKey:symbol.kind==='historic'?symbol.imageUrl:null,symbolSource:symbol.sourceUrl??null,independentCard,sourceReview,conflict,role:r.role};
   const key=JSON.stringify(card),lastCard=cardSpans.at(-1);
   if(lastCard&&lastCard.to+1===y&&lastCard.key===key)lastCard.to=y;
   else cardSpans.push({from:y,to:y,key,...card});
  }
  const last=spans.at(-1);
  if(last&&last.to+1===y&&last.category===category&&last.visible===visible)last.to=y;
  else spans.push({from:y,to:y,category,visible});
 }
 if(candidate){
  for(const category of new Set(spans.map(s=>s.category)))counts[category]=(counts[category]??0)+1;
  results.push({id:r.id,name:r.name,sourceName:r.sourceName,role:r.role,spans});
 }
 if(cardSpans.length){
  const categories=new Set();
  for(const s of cardSpans){
   categories.add('symbol-'+s.symbolKind);
   if(s.symbolKind==='historic'&&!s.symbolSource)categories.add('historical-symbol-source-missing');
   if(s.symbolKind==='flag')categories.add('unexpected-modern-flag-in-history');
   if(s.role==='polity'&&!s.independentCard&&!s.sourceReview&&!s.conflict)categories.add('no-independent-card-or-review');
  }
  for(const category of categories)cardCounts[category]=(cardCounts[category]??0)+1;
  cardResults.push({id:r.id,name:r.name,role:r.role,spans:cardSpans.map(({key,...rest})=>rest)});
 }
}
fs.writeFileSync(process.argv[3],JSON.stringify({notice:'Classification of existing candidate metadata, NOT historical validation or closure. Categories may overlap across intervals.',reviewedCandidateRevisions:results.length,counts,results},null,2)+'\n');
console.log('RUSSIA_METADATA_CLASSIFICATION '+JSON.stringify({reviewedCandidateRevisions:results.length,counts}));

fs.writeFileSync(path.join(path.dirname(process.argv[3]),'russia-card-symbol-classification.json'),JSON.stringify({notice:'Runtime selection inventory; no independent source validation. Unknown-symbol fallback is intentional, not an error. Revisions may contribute to several categories.',reviewedRevisions:cardResults.length,counts:cardCounts,results:cardResults},null,2)+'\n');
console.log('RUSSIA_CARD_SYMBOL_CLASSIFICATION '+JSON.stringify({reviewedRevisions:cardResults.length,counts:cardCounts}));
