import assert from 'node:assert/strict';

// A company settlement is not evidence that a large surrounding province was
// under sovereign imperial administration. Keep each literal detached source
// component as an unresolved contour, never transfer it to another polity.
export const FORT_ROSS_GROUP='Форт-Росс — неуточнённые границы поселения РАК';
export const FORT_ROSS_POINT=Object.freeze([-123.243619,38.514081]);
export const fortRossSources=Object.freeze([
 'https://www.fortross.org/lib/170/sutter-inventory.pdf#page=11',
 'https://history.state.gov/historicaldocuments/frus1890/d293',
 'https://www.nps.gov/subjects/islandofthebluedolphins/timeline-1800s.htm',
 'https://home.nps.gov/subjects/nationalhistoriclandmarks/fort-ross-chapel.htm',
 'https://cdn.fortross.org/uploads/2021/09/ivan-kuskov-and-the-founding-of-fort-ross.pdf#page=19',
 'https://www.loc.gov/pictures/item/ca3644/'
]);
export const fortRossRows=Object.freeze([
 {"i":10872,"j":0,"from":1812,"to":1813,"num":44,"hash":"1d3c243198836a451be1b719ea6712dda682596c8ee4c6f5d30f3aa516b20b90","component":"623b2520acb12c96774447a3b92bc600ace340806ae83e63d2f144f916110fe2","issueGeometryId":"7049259320d9423d6c5fe36f4c78b2ab4870a51cf283ff526ff1aecdbb24dd84","rawPoint":true},
 {"i":10921,"j":0,"from":1814,"to":1814,"num":44,"hash":"a59184e7c41750bf889f1901c721c631eec2ba1d07f1244e9be09a9c6625b975","component":"623b2520acb12c96774447a3b92bc600ace340806ae83e63d2f144f916110fe2","issueGeometryId":"7049259320d9423d6c5fe36f4c78b2ab4870a51cf283ff526ff1aecdbb24dd84","rawPoint":true},
 {"i":10997,"j":0,"from":1815,"to":1823,"num":44,"hash":"046c8dd4421554d12e4bcb7a7dc68c71e12b3a7934b36f5bdcbf03772c93c367","component":"623b2520acb12c96774447a3b92bc600ace340806ae83e63d2f144f916110fe2","issueGeometryId":"7049259320d9423d6c5fe36f4c78b2ab4870a51cf283ff526ff1aecdbb24dd84","rawPoint":true},
 {"i":11131,"j":0,"from":1824,"to":1827,"num":44,"hash":"5014ff4ac02375827edc7ab759585c9e4cbf5a59f7a64d2833ca8420d139749b","component":"a9f19f8fb22dba0edd7ff305906effde0617e143e4b1ae6c9245e5052d2643fb","issueGeometryId":"6a86489e41d49e74e1cb92d583d260389d4933ba6b83d867d95cf0f95bd8c63f","rawPoint":false},
 {"i":11172,"j":0,"from":1828,"to":1829,"num":47,"hash":"1cc744bd3bcbcf79390f13f9474ba700283d180c00ae4bbb7449dfa526bea160","component":"a9f19f8fb22dba0edd7ff305906effde0617e143e4b1ae6c9245e5052d2643fb","issueGeometryId":"6a86489e41d49e74e1cb92d583d260389d4933ba6b83d867d95cf0f95bd8c63f","rawPoint":false},
 {"i":11217,"j":0,"from":1830,"to":1833,"num":47,"hash":"f988435c381305f4a68d614d213c302327bcada0299fb602922a9403206c13f8","component":"a9f19f8fb22dba0edd7ff305906effde0617e143e4b1ae6c9245e5052d2643fb","issueGeometryId":"6a86489e41d49e74e1cb92d583d260389d4933ba6b83d867d95cf0f95bd8c63f","rawPoint":false},
 {"i":11265,"j":16,"from":1834,"to":1835,"num":47,"hash":"833d7eaab572fff6444d5f37c4cec96038191f33ffe8cfb36b2a1c74f7b6c367","component":"a9f19f8fb22dba0edd7ff305906effde0617e143e4b1ae6c9245e5052d2643fb","issueGeometryId":"e23a39eae6ccc9436aac6c65b603d787d2037ed46d554e3c6b7a53dedef58c34","rawPoint":false},
 {"i":11293,"j":16,"from":1836,"to":1839,"num":48,"hash":"14f99625ef5d7e43c8d15bc8f8a1ad3818cf6bda04825ddfeb1fe9665f5e2fa1","component":"a9f19f8fb22dba0edd7ff305906effde0617e143e4b1ae6c9245e5052d2643fb","issueGeometryId":"e23a39eae6ccc9436aac6c65b603d787d2037ed46d554e3c6b7a53dedef58c34","rawPoint":false},
]);
const rationale='Fort Ross was an operating Russian-American Company settlement on Kashaya Pomo land in 1812–1841, not a demonstrated sovereign polygon over this entire imported detached region. Neither Spain nor Mexico recognized the colony. Article III of the April 1824 convention forbade future Russian establishments south of 54°40′, not an immediate evacuation of Ross. Article 1 of the 1841 sale excluded the land. Preserve the literal source component as an unresolved boundary, not a transfer or a reconstructed territorial claim.';
export const fortRossReasonRu='Поселение Росс основано Российско-американской компанией в 1812 г. на землях кашая-помо; Испания и Мексика колонию не признавали. Статья III конвенции 5 (17) апреля 1824 г. запрещала учреждать новые русские поселения южнее 54°40′ с. ш., но не требовала немедленного ухода из уже существующего Росса. Статья 1 договора продажи имущества 1841 г. прямо исключала землю. Исходный обширный контур не доказывает государственную границу или пределы владения РАК. Сохранён буквальный контур источника как неуточнённая область; он не присвоен ни одной другой стороне.';
export function deriveFortRossReview(features,{sha256,componentHash,capitalInsideCountry,existingExclusions=[],existingTransfers=[]}){
 const exclusions=[],pending=[];
 for(const row of fortRossRows){
  const {i,j,from,to,num,hash,component,issueGeometryId,rawPoint}=row,f=features[i];
  assert.ok(f,`Missing pinned Fort Ross source ${i}`);
  assert.deepEqual([f.properties.Name,f.properties.Wikidata,f.properties.Type,f.properties.FromYear,f.properties.ToYear],['Russian Empire','Q34266','POLITY',from,to]);
  assert.equal(sha256(JSON.stringify(f.geometry)),hash,`Fort Ross raw geometry changed ${i}`);
  assert.equal(f.geometry.type,'MultiPolygon');const parts=f.geometry.coordinates;assert.equal(parts.length,num);
  const polygon=parts[j];assert.equal(componentHash(polygon),component);const geometry={type:'Polygon',coordinates:polygon};assert.equal(sha256(JSON.stringify(geometry)),issueGeometryId);
  assert.equal(capitalInsideCountry(FORT_ROSS_POINT,geometry),rawPoint);
  assert.ok(!existingExclusions.some(r=>r[0]===i&&r[2]<=to&&(r[7]===undefined||r[7]>=from)&&r[3].includes(j)),`Fort Ross component previously excluded ${i}/${j}`);
  assert.ok(!existingTransfers.some(r=>r.source===i&&r.part===j&&r.from<=to&&r.to>=from),`Fort Ross component is an existing transfer donor ${i}/${j}`);
  exclusions.push([i,num,from,[j],rationale,fortRossReasonRu,fortRossSources[0],to]);
  pending.push({source:i,part:j,from,to,hash:component,group:FORT_ROSS_GROUP,reason:fortRossReasonRu,counterpartName:'Поселение РАК, земли кашая-помо и испанские/мексиканские притязания — точные пределы не установлены',evidence:fortRossSources[0],sources:[...fortRossSources],geometry});
 }
 assert.equal(exclusions.length,8);assert.equal(pending.reduce((n,r)=>n+r.to-r.from+1,0),28);
 return {exclusions,pending};
}
