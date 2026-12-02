// Exhaustive annual Chromium DOM-handler audit. Each rendered territory per
// year receives a synthetic SVG click to verify selection and its facts.
// This does NOT prove that physical mouse/touch hit testing works. That remains
// a separate release gate; preserve the distinction in every report.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {historicalBlockForYear,historicalYearState} from '../src/lektrusHistoricalTimeline.ts';
import {historicalGapLocators} from '../src/lektrusHistoricalGapLocators.ts';
import {auditPhysicalTerritories} from './atlas-physical-input.mjs';
import {historicalUnresolvedCenters,historicalUnresolvedRegions,historicalTreatyPortCenters,historicalCorsicaLiberationCenters,historicalDatedGapCenters,historicalCenterSources} from '../src/lektrusHistoricalUnresolvedCenters.ts';
function planAnnualYears(registry,shard,shards){
 const years=[];
 for(const period of registry.periods)for(let year=period.to;year>=period.from;year--)if(year!==0)years.push({year,weight:20+period.records});
 years.sort((a,b)=>b.year-a.year);
 if(years.length!==5424||years[0].year!==2024||years.at(-1).year!==-3400||new Set(years.map(x=>x.year)).size!==years.length)throw new Error('Incomplete or duplicate annual registry');
 if(!Number.isInteger(shards)||shards<1||shards>years.length||!Number.isInteger(shard)||shard<0||shard>=shards)throw new Error('Invalid shard');
 const total=years.reduce((a,b)=>a+b.weight,0),partitions=Array.from({length:shards},()=>[]);
 let cursor=0,weight=0;
 for(const [i,entry] of years.entries()){
  if(cursor<shards-1&&partitions[cursor].length&&(weight>=total*(cursor+1)/shards||years.length-i===shards-cursor-1))cursor++;
  partitions[cursor].push(entry.year);weight+=entry.weight;
 }
 if(partitions.some(p=>!p.length))throw new Error('Empty annual shard');
 return partitions[shard];
}
async function main(){
 const require=createRequire(import.meta.url);
 const {chromium}=require(process.env.LEKTRUS_PLAYWRIGHT_MODULE||'playwright');
 const root=process.env.LEKTRUS_ANNUAL_TIMELINE_DIR,archive=process.env.LEKTRUS_ATLAS_DATA_DIR;
 assert.ok(root&&archive);
 const registry=JSON.parse(fs.readFileSync(path.join(root,'change-review-registry.json')));
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
 const shard=Number(process.env.LEKTRUS_ATLAS_SHARD??0),shards=Number(process.env.LEKTRUS_ATLAS_SHARDS??1);
 const focused=process.env.LEKTRUS_ATLAS_YEARS;
 const physicalInput=process.env.LEKTRUS_ATLAS_PHYSICAL_INPUT==='1';
 const allYears=planAnnualYears(registry,shard,shards);
 const years=focused?[...new Set(focused.split(',').map(Number))].sort((a,b)=>b-a):allYears;
 if(focused){assert.ok(shard===0&&shards===1&&years.length&&years.every(y=>y===2025||y===2026||allYears.includes(y)), 'Invalid focused annual audit years');}
 const sourceIndices=process.env.LEKTRUS_ATLAS_SOURCE_INDICES;
 const selectedSources=sourceIndices===undefined?null:[...new Set(sourceIndices.split(',').map(index=>{
  assert.match(index,/^(?:0|[1-9]\d*)$/, 'Invalid historical source index');
  const value=Number(index);assert.ok(Number.isSafeInteger(value));return value;
 }))].sort((a,b)=>a-b);
 if(selectedSources)assert.ok(focused&&years.every(y=>y<=manifest.to),'Source filtering requires explicit annual candidate years');
 const regionalPlanPath=process.env.LEKTRUS_ATLAS_REGIONAL_PLAN;
 const regionalPlan=regionalPlanPath?JSON.parse(fs.readFileSync(regionalPlanPath,'utf8')):null;
 if(regionalPlan){
  assert.ok(focused&&!selectedSources,'Regional plan requires explicit years and cannot mix source filters');
  assert.equal(regionalPlan.sourceSha256,manifest.source.sha256,'Regional plan source mismatch');
  assert.deepEqual(regionalPlan.years,years,'Regional plan years mismatch');
  assert.deepEqual(Object.keys(regionalPlan.revisionIdsByYear).map(Number).sort((a,b)=>b-a),years,'Regional plan contains missing or extra year');
  let total=0;
  for(const year of years){
   const ids=regionalPlan.revisionIdsByYear[String(year)];
   assert.ok(Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id))&&new Set(ids).size===ids.length,'Invalid regional revision IDs');
   total+=ids.length;
  }
  assert.equal(total,regionalPlan.total,'Regional plan count mismatch');
  if(total===0){
   assert.equal(process.env.LEKTRUS_ATLAS_ALLOW_EMPTY_REGIONAL_PLAN,'1','Empty regional plan needs explicit source availability mode');
   assert.equal(regionalPlan.sourceAvailabilityOnly,true,'Empty regional plan missing independent source-availability witness');
   assert.ok(Number.isInteger(regionalPlan.earliestRegionalDrawableYear)&&years.every(y=>y<regionalPlan.earliestRegionalDrawableYear),'Empty plan must precede all regional drawable revisions');
   assert.deepEqual([...regionalPlan.zeroRecordYears].sort((a,b)=>b-a),years,'Empty plan must enumerate every unavailable regional year');
  }else{
   assert.notEqual(process.env.LEKTRUS_ATLAS_ALLOW_EMPTY_REGIONAL_PLAN,'1','Source availability mode cannot accept nonempty plans');
   assert.notEqual(regionalPlan.sourceAvailabilityOnly,true,'Nonempty plan cannot claim source absence');
  }
 }
 const clickedSources=new Set();
 const output=process.env.LEKTRUS_ATLAS_AUDIT_OUTPUT||path.resolve('atlas-browser-audit');
 fs.mkdirSync(output,{recursive:true});
 const focusKey=regionalPlan?JSON.stringify(regionalPlan):selectedSources?`${years.join(',')}/${selectedSources.join(',')}`:years.join(',');
 const file=path.join(output,focused?`focused-year-audit-${createHash('sha256').update(focusKey).digest('hex').slice(0,12)}.jsonl`:`year-audit-${shard}.jsonl`);
 fs.writeFileSync(file,'');
 const receiptFile=path.join(output,`physical-receipts-${focused?path.basename(file,'.jsonl'):shard}.ndjson`);
 if(physicalInput)fs.writeFileSync(receiptFile,'');
 const reportRow=row=>{fs.appendFileSync(file,JSON.stringify(row)+'\n');};
 const browser=await chromium.launch({headless:true,...(process.env.LEKTRUS_CHROMIUM_EXECUTABLE?{executablePath:process.env.LEKTRUS_CHROMIUM_EXECUTABLE}:{})});
 let failures=0,clicked=0,passed=0,completed=0,lastBlock,pack;
 try{
  const page=await browser.newPage({viewport:{width:1360,height:1000},hasTouch:physicalInput}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route(/(?:historical-basemaps|natural-earth-vector).*\/(?:world_[^/]+\.geojson|ne_[^/]+\.geojson|index\.json)(?:\?.*)?$/,async route=>{
   const local=path.join(archive,path.basename(new URL(route.request().url()).pathname));
   if(fs.existsSync(local))await route.fulfill({path:local,contentType:'application/json',headers:{'access-control-allow-origin':'*'}});else await route.continue();
  });
  await page.goto((process.env.LEKTRUS_ATLAS_BASE_URL||'http://127.0.0.1:4175')+'/demo/board?qa-release-fixture=1&scene=history&capture=1&annualAtlas=1');
  const input=page.getByLabel('Выбрать год исторической карты');
  await input.waitFor({timeout:90000});
  await page.getByTitle('Выбрать территорию карты').click();
  await page.getByRole('option',{name:'Весь мир',exact:true}).click();
  const openYear=async year=>{
   await input.fill(String(year));await input.press('Enter');
   await page.locator(`[data-atlas-source-year="${year}"]`).waitFor({timeout:90000});
   await page.getByTitle('Вписать выбранный регион').click();
   await page.locator('.lektrus-atlas-overlay').waitFor({state:'hidden',timeout:90000});
  };
  const evaluateLayer=async (year,mode,expected,modern=false)=>page.evaluate(async ({year,mode,expected,modern,selectedSources,regionalIds})=>{
   const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
   const label=y=>y<0?`${-y} г. до н. э.`:`${y} г.`;
   const norm=s=>(s??'').replace(/\s+/g,' ').trim();
   const selector=modern?'path.lektrus-atlas-country[data-atlas-feature-index]':'path.lektrus-atlas-country[data-atlas-revision-id]';
   const nodes=[...document.querySelectorAll(selector)];
   const key=n=>modern?n.dataset.atlasFeatureIndex:n.dataset.atlasRevisionId;
   const byId=new Map(expected.map(e=>[e.id,e]));
   const rendered=nodes.map(n=>key(n));
   const renderedIds=new Set(rendered);
   const selected=selectedSources?new Set(selectedSources):null;
   const regional=regionalIds?new Set(regionalIds):null;
   const issues=[];
   if(renderedIds.size!==rendered.length)issues.push({kind:'duplicate-rendered-id'});
   if(modern){if(rendered.length!==expected.length)issues.push({kind:'modern-count-mismatch',expected:expected.length,actual:rendered.length});}
   else{
    for(const e of expected)if(!renderedIds.has(e.id))issues.push({kind:'missing-polygon',id:e.id,sourceIndex:e.sourceIndex,name:e.sourceName});
    for(const id of rendered)if(!byId.has(id))issues.push({kind:'unexpected-polygon',id});
   }
   const roleLabels={polity:'Отдельная территория',composite:'Составное объединение',relation:'Политическая связь (не государство)',settlement:'Область поселений (не государство)'};
   const results=[];
   // Use the application's actual SVG click handler. A synthetic DOM click
   // deliberately includes islands too small or covered to hit at overview.
   // This tests selection, not physical pointer hit-testing or historical truth.
   for(const n of nodes){
    const id=key(n),role=n.dataset.atlasHistoryRole??(modern?'modern':null);
    const d=n.getAttribute('d');
    if(!d||/NaN|Infinity/.test(d))issues.push({kind:'invalid-svg',id});
    if(!modern&&(role!=='polity'&&(role!==mode||n.getAttribute('fill')!=='none')))issues.push({kind:'wrong-layer-semantics',id,role});
    if(!modern&&mode!=='none'&&role==='polity')continue; // already clicked in THIS year
    if(selected&&!selected.has(byId.get(id)?.sourceIndex))continue;
    if(regional&&!regional.has(id))continue;
    const e=byId.get(id),item={id,sourceIndex:e?.sourceIndex??null,sourceName:e?.sourceName??null,role,index:n.dataset.atlasFeatureIndex,mapTitle:n.querySelector('title')?.textContent?.trim()??null,expectedName:e?.name??null,from:e?.from??null,to:e?.to??null,errors:[],candidates:[],clicked:false};
    try{
     const identity=modern?'data-atlas-feature-index':'data-atlas-revision-id';
     const live=document.querySelector(`${selector}[${identity}="${CSS.escape(id)}"][data-atlas-feature-index="${CSS.escape(item.index)}"]`);
     if(!live)throw new Error('Rendered polygon detached before click');
     live.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
     item.clicked=true;
     let card,title;const deadline=performance.now()+2500;
     do{
      card=document.querySelector(`.lektrus-atlas-info-object[data-atlas-selected-index="${CSS.escape(item.index)}"]`);
      title=card?.querySelector('.lektrus-atlas-description strong');
      if(card&&title&&card.getClientRects().length&&norm(title.textContent))break;
      await sleep(8);
     }while(performance.now()<deadline);
     if(!card||!title||!card.getClientRects().length||!norm(title.textContent))throw new Error('Selected territory card missing after click');
     item.cardTitle=norm(title.textContent);
     if(/^(undefined|null|NaN|Infinity)$/.test(item.cardTitle))item.errors.push('invalid-title');
     if(!modern&&e?.nameRu&&item.cardTitle!==norm(e.nameRu))item.errors.push('corrected-title-mismatch');
     if(item.mapTitle&&norm(item.mapTitle)!==item.cardTitle)item.candidates.push('map-card-title-difference');
     item.keyFacts=[...card.querySelectorAll('.lektrus-history-key-facts span')].map(span=>{
      const key=norm(span.querySelector('strong')?.textContent),text=norm(span.textContent);
      return {key,value:norm(text.slice(key.length))};
     });
     const facts=Object.fromEntries(item.keyFacts.map(x=>[x.key,x.value]));
     if(facts['Период карты']!==label(year))item.errors.push('wrong-card-year');
     if(!modern&&e){
      if(facts['Интервал этой версии записи']!==`${label(e.from)} – ${label(e.to)}`)item.errors.push('wrong-card-revision-interval');
      if(facts['Тип записи']!==roleLabels[e.role])item.errors.push('wrong-card-role');
      if(e.from>year||e.to<year)item.errors.push('source-interval-excludes-year');
     }
     item.articleMissing=!!card.querySelector('.lektrus-history-missing-facts');
     item.articleText=norm(card.querySelector('.lektrus-history-article')?.textContent);
     item.sources=[...card.querySelectorAll('.lektrus-atlas-description a[href]')].map(a=>a.getAttribute('href'));
     if(item.articleMissing)item.candidates.push('missing-independent-article');
     if(!modern&&e&&e.sourceName!==e.name&&!e.nameRu)item.candidates.push('source-name-differs');
    }catch(error){item.errors.push(String(error?.message??error));}
    results.push(item);
   }
   return {mode,rendered,issues,results};
  },{year,mode,expected,modern,selectedSources,regionalIds:regionalPlan?.revisionIdsByYear[String(year)]??null});
  const auditLayer=async(year,mode,expected,modern=false)=>{
   const layer=await evaluateLayer(year,mode,expected,modern);
   if(physicalInput){
    const focusedIds=process.env.LEKTRUS_ATLAS_PHYSICAL_IDS?.split(',');
    const targets=focusedIds?layer.results.filter(r=>focusedIds.includes(r.id)):layer.results;
    layer.physicalResults=await auditPhysicalTerritories(page,targets,modern,result=>{
     fs.appendFileSync(receiptFile,JSON.stringify({year,mode,sourceSha256:manifest.source.sha256,...result})+'\n');
    });
    for(const r of layer.physicalResults)if(r.errors.length)layer.issues.push({kind:'physical-pointer-failure',id:r.id,errors:r.errors});
   }
   return layer;
  };
  const runYear=async year=>{
   const row={year,shard,source:year===2026?'Natural Earth historical archive overview':year===2025?'missing':'Cliopatria 0.2.1',coverageStatus:'candidate',interactionMethod:'synthetic-svg-dom-click',physicalClicks:0,expectedClicks:null,issues:[],layers:[],gaps:[],rejected:[],pageErrors:[],completed:false};
   if(selectedSources)row.selectedSourceIndices=selectedSources;
   const errorStart=completed===0?0:errors.length;
   if(physicalInput)row.interactionMethod='synthetic-svg-dom-click-and-trusted-mouse-touch';
   try{
    if(year===2025){
     await openYear(2025);
     await page.locator('[data-atlas-uncovered-year="2025"]').waitFor({state:'visible',timeout:90000});
     const noData=await page.locator('[data-atlas-uncovered-year="2025"]').textContent();
     if(!noData?.includes('не копирует соседние годы'))row.issues.push({kind:'missing-no-fallback-explanation'});
     await page.getByRole('tab',{name:'Изменения'}).click();
     await page.locator('[data-atlas-comparison-unavailable="true"]').waitFor({state:'visible',timeout:5000});
     if(await page.locator('.lektrus-atlas-changes').count())row.issues.push({kind:'false-state-extinction-from-missing-data'});
     if(await page.locator('.lektrus-atlas-compare').count())row.issues.push({kind:'historical-comparison-enabled-without-source'});
     await page.getByRole('tab',{name:'Территории'}).click();
     const stale=await page.locator('path.lektrus-atlas-country[data-atlas-feature-index]').count();
     if(stale)row.issues.push({kind:'stale-polygons-on-unsupported-year',actual:stale});
     row.coverageStatus='missing-dated-source';row.expectedClicks=0;
     row.gaps.push({name:'Весь мир',reason:'2025: датированный независимый слой отсутствует'});
    }else if(year===2026){
     await openYear(year);
     const modern=JSON.parse(fs.readFileSync(path.join(archive,'ne_10m_admin_0_countries_rus.geojson'),'utf8'));
     const expected=modern.features.filter(f=>['Polygon','MultiPolygon'].includes(f.geometry?.type)).map((f,i)=>({id:String(i),sourceName:f.properties?.NAME??f.properties?.ADMIN??null}));
     row.coverageStatus='archived-overview-not-2026';row.expectedClicks=expected.length;
     row.gaps.push({name:'Весь мир',reason:'2026: отображается архивный обзор, а не точный датированный слой'});
     row.layers.push(await auditLayer(year,'none',expected,true));
    }else{
     const block=historicalBlockForYear(manifest,year);
     if(!block)throw new Error(`No manifest block for ${year}`);
     if(lastBlock!==block.file){pack=JSON.parse(fs.readFileSync(path.join(root,block.file)));lastBlock=block.file;}
     const state=historicalYearState(pack,year);
     row.gaps=state.coverageGaps;row.rejected=state.rejected.map(r=>({id:r.id,name:r.name,sourceIndex:r.sourceIndex,review:r.review}));
     row.coverageStatus=state.status;
     const drawable=[...state.drawable,...state.overlays];
     if(regionalPlan){
      const ids=regionalPlan.revisionIdsByYear[String(year)],available=new Set(drawable.map(({record})=>record.id));
      for(const id of ids)if(!available.has(id))row.issues.push({kind:'regional-plan-revision-not-drawable',id});
      row.expectedClicks=ids.length;
     }else row.expectedClicks=selectedSources?drawable.filter(({record})=>selectedSources.includes(record.sourceIndex)).length:drawable.length;
     await openYear(year);
     const gaps=page.locator('[data-atlas-annual-gap-count]');
     const gapCount=await gaps.count();
     if(gapCount!==(state.coverageGaps.length?1:0))row.issues.push({kind:'wrong-gap-warning-count',expected:state.coverageGaps.length,actual:gapCount});
     if(gapCount===1&&Number(await gaps.getAttribute('data-atlas-annual-gap-count'))!==state.coverageGaps.length)row.issues.push({kind:'wrong-gap-warning-value'});
     row.territorialIssues=state.territorialIssues.map(({geometry,...issue})=>issue);
     const pending=page.locator('[data-atlas-unresolved-count]');
     const pendingCount=await pending.count();
     if(pendingCount!==(state.territorialIssues.length?1:0)||(pendingCount===1&&Number(await pending.getAttribute('data-atlas-unresolved-count'))!==state.territorialIssues.length))row.issues.push({kind:'wrong-territorial-reconstruction-warning'});
     const outlineCount=await page.locator('[data-atlas-unresolved-territories] path').count();
     if(outlineCount!==new Set(state.territorialIssues.map(i=>i.hash)).size)row.issues.push({kind:'wrong-territorial-reconstruction-outline-count',actual:outlineCount});
     const regions=historicalUnresolvedRegions(year,state.territorialIssues);
     const interiors=page.locator('[data-atlas-unresolved-interior]');
     if(await interiors.count()!==regions.length)row.issues.push({kind:'wrong-unresolved-interior-count'});
     const coreCount=state.drawable.filter(e=>e.record.mapPartition?.kind==='documented-core').length;
     if(await page.locator('[data-atlas-documented-core]').count()!==coreCount)row.issues.push({kind:'wrong-documented-core-count'});
     row.unresolvedRegions=[];
     for(const region of regions){
      const item={id:region.id,clicked:false,verified:false};
      try{
       const interior=page.locator(`[data-atlas-unresolved-interior="${region.id}"]`);
       assert.equal(await interior.getAttribute('pointer-events'),'fill');
       await interior.dispatchEvent('click');item.clicked=true;
       const card=page.locator(`.lektrus-atlas-info-object [data-atlas-selected-unresolved="${region.id}"]`);
       await card.waitFor({state:'visible',timeout:5000});
       const actual=await card.locator('a[href]').evaluateAll(links=>links.map(a=>a.getAttribute('href')));
       item.verified=JSON.stringify(actual)===JSON.stringify(region.sources);
       if(!item.verified)row.issues.push({kind:'wrong-unresolved-region-sources',id:region.id});
      }catch(error){row.issues.push({kind:'unresolved-region-card-error',id:region.id,message:String(error?.message??error)});}
      row.unresolvedRegions.push(item);
     }
     const expectedLocators=state.coverageGaps.flatMap(g=>historicalGapLocators[g.name]?[historicalGapLocators[g.name].iso]:[]).sort();
     const actualLocators=await page.locator('[data-atlas-gap-locator]').evaluateAll(nodes=>nodes.map(n=>n.dataset.atlasGapLocator).sort());
     if(JSON.stringify(actualLocators)!==JSON.stringify(expectedLocators))row.issues.push({kind:'wrong-gap-locators',expected:expectedLocators,actual:actualLocators});
     const centers=[...historicalUnresolvedCenters(year,state.territorialIssues),...historicalTreatyPortCenters(year),...historicalCorsicaLiberationCenters(year),...historicalDatedGapCenters(year)];
     const actualCenters=await page.locator('[data-atlas-historical-center]').evaluateAll(nodes=>nodes.map(n=>n.dataset.atlasHistoricalCenter).sort());
     if(JSON.stringify(actualCenters)!==JSON.stringify(centers.map(c=>c.id).sort()))row.issues.push({kind:'wrong-historical-center-locators',expected:centers.map(c=>c.id),actual:actualCenters});
     row.historicalCenters=[];
     for(const center of centers){
      const item={id:center.id,title:center.title,clicked:false,verified:false};
      try{
       await page.locator(`[data-atlas-historical-center="${center.id}"]`).dispatchEvent('click');item.clicked=true;
       const card=page.locator('.lektrus-atlas-info-object .lektrus-atlas-description').filter({hasText:center.title});
       await card.waitFor({state:'visible',timeout:5000});
       const links=await card.locator('a[href]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')));
       item.verified=JSON.stringify(links)===JSON.stringify(historicalCenterSources(center));
       if(!item.verified)row.issues.push({kind:'wrong-historical-center-source',id:center.id});
      }catch(error){row.issues.push({kind:'historical-center-card-error',id:center.id,message:String(error?.message??error)});}
      row.historicalCenters.push(item);
     }
     const layer=page.getByLabel('Дополнительный исторический слой');
     for(const mode of ['none','composite','relation','settlement']){
      try{
       const expected=[...state.drawable,...state.overlays.filter(r=>r.record.role===mode)].map(({record:r})=>({id:r.id,sourceIndex:r.sourceIndex,sourceName:r.sourceName,name:r.name,nameRu:r.nameRu,role:r.role,from:r.from,to:r.to}));
       // Slow CI can be busy painting detailed SVG after a trusted zoom.
       // Require the native control and every expected rendered revision to
       // actually change before inspecting the layer, without skipping it.
       await layer.selectOption(mode,{timeout:60000});
       await page.waitForFunction(({mode,ids})=>{
        const control=document.querySelector('select[aria-label="Дополнительный исторический слой"]');
        if(control?.value!==mode)return false;
        const rendered=[...document.querySelectorAll('path.lektrus-atlas-country[data-atlas-revision-id]')].map(n=>n.dataset.atlasRevisionId);
        const unique=new Set(rendered);
        return rendered.length===ids.length&&unique.size===ids.length&&ids.every(id=>unique.has(id));
       },{mode,ids:expected.map(e=>e.id)},{timeout:60000});
       await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
       row.layers.push(await auditLayer(year,mode,expected));
      }catch(error){row.issues.push({kind:'layer-error',mode,message:String(error?.message??error)});}
     }
     await layer.selectOption('none',{timeout:60000});
    }
    row.completed=true;
   }catch(error){row.issues.push({kind:'year-error',message:String(error?.message??error)});}
   row.pageErrors=errors.slice(errorStart);
   const items=row.layers.flatMap(x=>x.results),count=items.filter(x=>x.clicked).length,ok=items.filter(x=>x.clicked&&!x.errors.length).length;
   if(regionalPlan){
    const expected=regionalPlan.revisionIdsByYear[String(year)];
    const actual=items.filter(x=>x.clicked).map(x=>x.id).sort();
    if(JSON.stringify(actual)!==JSON.stringify([...expected].sort()))row.issues.push({kind:'regional-revision-coverage-mismatch',expected,actual});
   }
   if(row.expectedClicks!==null&&count!==row.expectedClicks)row.issues.push({kind:'year-click-count-mismatch',expected:row.expectedClicks,actual:count});
   const issueCount=row.issues.length+row.pageErrors.length+row.layers.reduce((n,l)=>n+l.issues.length,0)+items.filter(x=>x.errors.length).length;
   const physical=row.layers.flatMap(l=>l.physicalResults??[]);
   row.physicalClicks=physical.filter(r=>r.mouse).length;
   row.physicalTouchTaps=physical.filter(r=>r.touch).length;
   row.summary={expected:row.expectedClicks,clicked:count,verified:ok,attempted:items.length,issues:issueCount,candidates:items.filter(x=>x.candidates.length).length,coverageGaps:row.gaps.length,rejected:row.rejected.length,physicalClicks:row.physicalClicks,physicalTouchTaps:row.physicalTouchTaps,physicalExpected:physicalInput?items.length:0};
   if(selectedSources)for(const item of items)if(item.clicked)clickedSources.add(item.sourceIndex);
   reportRow(row);clicked+=count;passed+=ok;failures+=issueCount;completed++;
   console.log(`ATLAS_YEAR ${JSON.stringify({year,completed:row.completed,coverageStatus:row.coverageStatus,...row.summary})}`);
   if(issueCount)console.log(`ATLAS_YEAR_ISSUES ${JSON.stringify({year,issues:row.issues,layerIssues:row.layers.flatMap(l=>l.issues),cards:items.filter(x=>x.errors.length).slice(0,20).map(x=>({id:x.id,sourceIndex:x.sourceIndex,cardTitle:x.cardTitle,errors:x.errors})),pageErrors:row.pageErrors})}`);
  };
  if(shard===0&&!focused){await runYear(2026);await runYear(2025);}
  for(const year of years)await runYear(year);
  if(selectedSources){
   const unmatched=selectedSources.filter(index=>!clickedSources.has(index));
   if(unmatched.length){console.error(`No matching drawable revision clicked for source indices ${unmatched.join(', ')}`);failures++;}
  }
  console.log(`Shard ${shard}: ${completed} years, ${clicked} synthetic SVG DOM-handler dispatches, ${passed} card checks, ${failures} technical issues. ${physicalInput?'Trusted mouse/touch receipts saved for every attempted territory; inspect failures.':'Physical pointer hit-testing NOT performed.'} Independent historical accuracy remains UNVERIFIED.`);
  if(failures||completed!==years.length+(shard===0&&!focused?2:0))process.exitCode=1;
 }finally{await browser.close();}
}
await main();
