// The two actual post-independence records use source label Burma, not the
// Union of Myanmar label matched by the older title rules. Preserve raw names,
// exact source polygons and source periods; use the existing 1990 state identity.
export const burmaAuthorityWitness=Object.freeze({name:'Burma',qid:'Q836',previousIdentity:'b5242e9670c60ab7f50868ed1e30b40da760291b857b283c37ca0e42e15e1703',identity:['source-polity','Union of Myanmar','Q836'],successor:13473,rows:[
 [13076,1948,1986,'590ea018938e1189c47daa86bbee9726578e3726482bef02cecd9d49b4c0d38d'],
 [13449,1987,1989,'9648fcca84b4b5e7f8e978ca9e3e909a16a92bc8e6df74710cd3a01cafbc5c8d'],
]});
const independence='https://www.legislation.gov.uk/ukpga/Geo6/11-12/3/pdfs/ukpga_19470003_en.pdf';
const constitution47='https://www.myanmar-law-library.org/IMG/pdf/constitution_de_1947.pdf';
const military62='https://history.state.gov/historicaldocuments/frus1961-63v23/d49';
const constitutionalSuspension='https://www.ohchr.org/Documents/HRBodies/HRCouncil/FFM-Myanmar/A_HRC_39_CRP.2.pdf';
const caretaker='https://www.cambridge.org/core/books/abs/building-the-tatmadaw/introduction/6DB53AB96FE8A4CF3AD259E6F728C854';
const constitutionalTransition='https://www.blc-burma.org/q-th/book/export/html/113/';
const constitution74='https://www.monrec.gov.mm/sites/default/files/Book_PDF/Constitution1974.pdf';
const military88='https://webapps.ilo.org/public/english/standards/relm/gb/docs/gb273/myanmar3.htm';
const law88='https://www.burmalibrary.org/sites/burmalibrary.org/files/obl/docs15/1988-SLORC_Law1988-08-Adaptation_of_Expressions_Law-en.pdf';
const law89='https://dma.gov.mm/wp-content/uploads/2017/08/msa-amendments.pdf';
const unNames='https://treaties.un.org/pages/HistoricalInfo.aspx';
export const burmaAuthorityIntervals=Object.freeze([
 [1948,1948,'Union of Burma (independent from 4 January)','Бирманский Союз (независимость с 4 января)',
  'The Burma Independence Act 1947 took effect on 4 January 1948. Article 1 of the constitution adopted on 24 September 1947 establishes the sovereign independent republic called the Union of Burma. The annual label dates independence and does not apply the new constitutional status to the first days of January.',
  'Акт о независимости Бирмы 1947 г. установил дату 4 января 1948 г. Статья 1 Конституции, принятой 24 сентября 1947 г., определяет суверенную независимую республику под названием Бирманский Союз. Подпись датирует независимость, не распространяет новый статус на первые дни января.',[independence,constitution47]],
 [1949,1957,'Union of Burma (1947 constitutional republic)','Бирманский Союз (республика по Конституции 1947 г.)',
  'The 1947 constitution defined the Union as a republic and provided for constituent units, legislative and executive organs. The constitutional description does not imply a peaceful or uniformly controlled territory.',
  'Конституция 1947 г. определяла Союз как республику с составными единицами, законодательными и исполнительными органами. Конституционная форма не означает мира и единой фактической власти над всей территорией.',[constitution47]],
 [1958,1958,'Union of Burma (Ne Win caretaker government from October)','Бирманский Союз (временное правительство Не Вина с октября)',
  'During the political crisis the civilian government transferred power to a military-led caretaker cabinet in October 1958. This arrangement, distinct from the 1962 military coup, operated under the constitutional framework and preceded elections.',
  'Во время политического кризиса в октябре 1958 г. власть передана временному кабинету во главе с Не Вином. Этот режим, отличный от переворота 1962 г., действовал в конституционных рамках и предшествовал выборам.',[military62,caretaker,constitution47]],
 [1959,1959,'Union of Burma (Ne Win caretaker government)','Бирманский Союз (временное правительство Не Вина)',
  'The military-led caretaker cabinet formed in October 1958 continued during 1959, pending elections that took place in February 1960. This is a description of the government, not state succession or proof of local consent.',
  'Временный кабинет во главе с Не Вином, образованный в октябре 1958 г., действовал в 1959 г. до выборов, состоявшихся в феврале 1960 г. Это описание правительства, не правопреемство государства или доказательство согласия населения.',[military62,caretaker]],
 [1960,1960,'Union of Burma (elected government restored after February elections)','Бирманский Союз (возвращение избранного правительства после февральских выборов)',
  'After the general elections in February 1960, the caretaker cabinet transferred government back to the elected civilian government. The year includes both arrangements, not a new international state.',
  'После всеобщих выборов в феврале 1960 г. временный кабинет передал власть избранному гражданскому правительству. Этот год включает обе формы управления, а не появление нового международного государства.',[caretaker,constitution47,military62]],
 [1961,1961,'Union of Burma (1947 constitutional republic)','Бирманский Союз (республика по Конституции 1947 г.)',
  'The civilian constitutional government restored in 1960 remained in office until the military coup of 2 March 1962. Claims of a unified local administration cannot be inferred from the source perimeter.',
  'Гражданское конституционное правительство, восстановленное в 1960 г., действовало до военного переворота 2 марта 1962 г. Исходный периметр не доказывает единой администрации на местном уровне.',[constitution47,military62]],
 [1962,1962,'Union of Burma (military coup on 2 March; Revolutionary Council)','Бирманский Союз (военный переворот 2 марта; Революционный совет)',
  'On 2 March 1962 the military overthrew U Nu’s government and established the Union Revolutionary Council. The previous constitutional arrangement was suspended. The annual label distinguishes the change of authority without recognizing the coup as legitimate or changing the state’s borders.',
  '2 марта 1962 г. военные свергли правительство У Ну и образовали Революционный совет Союза. Прежняя Конституция была приостановлена. Подпись отмечает смену власти, не подтверждая законность переворота и не меняя границ государства.',[military62,constitutionalSuspension,military88]],
 [1963,1973,'Union of Burma (military Revolutionary Council)','Бирманский Союз (военное управление Революционного совета)',
  'The Union Revolutionary Council established in March 1962 ruled before the adoption of the 1974 constitution. The official state name remained the Union of Burma; changing government did not establish another state.',
  'Революционный совет Союза, созданный в марте 1962 г., осуществлял управление до принятия Конституции 1974 г. Название государства оставалось Бирманский Союз; смена правительства не образовала отдельного государства.',[military62,constitutionalTransition,military88]],
 [1974,1974,'Socialist Republic of the Union of Burma (constitution on 3 January)','Социалистическая Республика Бирманский Союз (Конституция 3 января)',
  'The constitution adopted on 3 January 1974 named the Socialist Republic of the Union of Burma in Article 1 and prescribed a single-party system in Article 11. Transitional Article 196 allowed the Revolutionary Council to continue until the first session of the new assembly. This does not certify local consent or uniform territorial control.',
  'Конституция, принятая 3 января 1974 г., в ст. 1 устанавливала название Социалистическая Республика Бирманский Союз, в ст. 11 — однопартийную систему. Переходная ст. 196 сохраняла полномочия Революционного совета до первого заседания нового собрания. Это не доказывает согласия населения или повсеместной фактической власти.',[constitution74,constitutionalTransition]],
 [1975,1987,'Socialist Republic of the Union of Burma','Социалистическая Республика Бирманский Союз',
  'The 1974 constitution’s official socialist republic and single-party provisions remained until the change of regime in September 1988. The constitutional organization was distinct from the extent of actual authority during armed and political conflicts.',
  'Название социалистической республики и однопартийная организация по Конституции 1974 г. сохранялись до смены режима в сентябре 1988 г. Конституционная форма не равнозначна фактическому контролю в условиях вооружённых и политических конфликтов.',[constitution74,constitutionalTransition,military88]],
 [1988,1988,'Union of Burma (military coup and name change from 18 September)','Бирманский Союз (военный переворот и смена названия с 18 сентября)',
  'On 18 September 1988 the armed forces took power through the State Law and Order Restoration Council, suspending the 1974 constitution. Law 8/88 of 19 October, effective retrospectively from 18 September, removed the socialist-republic title and replaced the institutions. English usage reverted to Union of Burma, as documented by the subsequent 1989 law. Earlier months of 1988 remained under the prior title; the annual label is a transition, not recognition of legitimacy.',
  '18 сентября 1988 г. военные захватили власть через Государственный совет по восстановлению законности и порядка, приостановив Конституцию 1974 г. Закон 8/88 от 19 октября с обратной силой с 18 сентября отменил социалистическое название и заменил институты. В английском употреблении восстановилось название Бирманский Союз, что подтверждает последующий закон 1989 г. Ранее в 1988 г. действовало прежнее название; это переход, не признание законности захвата власти.',[law88,law89,military88]],
 [1989,1989,'Union of Burma → Union of Myanmar (English name changed on 18 June)','Бирманский Союз → Союз Мьянма (смена английского названия 18 июня)',
  'Law 15/89 of 18 June 1989 substituted Union of Myanmar for Union of Burma in English-language laws; the UN treaty collection records Burma until 17 June. The name change did not create a new state, demonstrate public consent or erase ongoing military authority. The identical 1990 source geometry is a continuity witness, not a certified border.',
  'Закон 15/89 от 18 июня 1989 г. заменял в англоязычных законах Union of Burma на Union of Myanmar; сборник договоров ООН указывает Burma до 17 июня. Переименование не создало нового государства, не доказывает согласия населения и не прекращает военного управления. Идентичный контур источника 1990 г. подтверждает непрерывность записи, не точность границы.',[law89,unNames,military88]],
]);
const matches=b=>b.role==='polity'&&b.sourceName===burmaAuthorityWitness.name&&b.sourceWikidata===burmaAuthorityWitness.qid&&b.entityId===burmaAuthorityWitness.previousIdentity&&b.geometryStatus==='candidate'&&b.components.length===0&&b.memberOf.length===0&&burmaAuthorityWitness.rows.some(([i,a,z,g])=>b.sourceIndex===i&&b.sourceFrom===a&&b.sourceTo===z&&b.geometryId===g&&b.from>=a&&b.to<=z);
export const burmaAuthorityCuts=b=>matches(b)?burmaAuthorityIntervals.flatMap(([a,z])=>[a,z+1]):[];
export function burmaAuthorityReview(b,from,to){
 if(!matches(b)||from<b.from||to>b.to||from>to)return undefined;
 const interval=burmaAuthorityIntervals.find(([a,z])=>from>=a&&to<=z);if(!interval)return undefined;
 const [,,name,nameRu,reason,reasonRu,sources]=interval;
 return {name,nameRu,reason:reason+' The source outline remains a candidate; never a proof of local effective control.',reasonRu:reasonRu+' Исходный контур остаётся кандидатом и не доказывает местный фактический контроль.',sources};
}
