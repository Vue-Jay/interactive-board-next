// The two pinned nineteenth-century records use the name and QID of the
// republic formed in 1964. Correct their historical identity and chronology,
// never their coastline or the extent of the Sultan's mainland administration.
export const zanzibarChronologyWitness=Object.freeze({
 name:"People's Republic of Zanzibar",qid:'Q157535',role:'polity',
 geometryId:'9403e242705085fcca1bc70cd144c1d8eb1796aed14253fda981130579964822',
 rows:[[11580,1856,1884],[12019,1885,1889]],
 // The normal source identity of the actual 1963 Sultanate record (13271).
 identity:['source-polity','Sultanate of Zanzibar','Q157904'],
});
const ia='https://searcharchives.bl.uk/catalog/041-004541140';
const un='https://digitallibrary.un.org/record/1477253/files/A_5238-EN.pdf#page=105';
const separation='https://digitallibrary.un.org/nanna/record/3825787/files/A_4484-E.pdf?registerDownload=1&version=1&withMetadata=0#page=29';
const independent='https://api.parliament.uk/historic-hansard/commons/1890/jun/27/the-zanzibar-protectorate';
const delimitation='https://api.parliament.uk/historic-hansard/commons/1887/feb/04/east-africa-the-london-conference-the';
const concession='https://digitallibrary.un.org/record/844840/files/A_3885-T_1339-E.pdf#page=16';
const recognition='https://api.parliament.uk/historic-hansard/commons/1888/dec/13/africa-east-coast-the-sultan-of-zanzibar';
const protectorate='https://history.state.gov/historicaldocuments/frus1890/d292';
const union='https://digitallibrary.un.org/record/776109/files/A_5701-EN.pdf#page=2';
const common=' The identical coastal/island source polygon is only a candidate, not a reconstruction of day-level borders or direct administration.';
const commonRu=' Один и тот же исходный контур побережья и островов остаётся кандидатом, а не восстановленной границей на конкретную дату или картой непосредственного управления.';
const intervals=[
 [1856,1860,'Zanzibar (sultanate during the Omani succession dispute)','Занзибар (султанат в период раздела владений Омана)',
  'After Sayyid Said died in 1856 his sons divided his dominions; the 1861 Canning arrangement formalised their separate political position. The first annual segment represents that succession and separation, not a republic or a precisely dated independent frontier.',
  'После смерти Саида ибн Султана в 1856 г. его сыновья разделили владения; соглашение, оформленное Каннингом в 1861 г., закрепило их отдельное политическое положение. Первый интервал отражает наследование и раздел, а не республику или точно датированную границу независимого государства.',[separation,ia,un]],
 [1861,1861,'Sultanate of Zanzibar (separation formalised in 1861)','Султанат Занзибар (раздел с Оманом оформлен в 1861 г.)',
  'The 1861 settlement distinguished the two states of Muscat and Zanzibar, including a subsidy obligation. Great Britain and France undertook to respect Zanzibar’s independence in 1862. The annual label marks the historical settlement, not a whole-year day-level frontier.',
  'Урегулирование 1861 г. закрепило отдельное положение Маската и Занзибара, включая обязательство выплаты субсидии. В 1862 г. Великобритания и Франция обязались уважать независимость Занзибара. Годовая подпись отражает урегулирование, но не устанавливает границу на каждый день года.',[ia,un,independent]],
 [1862,1885,'Sultanate of Zanzibar','Султанат Занзибар',
  'In the March 1862 declaration Britain and France undertook to respect the Sultan’s independence. The later People’s Republic was not the contemporary polity.',
  'В марте 1862 г. Великобритания и Франция обязались уважать независимость султана. Народная Республика Занзибар, существовавшая в 1964 г., не является политией этого периода.',[independent,ia,union]],
 [1886,1887,'Sultanate of Zanzibar (coastal delimitation in 1886)','Султанат Занзибар (соглашение о побережье 1886 г.)',
  'The 1886 arrangements delimited the Sultan’s recognised coastal and island dominions and separate British and German spheres. The parliamentary statement of February 1887 confirms that the Sultan and France assented to the parts concerning them. Recognised title, spheres of influence and administration must not be conflated.',
  'Соглашения 1886 г. определяли признанные островные и прибрежные владения султана и разграничивали британскую и германскую сферы влияния. Парламентское сообщение февраля 1887 г. подтверждает согласие султана и Франции в затрагивавшей их части. Признанный титул, сферы влияния и управление не тождественны.',[delimitation,un,protectorate]],
 [1888,1889,'Sultanate of Zanzibar (coastal concessions and administration)','Султанат Занзибар (прибрежные концессии и управление)',
  'In 1888 German customs-collection rights and company concessions changed the mainland coast’s administration; title and actual administration did not necessarily coincide. The British protectorate was proclaimed in 1890, outside these source rows.',
  'В 1888 г. передача Германии права сбора пошлин и концессии компаний меняли управление материковым побережьем; юридический титул и фактическое управление могли различаться. Британский протекторат провозглашён в 1890 г., уже за пределами этих исходных записей.',[concession,recognition,protectorate]],
];
const matches=base=>{
 const w=zanzibarChronologyWitness;
 return base.role===w.role&&base.sourceName===w.name&&base.sourceWikidata===w.qid&&base.geometryId===w.geometryId&&
  base.geometryStatus==='candidate'&&base.components.length===0&&base.memberOf.length===0&&
  w.rows.some(([index,from,to])=>base.sourceIndex===index&&base.sourceFrom===from&&base.sourceTo===to&&base.from>=from&&base.to<=to);
};
export const zanzibarChronologyCuts=base=>matches(base)?intervals.flatMap(([from,to])=>[from,to+1]):[];
export function zanzibarChronologyReview(base,from,to){
 if(!matches(base))return undefined;
 const row=intervals.find(([a,b])=>from>=a&&to<=b);
 if(!row)return undefined;
 const [,,name,nameRu,reason,reasonRu,sources]=row;
 return {name,nameRu,reason:reason+common,reasonRu:reasonRu+commonRu,sources};
}
