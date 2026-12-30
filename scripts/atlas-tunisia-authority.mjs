// Exact Tunisian source records only. Dates clarify legal/administrative
// status, not new borders or direct colonial control over every polygon point.
export const tunisiaAuthorityWitness=Object.freeze([
 [11990,'Beylik of Tunis','Q4899891',1880,1884,'3eef7f7ca55c6d346b63685268d7c351740a3011237da03e532a24638f4a4a4b','f142dc0b3bee5b3e78ac791dd3e94a0e8b27d584cd55647e0d3945bada787a6c'],
 [13157,'Republic of Tunisia','Q948',1956,1957,'8c73c120e2893b3f201c72cd34060a66b15036eb0eb6c49b1b2ad9f2f7163f35','126113c6fcd4ce4ee02f1d4368de0627a935507e019b918daad51285311ecbf3'],
]);
const bardo='https://www.justice.gov.tn/fileadmin/medias/ministere/musee/Traite_Bardo_1881.pdf';
const marsa='https://www.justice.gov.tn/fileadmin/medias/ministere/musee/convention_marsa_1883.pdf';
const tunisianArchives='https://www.justice.gov.tn/index.php?L=3&id=429';
const treatyText='https://mjp.univ-perp.fr/constit/tn1881.htm';
const independence='https://www.justice.gov.tn/fileadmin/medias/ministere/musee/repertoire_musee/Protocole_independance_fr_20_mars_1956.pdf';
const republic='https://www.justice.gov.tn/fileadmin/medias/ministere/musee/repertoire_musee/Procla_Republiqu_1957_fr.pdf';
const catalog='https://catalogue.bnf.fr/ark:/12148/cb119381449';
const intervals=[
 [1881,'Beylik of Tunis (French protectorate imposed on 12 May)','Тунисское бейство (французский протекторат с 12 мая)',
  'The Bey was compelled to sign the Treaty of Bardo on 12 May 1881. The agreement provided for French military occupation of selected points, a resident minister and French supervision of external relations. The Bey and Tunisian state institutions remained; this was not annexation to France or proof of local consent.',
  '12 мая 1881 г. бей вынужден подписать договор Бардо. Он предусматривал французскую военную оккупацию отдельных пунктов, министра-резидента и французский контроль внешних сношений. Бей и тунисские институты сохранялись; это не присоединение к Франции и не доказательство согласия местного населения.',[bardo,treatyText,tunisianArchives]],
 [1882,'Beylik of Tunis (French protectorate)','Тунисское бейство (французский протекторат)',
  'The 1881 treaty imposed French protection and control of external affairs while retaining the Bey. The subsequent La Marsa convention of 1883 had not yet been concluded.',
  'Договор 1881 г. установил французский протекторат и контроль внешних сношений при сохранении бея. Следующая Конвенция Ла-Марса 1883 г. ещё не заключена.',[bardo,treatyText,tunisianArchives]],
 [1883,'Beylik of Tunis (protectorate; La Marsa convention on 8 June)','Тунисское бейство (протекторат; Конвенция Ла-Марса 8 июня)',
  'The convention signed on 8 June 1883 required administrative, judicial and financial reforms deemed useful by France (Article 1), supplementing the 1881 protectorate. The annual label dates the additional restriction of the Bey’s authority, not a transfer of all sovereignty or a uniform administrative boundary throughout the year.',
  'Конвенция, подписанная 8 июня 1883 г., обязывала проводить административные, судебные и финансовые реформы по требованию Франции (ст. 1), дополнив протекторат 1881 г. Годовая подпись датирует дополнительное ограничение власти бея, а не передачу всей суверенной власти или единую границу управления за весь год.',[marsa,treatyText,tunisianArchives]],
 [1884,'Beylik of Tunis (French protectorate after La Marsa)','Тунисское бейство (французский протекторат после Ла-Марса)',
  'The 1881 protectorate and 1883 convention restricted the Bey’s external and internal authority, including French-directed reforms. The Bey’s institutions persisted. Separate Tunisian source coverage ends in 1884; the subsequent broad French Africa aggregate must not be interpreted as a complete map of direct administration.',
  'Протекторат 1881 г. и Конвенция 1883 г. ограничили внешние и внутренние полномочия бея, в том числе требованием реформ со стороны Франции. Институты бея сохранялись. Отдельная запись источника заканчивается в 1884 г.; последующий сводный контур Французской Африки не равнозначен карте сплошного непосредственного управления.',[bardo,marsa,tunisianArchives,catalog]],
 [1956,'Tunisia (independence recognized on 20 March; Beylical monarchy)','Тунис (независимость с 20 марта; бейская монархия)',
  'On 20 March France recognized Tunisian independence; the protocol superseded the 1881 treaty and restored external affairs, security and defence responsibilities. The Beylical monarchy was retained until the Constituent Assembly’s decision on 25 July 1957. The source name Republic of Tunisia is premature for 1956.',
  '20 марта Франция признала независимость Туниса; протокол прекращал действие договора 1881 г. и возвращал полномочия во внешних сношениях, безопасности и обороне. Бейская монархия сохранялась до решения Учредительного собрания 25 июля 1957 г. Исходное название «Республика Тунис» преждевременно для 1956 г.',[independence,republic]],
 [1957,'Tunisia (monarchy to republic on 25 July)','Тунис (монархия → республика 25 июля)',
  'The Constituent Assembly immediately abolished the monarchy and proclaimed the republic on 25 July 1957; the official journal of 26 July published its decision. Bourguiba became President pending a constitution. The annual label marks the change rather than treating January–July as a republican period.',
  '25 июля 1957 г. Учредительное собрание немедленно упразднило монархию и провозгласило республику; решение опубликовано в официальном журнале 26 июля. Бургиба стал президентом до вступления в силу Конституции. Подпись отмечает переход, а не выдаёт январь–июль за республиканский период.',[republic,independence]],
];
const matches=b=>tunisiaAuthorityWitness.some(([index,name,qid,from,to,geometry,entity])=>b.sourceIndex===index&&b.sourceName===name&&b.sourceWikidata===qid&&b.sourceFrom===from&&b.sourceTo===to&&b.geometryId===geometry&&b.entityId===entity&&b.role==='polity'&&b.geometryStatus==='candidate'&&b.components.length===0&&b.memberOf.length===0&&b.from>=from&&b.to<=to);
export const tunisiaAuthorityCuts=b=>matches(b)?intervals.map(([year])=>year):[];
export function tunisiaAuthorityReview(b,from,to){
 if(!matches(b)||from!==to||from<b.from||to>b.to)return undefined;
 const interval=intervals.find(([year])=>year===from);if(!interval)return undefined;
 const [year,name,nameRu,reason,reasonRu,sources]=interval;
 return {name,nameRu,reason:reason+' The source outline remains a candidate, not a verified historical boundary.',reasonRu:reasonRu+' Исходный контур остаётся кандидатом, а не проверенной исторической границей.',sources};
}
