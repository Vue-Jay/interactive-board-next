import assert from 'node:assert/strict';

// Exact detached source cells are not proof of sovereignty or the surveyed
// lease boundary. Later huge mainland/occupation polygons are not cut.
export const LIAODONG_GROUP='Порт-Артур и Дальний — принадлежность и аренда, точная граница не восстановлена';
export const LIAODONG_POINT=Object.freeze([121.25,38.783333]);
export const liaodongRows=Object.freeze([
 {"i":12137,"j":12,"from":1895,"to":1897,"name":"Empire of Japan","qid":"Q188712","parts":25,"hash":"033f5de582e1de8f2b06a943cac759db2ec2b6eabd8b88c342783510f8cbd6c0","component":"5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4","issueGeometryId":"5a0c59fb8db182eebc55eb1b8bcc6c1a8efe617fd41709cb5a62a385b10624a0"},
 {"i":12179,"j":19,"from":1898,"to":1899,"name":"Russian Empire","qid":"Q34266","parts":37,"hash":"f3febe0ce488d9cbff2840f8f3ca8fc19df76a8856cced4f36442cef2ea5cb08","component":"5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4","issueGeometryId":"25488d890fef5c5df1c39dd906e9716b6d7a3d798419474a224fda27df737934"},
 {"i":12260,"j":13,"from":1905,"to":1910,"name":"Empire of Japan","qid":"Q188712","parts":29,"hash":"4a37b38a7048b9c0d1cd5c469f7025960cb936ad453b3b0090f876e7495507b8","component":"5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4","issueGeometryId":"25488d890fef5c5df1c39dd906e9716b6d7a3d798419474a224fda27df737934"},
 {"i":12306,"j":14,"from":1911,"to":1914,"name":"Empire of Japan","qid":"Q188712","parts":31,"hash":"d4b3f3e9028624189abffe9c753d4c238b8a471711eb42f4414222882b347f29","component":"5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4","issueGeometryId":"25488d890fef5c5df1c39dd906e9716b6d7a3d798419474a224fda27df737934"},
 {"i":12371,"j":16,"from":1915,"to":1916,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"6ac799e50576b7f6220e1e5a8add131aab25724d65a961edfc6f4146e5ccdce7","component":"5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4","issueGeometryId":"b5823f292d37bd62e9042b30cf4f136b26a97e789c8f77470b65a5c9feaff540"},
 {"i":12440,"j":16,"from":1917,"to":1919,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"894bc825165dbf1a7d5cc62b0a9b61c67d1d028e9ffed22edc821644f918a6ae","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12522,"j":17,"from":1920,"to":1921,"name":"Empire of Japan","qid":"Q188712","parts":37,"hash":"6f34199860cebe0a1cd8b1efda6dc822943ba194858077ab1e1ed575a9ed88a2","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12577,"j":17,"from":1922,"to":1923,"name":"Empire of Japan","qid":"Q188712","parts":37,"hash":"97e78edf3bdfd329cbec7d88b364d416a94d29b4cb693396e586f2e995d3e948","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12617,"j":16,"from":1924,"to":1925,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"54d723167a43bf10d7047bab03f2fea2e6c9c410492979d2d96767e133670415","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12632,"j":16,"from":1926,"to":1926,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"efef3440c54323df2702ca5ea8f719e4e89706fb8a8400d5db255141d83edee7","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12649,"j":16,"from":1927,"to":1927,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"d39db843912cb8762e06d737bb2094103902ed48b0fd08375abefecf889ab1c6","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12667,"j":16,"from":1928,"to":1928,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"65864b997aff1d13fa4a6333bb437f5d537c62d3c3b7f86c913dbd5a925d7c15","component":"2537525468e61bbebc251773c5d8b5e543bb38178e23f22ac978e3d8b416a839","issueGeometryId":"13226b745dc30b2965a31f4d5163044bb995ace8cc5779f5f939ff21e3b21202"},
 {"i":12678,"j":16,"from":1929,"to":1931,"name":"Empire of Japan","qid":"Q188712","parts":36,"hash":"debe6dade022e5ce223ca61bbfcd2db311105703953a0d01741537f2213858f3","component":"5b307d7dc860c5210c7b3a043f582e22aa3197ac4e32afb94b8b2903a1ececa4","issueGeometryId":"b5823f292d37bd62e9042b30cf4f136b26a97e789c8f77470b65a5c9feaff540"},
]);
export const liaodongSources=Object.freeze({
 shimonoseki:'https://history.state.gov/historicaldocuments/frus1895p1/d203',
 retrocession:'https://www.taiwandocuments.net/liaotung.htm',
 japaneseArchive:'https://www.jacar.go.jp/english/exhibition/jacarbl-fsjwar-e/about/p004.html',
 russianLease:'https://history.state.gov/historicaldocuments/frus1898/d112',
 russianLeaseText:'https://history.state.gov/historicaldocuments/frus1900/d508',
 manchuria1902:'https://history.state.gov/historicaldocuments/frus1902/d231',
 portsmouth:'https://history.state.gov/historicaldocuments/frus1905/d915',
 portsmouthRu:'https://www.prlib.ru/history/619512',
 extension1915:'https://history.state.gov/historicaldocuments/frus1915/d153',
 manchukuo:'https://history.state.gov/historicaldocuments/frus1944v05/d1211',
 soviet1945:'https://treaties.un.org/doc/Publication/UNTS/Volume%2010/v10.pdf#page=370',
 soviet1945Civil:'https://treaties.un.org/doc/Publication/UNTS/Volume%2010/v10.pdf#page=372',
 soviet1950:'https://treaties.un.org/doc/Publication/UNTS/Volume%20226/v226.pdf#page=56',
 extension1952:'https://treaties.un.org/doc/Publication/UNTS/Volume%20226/v226.pdf#page=62',
 withdrawal1954:'https://treaties.un.org/doc/Publication/UNTS/Volume%20226/v226.pdf#page=70',
 withdrawal1955:'https://www.prlib.ru/history/618912',
 point:'https://msi.nga.mil/api/publications/download?key=16694491%2FSFH00000%2FPub157bk.pdf#page=155'
});
const limit='The literal detached source component is retained as a visible unresolved outline; it is not evidence of the full sovereign or leased territory, and is not assigned to a new political owner.';
const limitRu='Буквальный отдельный контур сохранён как видимая неуточнённая область; это не подтверждённая граница суверенной или арендованной территории и не перенос к другому государству.';
export function liaodongDecision(row){const s=liaodongSources;
 if(row.i===12137)return {reason:'The April 1895 Treaty of Shimonoseki ceded the southern Fengtian region to Japan, but the Convention of 8 November 1895 returned it to Chinese sovereignty and prescribed evacuation. The year 1895 is transitional; 1896–1897 cannot be treated as continuing Japanese sovereign territory. '+limit,reasonRu:'Симоносекский договор апреля 1895 г. уступал Японии южную часть Фэнтянь, но конвенция 8 ноября 1895 г. вернула её под суверенитет Китая и предусматривала вывод японских войск. 1895 г. переходный; в 1896–1897 гг. японский суверенитет над Ляодуном не продолжался. '+limitRu,counterpart:'Китай после возвращения 1895 г.; точная историческая граница не установлена',sources:[s.retrocession,s.shimonoseki,s.japaneseArchive]};
 if(row.i===12179)return {reason:'Article I of the Russo-Chinese convention signed 27 March 1898 granted a lease of Port Arthur and Talien, expressly preserving China’s sovereignty; this was administration under a lease, not Russian sovereign cession. '+limit,reasonRu:'Статья I русско-китайской конвенции 15 (27) марта 1898 г. передавала Порт-Артур и Дальний России в аренду с прямым сохранением суверенных прав Китая. 1898 г. переходный; русское управление по аренде не означает присоединения к России. '+limitRu,counterpart:'Китай — суверенные права; российская администрация по аренде с 1898 г.',sources:[s.russianLease,s.russianLeaseText]};
 if(row.from<1915)return {reason:'Article V of the 1905 Treaty of Portsmouth transferred the Russian lease of Port Arthur, Talien and associated rights to Japan with Chinese consent, not ownership of sovereign territory. The transition year 1905 must not be interpreted as a full-year Japanese sovereignty claim. '+limit,reasonRu:'Статья V Портсмутского мирного договора 1905 г. передавала Японии с согласия Китая российские арендные права на Порт-Артур и Дальний, а не суверенную территорию Китая. 1905 г. переходный; японская администрация не равна государственному присоединению. '+limitRu,counterpart:'Китай — исходный суверенитет; японская администрация по переданной аренде',sources:[s.portsmouth,s.portsmouthRu,s.russianLease]};
 return {reason:'Japan administered Port Arthur and Dairen under the transferred 1905 lease. In 1915 the lease was extended to 99 years under a Sino-Japanese treaty; China contested its validity. Lease administration and international title are not the same. '+limit,reasonRu:'Япония управляла Порт-Артуром и Дальним по переданной в 1905 г. аренде. По договору 1915 г. срок аренды продлевался до 99 лет; Китай впоследствии оспаривал действительность продления. Арендное управление не означает суверенного присоединения. '+limitRu,counterpart:'Японская арендная администрация; китайские права и спорность продления',sources:[s.extension1915,s.portsmouth,s.manchukuo]};
}
export function deriveLiaodongReview(features,{sha256,componentHash,capitalInsideCountry,existingExclusions=[],existingTransfers=[]}){
 const exclusions=[],pending=[];
 for(const row of liaodongRows){const {i,j,from,to,name,qid,parts,hash,component,issueGeometryId}=row,f=features[i];assert.ok(f,`Missing Liaodong source ${i}`);assert.deepEqual([f.properties.Name,f.properties.Wikidata,f.properties.Type,f.properties.FromYear,f.properties.ToYear],[name,qid,'POLITY',from,to]);assert.equal(f.geometry.type,'MultiPolygon');assert.equal(f.geometry.coordinates.length,parts);assert.equal(sha256(JSON.stringify(f.geometry)),hash);const p=f.geometry.coordinates[j];assert.equal(componentHash(p),component);const geometry={type:'Polygon',coordinates:p};assert.equal(sha256(JSON.stringify(geometry)),issueGeometryId);assert.ok(capitalInsideCountry(LIAODONG_POINT,geometry));assert.ok(p[0].every(([x,y])=>x>=121&&x<=122.5&&y>=38.7&&y<=39.5));
  // Existing Tianjin exclusions in the same post-1905 Japanese rows are
  // independent, and must remain exactly as previously reviewed.
  const prior=new Set(existingExclusions.filter(r=>r[0]===i&&r[2]<=to&&(r[7]===undefined||r[7]>=from)).flatMap(r=>r[3]));assert.ok(!prior.has(j),`Liaodong component already excluded ${i}/${j}`);if(row.from>=1905)assert.deepEqual([...prior].sort((a,b)=>a-b),[j-1,j+1],`Unexpected prior Japanese reviewed parts ${i}`);else assert.equal(prior.size,0);
  assert.ok(!existingTransfers.some(r=>r.source===i&&r.part===j&&r.from<=to&&r.to>=from));assert.ok(!existingTransfers.some(r=>r.target===i&&r.from<=to&&r.to>=from),`Unexpected simultaneous target transfer ${i}`);
  const d=liaodongDecision(row);exclusions.push([i,parts,from,[j],d.reason,d.reasonRu,d.sources[0],to]);pending.push({source:i,part:j,from,to,hash:component,group:LIAODONG_GROUP,reason:d.reasonRu,counterpartName:d.counterpart,evidence:d.sources[0],sources:d.sources,geometry});
 }
 assert.equal(exclusions.length,13);assert.equal(pending.reduce((n,r)=>n+r.to-r.from+1,0),32);return {exclusions,pending};
}
