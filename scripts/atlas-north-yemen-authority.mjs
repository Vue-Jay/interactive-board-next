// Exact independent North Yemen source records: monarchy, confederation,
// contested republican revolution and eventual reconciliation. No borders
// inferred; the genuine 1990 merger with South Yemen keeps its own identity.
export const northYemenAuthorityWitness=Object.freeze({name:'North Yemen',qid:'Q1998401',entityId:'13e94e93286ef68ed72e51c95b7b0d8ce52f1736835a89f3ae406d2daef45e4e',rows:[
 [12480,1919,1925,'b948a5c8e82f6a834b76d13de20d2d7997422c4daa2bd2e90c2fe4fdca013a7f'],
 [12626,1926,1931,'1752495ace12533fe42cd553207f6cf01813101f8d815589edac87f6261fc06e'],
 [12708,1932,1935,'2ab1d7f5826c93d972146cc2bb288fd3b25aa7ab3453932719216a65bb415626'],
 [12778,1936,1986,'63739a9bfc77399e75b5aebd030fabcb85ea8ddb9e069dfa3d9599afa300d104'],
 [13441,1987,1989,'26c8b2ca4f1fe40892ce8d79af09141617a57344eda5151b12636a445a93908e'],
]});
const background='https://yemen.un.org/sites/default/files/2022-01/UNCT%20Yemen%20-%20Common%20Country%20Analysis%20-%2015-November%202021.pdf';
const sanaaTreaty='https://treaties.un.org/doc/Publication/UNTS/LON/Volume%20157/v157.pdf';
const imamSuccession='https://history.state.gov/historicaldocuments/frus1950v05/d755';
const unMember='https://www.un.org/en/about-us/member-states/yemen';
const charter='https://digitallibrary.un.org/record/860967/files/1958-E.pdf';
const charterArticle2='https://www.worldstatesmen.org/UAR_const1958.pdf';
const confederation='https://history.state.gov/historicaldocuments/frus1958-60v12/d361';
const unyom='https://digitallibrary.un.org/record/118480/files/%5EST_%5EDPI_850--DPI_850-EN.pdf';
const revolt='https://history.state.gov/historicaldocuments/frus1961-63v18/d60';
const september='https://digitallibrary.un.org/record/615064/files/S_5336-EN.pdf';
const settlement='https://history.state.gov/historicaldocuments/frus1969-76v24/d180';
const reconciliation='https://history.state.gov/historicaldocuments/frus1969-76v24/d158';
const merger='https://digitallibrary.un.org/record/90330/files/A_44_946-EN.pdf';
const monarchy='Mutawakkilite Kingdom of Yemen',monarchyRu='Йеменское Мутаваккилийское королевство';
const republic='Yemen Arab Republic',republicRu='Йеменская Арабская Республика';
export const northYemenAuthorityIntervals=Object.freeze([
 [1919,1933,monarchy+' (Imamate)',monarchyRu+' (имамат)',
  'Following the end of Ottoman rule in 1918, the Zaydi Imamate governed much of the northern territory as an independent kingdom. The exact extent of its power and its external frontiers were not uniform; the later 1934 treaty distinguishes its independence from the unsettled southern frontier.',
  'После прекращения османской власти в 1918 г. зейдитский имамат управлял значительной частью северной территории как самостоятельное королевство. Объём фактической власти и внешние границы не были повсеместно определены; договор 1934 г. отличает независимость королевства от нерешённой южной границы.',[background,sanaaTreaty]],
 [1934,1934,monarchy+' (Treaty of Sana’a on 11 February)',monarchyRu+' (договор в Сане 11 февраля)',
  'The treaty signed at Sana’a on 11 February 1934 and ratified by exchange on 4 September acknowledged the independence of the Imam and his kingdom (Article 1). Article 3 explicitly deferred settlement of the southern frontier. The treaty is not evidence that the source’s boundary is exact.',
  'Договор, подписанный в Сане 11 февраля 1934 г. и вступивший в силу после обмена ратификациями 4 сентября, признавал независимость имама и его королевства (ст. 1). Статья 3 прямо откладывала урегулирование южной границы. Этот договор не подтверждает точность контура источника.',[sanaaTreaty]],
 [1935,1946,monarchy,monarchyRu,
  'The 1934 Treaty of Sana’a recognizes the independent Imam and his kingdom. The United States established recognition of the Kingdom of Yemen in 1946. The monarchical state was not simply an undifferentiated north of modern Yemen.',
  'Договор в Сане 1934 г. признавал самостоятельного имама и его королевство. В 1946 г. Королевство Йемен признали США. Монархическое государство не было просто условной северной частью современного Йемена.',[sanaaTreaty,imamSuccession]],
 [1947,1947,monarchy+' (United Nations member from 30 September)',monarchyRu+' (член ООН с 30 сентября)',
  'Yemen joined the United Nations on 30 September 1947 while governed by the monarchy. This international membership continued across later changes of government; no new state is inferred from the 1962 republican title.',
  '30 сентября 1947 г. Йемен принят в ООН в период монархии. Международное членство сохранялось при последующих сменах правительства; республиканское название 1962 г. не означает появления отдельного нового государства.',[unMember,imamSuccession]],
 [1948,1948,monarchy+' (Imam succession following 17 February)',monarchyRu+' (смена имама после 17 февраля)',
  'Imam Yahya was assassinated on 17 February 1948. After a short period of civil conflict his son Ahmad succeeded him. This year marks a contested succession within the kingdom, not a year of uniformly established authority.',
  '17 февраля 1948 г. убит имам Яхья. После непродолжительного гражданского конфликта его преемником стал сын Ахмад. Это год оспариваемой смены правителя внутри королевства, а не повсеместно установленной власти.',[imamSuccession]],
 [1949,1957,monarchy+' (Imam Ahmad)',monarchyRu+' (имам Ахмад)',
  'Ahmad succeeded Yahya after the 1948 conflict. The kingdom retained its international identity. The 1958 union arrangement with the United Arab Republic had not yet entered into effect.',
  'Ахмад наследовал Яхье после конфликта 1948 г. Королевство сохраняло международную правосубъектность. Союзное соглашение 1958 г. с Объединённой Арабской Республикой ещё не действовало.',[imamSuccession,charter]],
 [1958,1958,monarchy+' (United Arab States from 8 March)',monarchyRu+' (Объединённые Арабские Государства с 8 марта)',
  'The charter of 8 March 1958 associated the Mutawakkilite Kingdom with the United Arab Republic in the United Arab States. Article 2 preserved each state’s international personality and system of government. This was not annexation to Egypt or Syria, nor a merger of national borders.',
  'Хартия 8 марта 1958 г. объединила Мутаваккилийское королевство и Объединённую Арабскую Республику в Объединённые Арабские Государства. Статья 2 сохраняла международную правосубъектность и государственный строй каждой стороны. Это не присоединение к Египту или Сирии и не слияние государственных границ.',[charter,charterArticle2,confederation]],
 [1959,1960,monarchy+' (United Arab States association)',monarchyRu+' (в союзе Объединённые Арабские Государства)',
  'Under the 1958 confederative charter Yemen retained its international personality and monarchical system while associating with the United Arab Republic. Shared institutions did not extinguish Yemen’s separate statehood.',
  'По конфедеративной хартии 1958 г. Йемен сохранял международную правосубъектность и монархический строй, состоя в союзе с Объединённой Арабской Республикой. Общие органы не упраздняли отдельную государственность Йемена.',[charter,charterArticle2,confederation]],
 [1961,1961,monarchy+' (United Arab States association ended in December)',monarchyRu+' (союз прекращён в декабре)',
  'The association with the United Arab Republic was dissolved in December 1961 after Syria’s withdrawal from that republic. The kingdom remained a separate international state and monarchy; the 1962 revolution had not yet occurred.',
  'В декабре 1961 г., после выхода Сирии из ОАР, союз с Объединённой Арабской Республикой прекратился. Королевство оставалось отдельным международным государством и монархией; революция 1962 г. ещё не произошла.',[unyom,charterArticle2]],
 [1962,1962,monarchy+' → '+republic+' (26 September; civil war)',monarchyRu+' → '+republicRu+' (26 сентября; гражданская война)',
  'The republican revolution of 26 September 1962 proclaimed the Yemen Arab Republic after Imam Ahmad’s death and al-Badr’s succession. Al-Badr and royalist supporters continued to contest authority. The annual label marks a disputed transition, not uninterrupted republican control or proof of legitimacy throughout the year.',
  'Революция 26 сентября 1962 г. провозгласила Йеменскую Арабскую Республику после смерти имама Ахмада и вступления аль-Бадра. Аль-Бадр и сторонники монархии продолжали оспаривать власть. Это спорный переход, а не доказательство республиканского контроля или законности власти на протяжении всего года.',[revolt,september,unyom]],
 [1963,1966,republic+' (civil war; republican and royalist rivals)',republicRu+' (гражданская война с роялистами)',
  'The republic and royalist opponents fought after the 1962 overthrow, with foreign involvement; UNYOM was created in 1963 in support of disengagement. This title names the republican government, without claiming it controlled all areas or excluding rival local authorities.',
  'После свержения монархии 1962 г. продолжалась борьба республиканцев и роялистов с иностранным вмешательством; в 1963 г. создана наблюдательная миссия ООН. Подпись называет республиканское правительство, не утверждая его контроля над всей территорией и не отрицая соперничающие местные власти.',[unyom,settlement]],
 [1967,1967,republic+' (republican government change in November; civil war continued)',republicRu+' (смена правительства в ноябре; гражданская война)',
  'A new republican leadership replaced the preceding government in November 1967 as Egyptian forces withdrew, but the royalist–republican conflict persisted. The southern state established later that year was distinct; no northern claim is extended to its territory.',
  'В ноябре 1967 г., на фоне ухода египетских сил, прежнее республиканское правительство сменилось новым; борьба республиканцев и роялистов продолжалась. Южное государство, возникшее позднее в этом году, было отдельным; северная подпись не распространяется на его территорию.',[settlement,unMember]],
 [1968,1969,republic+' (continued conflict with royalists)',republicRu+' (продолжение гражданской войны с роялистами)',
  'The 1967 republican government remained while intermittent fighting with royalists continued until the compromise in 1970. The source outline is not a map of victorious factions or the effective reach of their governments.',
  'После смены правительства 1967 г. сохранялся республиканский режим; столкновения с роялистами продолжались до компромисса 1970 г. Контур источника не является картой победивших сторон или фактических пределов их власти.',[settlement,reconciliation]],
 [1970,1970,republic+' (reconciliation; Saudi recognition on 23 July)',republicRu+' (примирение; признание Саудовской Аравией 23 июля)',
  'A spring reconciliation brought a royalist faction into the republican government; Saudi Arabia formally recognized that government on 23 July 1970. This ended the long civil-war period, not the existence of the two separate Yemeni states or the uncertainty of their boundary.',
  'Весеннее примирение привело к включению части роялистов в республиканское правительство; 23 июля 1970 г. его официально признала Саудовская Аравия. Это завершение длительной гражданской войны, а не исчезновение двух отдельных йеменских государств или неопределённости их границы.',[settlement,reconciliation]],
 [1971,1989,republic+' (North Yemen)',republicRu+' (Северный Йемен)',
  'The Yemen Arab Republic existed separately from the People’s Democratic Republic of Yemen. Their foreign ministers notified the UN in 1990 of a genuine merger into the Republic of Yemen on 22 May. Retain the distinct northern state identity through 1989, without a retrospective merger or border validation.',
  'Йеменская Арабская Республика существовала отдельно от Народной Демократической Республики Йемен. В 1990 г. их министры иностранных дел уведомили ООН о слиянии в Республику Йемен 22 мая. До 1989 г. сохраняется отдельная идентичность северного государства, без объединения задним числом или подтверждения границы.',[merger,unMember]],
]);
const matches=b=>b.role==='polity'&&b.sourceName===northYemenAuthorityWitness.name&&b.sourceWikidata===northYemenAuthorityWitness.qid&&b.entityId===northYemenAuthorityWitness.entityId&&b.geometryStatus==='candidate'&&b.components.length===0&&b.memberOf.length===0&&northYemenAuthorityWitness.rows.some(([i,a,z,g])=>b.sourceIndex===i&&b.sourceFrom===a&&b.sourceTo===z&&b.geometryId===g&&b.from>=a&&b.to<=z);
export const northYemenAuthorityCuts=b=>matches(b)?northYemenAuthorityIntervals.flatMap(([a,z])=>[a,z+1]):[];
export function northYemenAuthorityReview(b,from,to){
 if(!matches(b)||from<b.from||to>b.to||from>to)return undefined;
 const interval=northYemenAuthorityIntervals.find(([a,z])=>from>=a&&to<=z);if(!interval)return undefined;
 const [,,name,nameRu,reason,reasonRu,sources]=interval;
 return {name,nameRu,reason:reason+' The source outline remains a candidate; never a proof of local effective control.',reasonRu:reasonRu+' Исходный контур остаётся кандидатом и не доказывает местный фактический контроль.',sources};
}
