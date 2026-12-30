import assert from 'node:assert/strict';

// The 1867 treaty and formal transfer prove the year-end jurisdiction.
// This does not certify the imported territorial geometry. Reuse the exact
// component witness/third-owner gate, without permitting a near-match cap.
export const ALASKA_GROUP='Аляска — передача США в 1867 г., точная линия не установлена';
export const ALASKA_TRANSFER_YEAR=1867;
export const ALASKA_SITKA_POINT=Object.freeze([-135.336111,57.048889]);
export const alaskaSources=Object.freeze([
 'https://www.archives.gov/milestone-documents/check-for-the-purchase-of-alaska',
 'https://history.state.gov/historicaldocuments/frus1868p1/d248',
 'https://www.prlib.ru/history/619131'
]);
export const alaskaSourceRows=Object.freeze([{"i":11753,"from":1864,"to":1867,"name":"Russian Empire","qid":"Q34266","parts":51,"hash":"273686d4441913bdaceb441292723cdc119fc8f199de13d5ff116732e0001a9c"},{"i":11805,"from":1866,"to":1867,"name":"United States of America","qid":"Q30","parts":32,"hash":"a130a4d7c5e35006c7531a70e6acc50282920bee734c5d3f631dd995522658d4"},{"i":11824,"from":1868,"to":1869,"name":"United States of America","qid":"Q30","parts":49,"hash":"cd28639885afc1d213d8486a7ab3e0e0de06716fddfd806ee10a15e242341d42"}]);
// Original donor part / unique literal later US successor part / canonical hash.
export const alaskaIslandWitnesses=Object.freeze([
 [0,0,"c0adc44cac9b572adb43e28e7ee0b5ff7cab45afe252a24899c508e86d28ac7c"],
 [1,1,"99cb61ca0837e2cb6097df913f041da22f7a65f464c3f806f2244333fca5e78d"],
 [2,2,"24919edc3d6580264fdd26641aba2d28015ba47bbfa9b015210b04573cfcf600"],
 [3,3,"af0eae561f52c6fd39af884a45aeca5288a3d66aae28e55e31cdee3d7d9578f2"],
 [4,4,"d66524551fbf5c2d2d21f9f4b3899c9cbc37395a473898aa9e6e15ca95df428b"],
 [5,5,"20128fd930d5317b9b7d4e6f69bc35b8ad403b9cd7be4570fa8a55bfc731270e"],
 [6,6,"4b0478bb31146b91bc0022efef7172b79da25a844b8dbd03687ce8f5f19c7afa"],
 [7,7,"c4a509c88cc0153f4770c22cc71c7333f93cc7f7250c1cecab025e4d028b0480"],
 [8,8,"6c3d178b5669e09b3ead2874dccc0289e2dd0bbfb317aeabd7240a8f2aa22187"],
 [9,9,"87517df7175fc959d244840b4bd9c9186a145033498bd2340b09fda9823cb807"],
 [10,10,"5cc45afd5700773560b471f103366ec91e33f12da43ef6206973e20898806364"],
 [11,11,"5f9514a87dec05bac9501ceaa0f7da095907cdc84ed1381a93870f7c459d3d82"],
 [12,12,"7166a3e7913cec95177d75345c6aeaf58910c17545c7423bc591f3b50bef2ba4"],
 [14,13,"1861986ad927360eceb8cf5525493749d2b4e1a38a920c82bbb5993d6d3ccffa"],
 [16,15,"311641e900db98bc8d4150a8b849a6c18295f076a09f5bbf87da7f1090b7b66e"],
 [17,16,"1247c39181865672df15a5961a607f00f15bd0f24e5d04154d72f6996cd62103"],
 [40,44,"df84d2bbea65de47df06198643dbc039d56d850fe62ccd1ead80ce9098946b2d"],
 [41,45,"00d2f038328f4a3883915cd174a025646c0c3e08d77fb9164c44d4a5bff4a7fd"],
 [42,46,"5f83abea0ecdfcaae55a2b17e1f86b10c232fc8588bf75490270bc54ebc03874"],
 [44,47,"aaa0a284c6af6f4739463a7d3dc19d44b84d1f686c22e35f58fb7aa1746f709e"],
 [45,48,"bbd477046c390f35a507ccd18aa996899f46fc3fe0ce3261b7cb5e6c7239e679"],
]);
export const alaskaMainland=Object.freeze({"part":15,"rawHash":"d259d2af94dd6a9cb434fd5ce44efd73a816ae32e763c6cfd64d5166c863bc71","issueId":"e3a80f4a1e17848e80e89ee8eb16c7b64446e7d5df3005dc34a415c4a2d81514","witnessPart":14,"witnessHash":"2a97984824b94f4a35ec6ac18d439552eb3748d64222ca6270ac2c7b6665a5cd"});
const english='The 1867 treaty ceded Russian possessions in North America to the United States; legal cession was complete on the exchange of ratifications on 20 June and the formal delivery protocol was signed at Sitka on 18 October. Only 21 pinned detached coastal/island components have exact subsequent US witnesses and pass the existing no-competing-owner geometry gate. The large mainland/archipelago component is not an exact witness and has a raw overlap with the British colonial outline; its literal source contour is retained as a visible unresolved outline, not as Russian or independently reconstructed US sovereignty. The rest of the atlas remains approximate.';
const russian='Договор 1867 г. передал русские владения в Северной Америке США; юридическая уступка завершилась при обмене ратификациями 20 июня, протокол фактической передачи подписан в Ново-Архангельске 6 (18) октября. В годовом слое на конец 1867 г. перенесены только 21 буквально совпадающий с последующим контуром США отдельный островной/прибрежный компонент. Большой исходный материковый контур с архипелагом не имеет точного совпадения и пересекается с британской исходной заливкой; он оставлен видимым как неуточнённая география, без российской суверенной заливки. Точные исторические границы не восстановлены.';
const mainlandReason='Договор и протокол 6 (18) октября 1867 г. подтверждают передачу русских владений в Северной Америке США; 1867 г. переходный, на конец года принадлежность США установлена. Но крупный исходный компонент материка и прилегающего архипелага не совпадает полностью с первой последующей заливкой США и пересекается с британским контуром. Буквальный исходный контур сохранён как область с неуточнённой границей, а не переименован в точную государственную территорию.';
export const alaskaTransferDecision=Object.freeze({group:'Россия — датированная передача',allowSourceOverlap:false,preserveCoastalParts:true,reason:english,reasonRu:russian,sources:[...alaskaSources]});
export function alaskaCessionRoutes(){return [[-171,51,-129,72],[172,51,180,54]].map(box=>({source:11753,target:11805,witness:11824,from:1867,to:1867,box,names:alaskaSourceRows.map(r=>r.name),hashes:alaskaSourceRows.map(r=>r.hash),sources:[...alaskaSources],reasonRu:russian}));}
const ringArea=r=>Math.abs(r.slice(1).reduce((a,p,i)=>a+r[i][0]*p[1]-p[0]*r[i][1],0))/2;
const area=g=>g.reduce((a,p)=>a+ringArea(p[0])-p.slice(1).reduce((n,r)=>n+ringArea(r),0),0);
const eps=1e-8;
export const alaskaBritishOverlapWitness=Object.freeze({index:11806,part:9,hash:'d02be8e2277e1c9a54a94778e7eee2cc80afe4e94ac00af62b8fd92006587261',component:'f083241fb0b12543489eb775fc5df4cef71a868d2f348d6e10293b11087afbd3'});
export function deriveAlaskaCession1867(features,{sha256,componentHash,capitalInsideCountry,intersection,difference,deriveExactTransfers,existingExclusions=[],existingTransfers=[]}){
 for(const row of alaskaSourceRows){const f=features[row.i];assert.ok(f,`Missing Alaska source ${row.i}`);assert.deepEqual([f.properties.Name,f.properties.Wikidata,f.properties.Type,f.properties.FromYear,f.properties.ToYear],[row.name,row.qid,'POLITY',row.from,row.to]);assert.equal(f.geometry.type,'MultiPolygon');assert.equal(f.geometry.coordinates.length,row.parts);assert.equal(sha256(JSON.stringify(f.geometry)),row.hash,`Alaska source geometry changed ${row.i}`);}
 const donor=features[11753].geometry.coordinates,receiver=features[11805].geometry.coordinates,witness=features[11824].geometry.coordinates;
 const expected=alaskaIslandWitnesses.map(r=>r[0]),removed=[...expected,alaskaMainland.part].sort((a,b)=>a-b);
 assert.equal(new Set(expected).size,21);assert.equal(new Set(alaskaIslandWitnesses.map(r=>r[1])).size,21);
 // No other repair may have consumed the donor, target or witness parts in
 // this exact year, nor add a competing target transfer.
 assert.ok(!existingExclusions.some(r=>r[2]<=1867&&(r[7]===undefined||r[7]>=1867)&&([11753,11805].includes(r[0]))),`Alaska donor/receiver already edited at 1867`);
 assert.ok(!existingExclusions.some(r=>r[0]===11824&&r[2]<=1868&&(r[7]===undefined||r[7]>=1868)&&r[3].some(part=>alaskaIslandWitnesses.some(x=>x[1]===part)||part===alaskaMainland.witnessPart)),`Alaska successor witness excluded`);
 assert.ok(!existingTransfers.some(r=>r.from<=1867&&r.to>=1867&&([11753,11805].includes(r.source)||[11753,11805].includes(r.target))),`Alaska conflicting prior transfer`);
 // These are literal, already-date-line-split parts; no longitude wrapping
 // across the Pacific or interpolation. Verify the exact successor hash and
 // the absence of even partial current US overlap in the actual raw input.
 const witnessHashes=witness.map(componentHash);
 for(const [part,next,hash] of alaskaIslandWitnesses){const p=donor[part];assert.equal(componentHash(p),hash);assert.equal(witnessHashes[next],hash);assert.equal(witnessHashes.filter(h=>h===hash).length,1);const ring=p[0];assert.ok(ring.every((a,k)=>k===0||Math.abs(a[0]-ring[k-1][0])<180));assert.ok(ring.every(([x,y])=>y>=51&&y<=67&&(x>=172&&x<=180||x>=-171&&x<=-129)));assert.ok(area(intersection(p,receiver))<=eps);}
 const result=deriveExactTransfers(features,existingExclusions,alaskaCessionRoutes());
 assert.deepEqual(result.transfers.map(x=>x.part),expected,`Alaska exact gate did not return only the 21 pinned parts`);
 assert.ok(result.checks.every(c=>c.status==='transfer'));assert.deepEqual(result.exclusions.flatMap(r=>r[3]),expected);
 for(const t of result.transfers)assert.deepEqual([t.source,t.target,t.from,t.to],[11753,11805,1867,1867]);
 const main=donor[alaskaMainland.part],mainNext=witness[alaskaMainland.witnessPart];const geometry={type:'Polygon',coordinates:main};assert.equal(componentHash(main),alaskaMainland.rawHash);assert.equal(componentHash(mainNext),alaskaMainland.witnessHash);assert.equal(sha256(JSON.stringify(geometry)),alaskaMainland.issueId);assert.ok(capitalInsideCountry(ALASKA_SITKA_POINT,geometry)&&capitalInsideCountry(ALASKA_SITKA_POINT,{type:'Polygon',coordinates:mainNext}));
 // Pin the positive mismatch. Do not silently widen the strict transfer
 // gate to this near-coincident large mainland cell.
 assert.ok(area(difference(main,mainNext))>eps);assert.ok(area(intersection(main,receiver))<=eps);
 const b=features[alaskaBritishOverlapWitness.index];assert.deepEqual([b.properties.Name,b.properties.Wikidata,b.properties.FromYear,b.properties.ToYear],['British Colonial Empire','Q8680',1866,1867]);assert.equal(sha256(JSON.stringify(b.geometry)),alaskaBritishOverlapWitness.hash);const british=b.geometry.coordinates[alaskaBritishOverlapWitness.part];assert.equal(componentHash(british),alaskaBritishOverlapWitness.component);assert.ok(area(intersection(main,british))>eps,'Pinned raw British mainland overlap no longer present');
 const exclusion=[11753,donor.length,1867,removed,english,russian,alaskaSources[0],1867];
 const issue={source:11753,part:alaskaMainland.part,hash:alaskaMainland.rawHash,from:1867,to:1867,group:ALASKA_GROUP,reason:mainlandReason,counterpartName:'США на конец 1867 г.; точная линия границы не подтверждена',evidence:alaskaSources[0],sources:[...alaskaSources],geometry};
 return {exclusions:[exclusion],transfers:result.transfers.map(t=>({...t,decision:alaskaTransferDecision})),pending:[issue]};
}
