// Official constitutional names on the pinned Yugoslav source series.
// Do not introduce the 1929 and 1963 names in earlier annual records, or
// extend any candidate outline backwards through unresolved transitions.
export const yugoslaviaChronologyWitness=Object.freeze({role:'polity',qid:'Q83286',rows:[
 [12492,'Yugoslavia',1919,1919,'4cd77961cbe61c3ffd8e7852719843d314d56a9fb8802648dd1bbc3f105b72f4'],
 [12515,'Yugoslavia',1920,1935,'d5ea466e97bbe59368422314a1e92500139b2a73763dec34543e9a803b706355'],
 [12947,'Yugoslavia',1945,1945,'c9970d55c8040cd566fb59c401e21c2c260b8db42ed3e6c3c3fe7d8924af72d5'],
 [13000,'Socialist Federal Republic of Yugoslavia',1946,1946,'86ee6170b169a9d56688dd4ed75950256a9b4360c254c48a2c8f82eb7f20fd3d'],
 [13026,'Socialist Federal Republic of Yugoslavia',1947,1948,'e02964888e0f66b3245b17c097a019faff38c2860b758138ead098967e9f5321'],
 [13105,'Socialist Federal Republic of Yugoslavia',1949,1990,'a1587c707694c7574a99d027c75764f78e6dcc399d839eb9cb48713b63428e9b'],
]});
const acts='https://www.arhivyu.rs/en/leksikon-jugoslavije/konstitutivni_akti_jugoslavije';
const names='https://www.arhivyu.rs/en/izlozbe/stalna-izlozba';
const diplomatic='https://history.state.gov/historicaldocuments/frus1919v02/d834';
const assembly='https://www.parlament.gov.rs/upload/documents/activities/Istorijat%20Dom%20NS%20ENG.pdf#page=4';
const common=' The existing candidate outline and original source lineage are unchanged; these constitutional names establish neither a day-dated frontier nor actual territorial control.';
const commonRu=' Исходные кандидатный контур и идентификация источника сохраняются; конституционное название не устанавливает границу на конкретную дату или фактический территориальный контроль.';
const intervals=[
 [1919,1928,'Kingdom of Serbs, Croats and Slovenes','Королевство сербов, хорватов и словенцев',
  'The unification declaration of 1 December 1918 established the Kingdom of Serbs, Croats and Slovenes, which was also the official title in its 1921 Constitution. The later Kingdom of Yugoslavia title dates from the law of 3 October 1929.',
  'Акт объединения от 1 декабря 1918 г. учредил Королевство сербов, хорватов и словенцев; это же название закрепила Конституция 1921 г. Наименование «Королевство Югославия» введено законом от 3 октября 1929 г.',[acts,diplomatic,names]],
 [1929,1929,'Kingdom of Serbs, Croats and Slovenes → Kingdom of Yugoslavia (3 October)','Королевство сербов, хорватов и словенцев → Королевство Югославия (3 октября)',
  'The January 1929 royal law changed the system of government; the law on the name and administrative division dated 3 October 1929 changed the official state name to Kingdom of Yugoslavia. These were distinct changes within the year, not a reconstruction of administrative boundaries.',
  'Январский закон 1929 г. изменил государственное устройство; закон о названии и административном делении от 3 октября 1929 г. закрепил название «Королевство Югославия». Это отдельные события в течение года, а не восстановленные административные границы.',[acts,names]],
 [1945,1945,'Yugoslavia (DFY provisional government; FPRY proclaimed 29 November)','Югославия (временное правительство ДФЮ; ФНРЮ провозглашена 29 ноября)',
  'A unified provisional government of Democratic Federative Yugoslavia was constituted on 7 March 1945. On 29 November the Constituent Assembly abolished monarchy and proclaimed the Federal People’s Republic of Yugoslavia. The annual candidate cannot establish one uniform regime or border throughout 1945.',
  '7 марта 1945 г. сформировано единое временное правительство Демократической Федеративной Югославии. 29 ноября Учредительное собрание упразднило монархию и провозгласило Федеративную Народную Республику Югославию. Годовой кандидат не устанавливает единого режима или границы на протяжении всего 1945 г.',[acts,assembly]],
 [1946,1962,"Federal People's Republic of Yugoslavia",'Федеративная Народная Республика Югославия',
  'The republic proclaimed on 29 November 1945 and its Constitution of 31 January 1946 used the Federal People’s Republic title. The 1963 Constitution renamed it the Socialist Federal Republic; that later title is not appropriate for these earlier source years.',
  'Республика, провозглашённая 29 ноября 1945 г., и Конституция от 31 января 1946 г. закрепили название «Федеративная Народная Республика Югославия». Конституция 1963 г. ввела позднейшее название Социалистической Федеративной Республики; оно неприменимо к этим годовым записям.',[acts,assembly]],
 [1963,1963,"Yugoslavia (SFRY Constitution of 7 April)",'Югославия (конституция СФРЮ от 7 апреля)',
  'The Constitution dated 7 April 1963 renamed the state the Socialist Federal Republic of Yugoslavia. This label identifies a dated constitutional transition rather than assuming the later title for all of the year.',
  'Конституция от 7 апреля 1963 г. переименовала государство в Социалистическую Федеративную Республику Югославию. Подпись отмечает датированный конституционный переход, а не утверждает такое название весь год.',[acts,assembly]],
];
const matches=base=>{
 const w=yugoslaviaChronologyWitness;
 return base.role===w.role&&base.sourceWikidata===w.qid&&base.geometryStatus==='candidate'&&base.components.length===0&&base.memberOf.length===0&&
  w.rows.some(([index,name,from,to,hash])=>base.sourceIndex===index&&base.sourceName===name&&base.sourceFrom===from&&base.sourceTo===to&&base.geometryId===hash&&base.from>=from&&base.to<=to);
};
export const yugoslaviaChronologyCuts=base=>matches(base)?intervals.flatMap(([from,to])=>[from,to+1]):[];
export function yugoslaviaChronologyReview(base,from,to){
 if(!matches(base))return undefined;
 const interval=intervals.find(([a,b])=>from>=a&&to<=b);if(!interval)return undefined;
 const [,,name,nameRu,reason,reasonRu,sources]=interval;
 return {name,nameRu,reason:reason+common,reasonRu:reasonRu+commonRu,sources};
}
