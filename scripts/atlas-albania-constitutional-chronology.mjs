// The pinned source anticipates Albania's 1976 state title by three decades.
// Mark the documented 1946/1976/1991 constitutional changes. Never infer a
// different border or add a new entity from a change of official name.
export const albaniaChronologyWitness=Object.freeze({role:'polity',qid:'Q467864',rows:[
 [12984,"People's Socialist Republic of Albania",1946,1947,'76b638a2d38316b920020c31c81199d753a8fb278179403ef4eac2aa0776dee8'],
 [13082,"People's Socialist Republic of Albania",1948,1948,'eff4c2b5fe310e754b8ee030fc694bf0dfbc617037b328882254360cfd3397fb'],
 [13094,"People's Socialist Republic of Albania",1949,1989,'99e64568786a4a522c7fb114b2713a1686f83cb02b203bb633e71bd2516ebece'],
 [13480,'Republic of Albania',1991,1999,'99e64568786a4a522c7fb114b2713a1686f83cb02b203bb633e71bd2516ebece'],
]});
const parliament='https://www.parlament.al/kuvendi/historiku';
const court='https://www.gjk.gov.al/web/fjalimi_i_kryetarit_ne_seminar_775.pdf#page=3';
const loc1946='https://tile.loc.gov/storage-services/master/frd/frdcstdy/al/albaniacountryst00zick/albaniacountryst00zick.pdf#page=218';
const loc1976='https://tile.loc.gov/storage-services/master/frd/frdcstdy/al/albaniacountryst00zick/albaniacountryst00zick.pdf#page=219';
const constitution1976='https://biblioteka.sejm.gov.pl/file/offline/syg/56/syg00021656.html';
const un1991='https://digitallibrary.un.org/record/114431/files/ST_CS_SER-F_342-EN.pdf?ln=fr#page=105';
const common=' The original candidate geometry and source identity remain unchanged; the constitutional title does not establish a day-level historical frontier.';
const commonRu=' Исходные кандидатная геометрия и идентификация источника сохраняются; изменение конституционного названия не устанавливает границу на конкретную дату.';
const intervals=[
 [1946,1946,"People's Republic of Albania (proclaimed 11 January)",'Народная Республика Албания (провозглашена 11 января)',
  'The Constituent Assembly proclaimed the People’s Republic on 11 January 1946 and adopted its Statute on 14 March. The new title does not describe the preceding provisional government or prove a uniform regime for the entire year.',
  'Учредительное собрание провозгласило Народную Республику 11 января 1946 г. и приняло её Статут 14 марта. Новое название не распространяется на предшествующее временное правительство и не означает единой формы государственного устройства на протяжении всего года.',[parliament,court,loc1946]],
 [1947,1975,"People's Republic of Albania",'Народная Республика Албания',
  'The title established in 1946 was People’s Republic of Albania. The new constitution approved on 28 December 1976 introduced the longer People’s Socialist Republic title; it must not appear retrospectively in the intervening annual records.',
  'Название, закреплённое в 1946 г., — «Народная Республика Албания». Новая Конституция от 28 декабря 1976 г. ввела более позднее название «Народная Социалистическая Республика Албания»; оно не переносится на предшествующие годовые записи.',[parliament,court,loc1976]],
 [1976,1976,"Albania (transition to People's Socialist Republic on 28 December)",'Албания (переход к Народной Социалистической Республике 28 декабря)',
  'The People’s Assembly approved the new constitution on 28 December 1976 with the title People’s Socialist Republic of Albania; the annual label marks the very late-year transition, not that title throughout all of 1976.',
  'Народное собрание утвердило 28 декабря 1976 г. новую Конституцию с названием «Народная Социалистическая Республика Албания»; годовая подпись отмечает переход в самом конце года, а не утверждает такое название весь 1976 г.',[parliament,constitution1976,loc1976]],
 [1991,1991,'Republic of Albania (official name from 29 April)','Республика Албания (официальное название с 29 апреля)',
  'The United Nations terminology note TN/91/5 dated 9 May 1991 records the official change from People’s Socialist Republic of Albania to Republic of Albania as of 29 April 1991. The transitional constitutional legislation repealed the 1976 constitution.',
  'Терминологическая записка ООН TN/91/5 от 9 мая 1991 г. фиксирует официальное изменение названия с «Народной Социалистической Республики Албания» на «Республику Албания» с 29 апреля 1991 г. Переходное законодательство отменило Конституцию 1976 г.',[un1991,parliament]],
];
const matches=base=>{
 const w=albaniaChronologyWitness;
 return base.role===w.role&&base.sourceWikidata===w.qid&&base.geometryStatus==='candidate'&&base.components.length===0&&base.memberOf.length===0&&
  w.rows.some(([index,name,from,to,hash])=>base.sourceIndex===index&&base.sourceName===name&&base.sourceFrom===from&&base.sourceTo===to&&base.geometryId===hash&&base.from>=from&&base.to<=to);
};
export const albaniaChronologyCuts=base=>matches(base)?intervals.flatMap(([from,to])=>[from,to+1]):[];
export function albaniaChronologyReview(base,from,to){
 if(!matches(base))return undefined;
 const interval=intervals.find(([a,b])=>from>=a&&to<=b);if(!interval)return undefined;
 const [,,name,nameRu,reason,reasonRu,sources]=interval;
 return {name,nameRu,reason:reason+common,reasonRu:reasonRu+commonRu,sources};
}
