// The pinned source label Empire of Haiti survives through 1915, spanning
// genuinely distinct regimes. These are reviewed names and a limited identity
// crosswalk, NOT repaired borders. Retain the source identity on divided and
// imperial phases; a separate polity ID must not be invented for an aggregate.
const gWest='6f44bda5222ee00d6e5bb62e26adb89cc5094c96047da0ea78bfd7917b50484a';
const gWestAlt='208bbcde1d54ca7aecc6e4552df7622b77ced33a9492fe68985a2f4dd2e777dd';
const gIsland='b2900d41fe59573d11a34996372e167588123e784352e8d71194b872a94ffd7f';
export const haitiChronologyWitness=Object.freeze({
 name:'Empire of Haiti',qid:'Q2006756',role:'polity',
 rows:[[10632,1805,1808,gWest],[10765,1809,1821,gWestAlt],[11084,1822,1845,gIsland],
  [11423,1846,1860,gWest],[11684,1861,1864,gWestAlt],[11771,1865,1914,gWest],[12367,1915,1915,gWest]],
 // Actual source polity (12780, from 1936) is the already existing republic.
 republicIdentity:['source-polity','Republic of Haiti','Q790'],
});
const bnf='https://heritage.bnf.fr/france-ameriques/jean-jacques-dessalines-et-lindependance-dhaiti';
const constitution='https://www.loc.gov/item/76373969/'; // 1806 and 1816 republican texts
const royal='https://www.loc.gov/item/2009666415'; // 1811 constitutional law
const chronology='https://www.loc.gov/resource/gdcmassbookdig.dominicanrepubli00metz/?q=iran&sp=291&st=text';
const hiatus='https://tile.loc.gov/storage-services/master/frd/copr/Haiti.pdf#page=4';
const island='https://history.state.gov/historicaldocuments/frus1906p1/d501';
const republic1847='https://tile.loc.gov/storage-services/service/ll/llscd/201034029671/201034029671.pdf#page=8';
const empire1849='https://www.haiti-reference.info/pages/plan/histoire-et-societe/documents-historiques/constitutions/1849-text/';
const restoration1859='https://tile.loc.gov/storage-services/service/gdc/gdclccn/02/01/28/99/02012899/02012899.pdf#page=94';
const recognition='https://history.state.gov/countries/haiti';
const occupation='https://history.state.gov/milestones/1914-1920/haiti';
const common=' The source outline remains a candidate; this label is not a reconstruction of actual borders or control.';
const commonRu=' Исходный контур остаётся кандидатом; подпись не восстанавливает фактические границы или пределы контроля.';
const intervals=[
 [1806,1806,false,'Haiti (First Empire ended in October; constitutional transition)','Гаити (прекращение первой империи в октябре; переходный год)',
  'Dessalines died on 17 October 1806; the republican constitution was adopted on 27 December. The annual outline cannot represent a single form of government throughout the year.',
  'Дессалин погиб 17 октября 1806 г.; 27 декабря принята республиканская конституция. Годовой контур не означает единой формы правления в течение всего года.',[bnf,constitution]],
 [1807,1810,false,'Haiti (northern state and southern republic; undivided source outline)','Гаити (северное государство и южная республика; неразделённый исходный контур)',
  'Christophe governed the north and the republic under Pétion governed the west and south. Their separate authorities and local conflicts are not resolved by one imported outline; no surviving unitary empire is implied.',
  'Кристоф управлял севером, республика под руководством Петиона — западом и югом. Раздельные власти и локальные конфликты не восстановлены в едином исходном контуре; существование единой империи не предполагается.',[constitution,chronology]],
 [1811,1819,false,'Haiti (northern kingdom and southern republic; undivided source outline)','Гаити (северное королевство и южная республика; неразделённый исходный контур)',
  'The 1811 constitutional law established Christophe’s kingdom in the north, while the republic continued in the west and south. Neither regime is assigned the whole source footprint.',
  'Конституционный закон 1811 г. учредил королевство Кристофа на севере, а на западе и юге сохранялась республика. Весь исходный контур не приписывается ни одной из властей.',[royal,constitution,chronology]],
 [1820,1820,true,'Republic of Haiti (reunification in 1820)','Республика Гаити (воссоединение в 1820 г.)',
  'Boyer reunited the north and south in 1820 following Christophe’s death. The label reports the reunification during the year, not uniform republican rule for the entire year.',
  'После смерти Кристофа Буайе в 1820 г. объединил север и юг. Подпись отражает воссоединение в течение года, а не утверждает республиканскую власть на протяжении всего года.',[chronology,royal]],
 [1821,1821,true,'Republic of Haiti','Республика Гаити',
  'The republic had been reunited in 1820. The independent Spanish Haiti declaration in eastern Hispaniola in late 1821 and the subsequent 1822 Haitian administration are distinct developments.',
  'Республика воссоединилась в 1820 г. Провозглашение независимого Испанского Гаити на востоке Эспаньолы в конце 1821 г. и установление там власти Гаити в 1822 г. — разные события.',[chronology,'https://tile.loc.gov/storage-services/master/frd/frdcstdy/do/dominicanrepubli00metz/dominicanrepubli00metz.pdf#page=41']],
 [1822,1843,true,'Republic of Haiti (including administration of eastern Hispaniola)','Республика Гаити (включая управление восточной частью Эспаньолы)',
  'Boyer extended Haitian administration to Santo Domingo in 1822. The republic, not an empire, then governed the island; the 1822 transition is not evidence of day-level control or unanimous consent.',
  'Буайе распространил управление Гаити на Санто-Доминго в 1822 г. Островом управляла республика, а не империя; переход 1822 г. не удостоверяет контроль на каждый день года или согласие всего населения.',[chronology,hiatus]],
 [1844,1845,false,'Hispaniola (Haiti and independent Dominican Republic; unresolved source outline)','Эспаньола (Гаити и Доминиканская Республика; граница источника не уточнена)',
  'Dominican independence was declared on 27 February 1844; most of the former Spanish part passed out of Haitian administration. The source still depicts the whole island in 1844–45 and has no separate Dominican record. Neither republic is assigned the full outline; the missing separate border remains unresolved.',
  'Доминиканская Республика провозгласила независимость 27 февраля 1844 г.; большая часть бывшей испанской территории вышла из-под управления Гаити. Источник за 1844–1845 гг. всё ещё содержит единый контур острова без отдельной доминиканской записи. Контур не приписывается целиком какой-либо из республик; раздельная граница ещё не восстановлена.',[island,hiatus]],
 [1846,1848,true,'Republic of Haiti','Республика Гаити',
  'The republican administration preceded Soulouque’s empire of 1849; the 19 July 1847 law is issued by the president in the name of the republic. A separate Dominican source outline is present in these years.',
  'Республиканское управление предшествовало империи Сулука 1849 г.; закон от 19 июля 1847 г. издан президентом от имени республики. В эти годы уже имеется отдельный доминиканский исходный контур.',[republic1847,hiatus]],
 [1849,1849,false,'Haiti (Second Empire proclaimed in 1849)','Гаити (провозглашение второй империи в 1849 г.)',
  'President Faustin Soulouque proclaimed the empire in 1849 and the imperial constitution replaced the republic. This is the second empire, not a continuation of Dessalines’s government; the transition does not establish uniform government throughout 1849.',
  'Президент Фостен Сулук провозгласил империю в 1849 г.; имперская конституция заменила республиканское устройство. Это вторая империя, а не продолжение правления Дессалина; переход не означает единую форму власти весь 1849 год.',[empire1849,hiatus]],
 [1850,1858,false,'Second Empire of Haiti (Faustin I)','Вторая империя Гаити (Фостен I)',
  'Faustin I ruled under the imperial constitution of 1849 until the restoration of the republic in 1859. Keep the candidate outline separate from the extent of his particular campaigns or claims.',
  'Фостен I правил по имперской конституции 1849 г. до восстановления республики в 1859 г. Исходный контур не означает пределы его отдельных походов или притязаний.',[empire1849,hiatus]],
 [1859,1859,true,'Republic of Haiti (restored in 1859)','Республика Гаити (восстановлена в 1859 г.)',
  'The republic was restored in 1859 and the July amendments to the constitution document the restoration. The dated annual label does not extend the republican regime backwards to the start of the year.',
  'Республика восстановлена в 1859 г., что документируют июльские поправки к конституции. Годовая подпись датирует восстановление, а не распространяет республиканскую власть на начало года.',[restoration1859,hiatus]],
 [1860,1914,true,'Republic of Haiti','Республика Гаити',
  'The 1859 restoration ended the empire. The United States recognised Haitian independence in 1862; this diplomatic recognition is not the establishment date of the republic. The republic continued before the 1915 intervention.',
  'Восстановление республики в 1859 г. завершило империю. США признали независимость Гаити в 1862 г.; дипломатическое признание не является датой образования республики. Республика существовала до интервенции 1915 г.',[recognition,restoration1859,hiatus]],
 [1915,1915,true,'Republic of Haiti (US occupation began in July 1915)','Республика Гаити (начало оккупации США в июле 1915 г.)',
  'US intervention and occupation began in July 1915. The republic remained a legal entity under occupation, not an empire or an annexed part of the United States. The annual label distinguishes the transition and does not reconstruct the subsequent occupation years.',
  'Интервенция и оккупация США начались в июле 1915 г. Республика сохранялась как юридическая полития под оккупацией, а не как империя или аннексированная часть США. Подпись датирует переход и не восстанавливает последующие годы оккупации.',[occupation,recognition]],
];
const matches=base=>{
 const w=haitiChronologyWitness;
 return base.role===w.role&&base.sourceName===w.name&&base.sourceWikidata===w.qid&&base.geometryStatus==='candidate'&&base.components.length===0&&base.memberOf.length===0&&
  w.rows.some(([index,from,to,geometryId])=>base.sourceIndex===index&&base.sourceFrom===from&&base.sourceTo===to&&base.geometryId===geometryId&&base.from>=from&&base.to<=to);
};
export const haitiChronologyCuts=base=>matches(base)?intervals.flatMap(([from,to])=>[from,to+1]):[];
export function haitiChronologyReview(base,from,to){
 if(!matches(base))return undefined;
 const row=intervals.find(([a,b])=>from>=a&&to<=b);if(!row)return undefined;
 const [,,republic,name,nameRu,reason,reasonRu,sources]=row;
 return {republic,name,nameRu,reason:reason+common,reasonRu:reasonRu+commonRu,sources};
}
