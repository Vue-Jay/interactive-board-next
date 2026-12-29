// A broad source footprint persists as one khanate in Cliopatria through
// 1847. The actual accession, administration and local khanates changed in
// stages. Review those facts without claiming a unified sovereign frontier.
const lowerOath='https://www.vostlit.info/Texts/Dokumenty/M.Asien/XVI/1580-1600/Kazach_rus_16_18/21-40/28.htm';
const middleOath='https://www.vostlit.info/Texts/Dokumenty/M.Asien/XVI/1580-1600/Kazach_rus_16_18/61-80/71.htm';
const accession='https://www.prlib.ru/history/619652';
const statute='https://lk.iaoo.ru/archive1/unit/1023415';
const statutePrinted='https://rusneb.ru/catalog/000200_000018_v19_rc_1319706/';
const orenburgReform='https://vestospu.ru/archive/2016/articles/Izbasarova4-20.html';
const khanOffice='https://eo.iea.ras.ru/wp-content/uploads/2006/03/eoarchive_2006_3_127_bykov.pdf#page=15';
const kenesary='https://e-history.kz/ru/history-of-kazakhstan/show/9190';
const kenesaryLetter='https://e-history.kz/ru/e-resources/show/13132';
const pinned=new Map([
 [9597,[1721,1737,'836cbc1a7a10b9950efb81e12d99fe213560bc32340c3c71d7fc19ccef47447f']],
 [9720,[1738,1743,'7cc9f0c807b6fab76f9bc740df25b318433ccc825a01861282bd8daa3e4cb2ae']],
 [9794,[1744,1747,'57aeea5a8c5441dc55f7a92c956cdfbd31a38bca4e74e0bbe35abf45f6248e82']],
 [9842,[1748,1751,'cc2cd3f44f59b976795d8b0ac7848f86210c137172342a1fa7f37eaf2f845aab']],
 [9889,[1752,1756,'f019a7135aaed06c8138a2c39faa89e54c561aa8a7e580417b154d46fd83daa7']],
 [9908,[1757,1761,'5877ad023fb6a02d08d02903c85ae94abc2a73f723c14dcbf3943c77c57aad93']],
 [9968,[1762,1762,'d6173d8c50e15a4fec136ced2eb5a246a1f1158e90b6c997b8897312b9bb33e9']],
 [10001,[1763,1768,'07c3b19f06aa3347e3bb697d58fed39518c8a805cdb7d9ed38a7ad8c67012d43']],
 [10055,[1769,1771,'5980f310e69844c9ef48a821e15809b75244c0d23d6281e83ff5febe4494ffd6']],
 [10109,[1772,1782,'423e3b18529c9c0b19fb28cd69bd4e712b8abd29a0446a87b5205bbdf9eaf9bc']],
 [10250,[1783,1787,'5980f310e69844c9ef48a821e15809b75244c0d23d6281e83ff5febe4494ffd6']],
 [10282,[1788,1790,'c0782d88c9c64226b315cda1923ba961b6dc65c6c6f019aefbb62635be62afd3']],
 [10324,[1791,1795,'9c445d945a3ab5bacc5a683d9727705954c86cee800b8c9a2e3f3d42bdc57355']],
 [10430,[1796,1802,'39fce98b61e9f4403dfd9f2c9f5466c8680ac469477fe648f69f5ab2efd137c5']],
 [10602,[1803,1804,'682cd665e86ff78ee9b618d6e7454c7d0257c82dcb570780e4d993a95e0dc4ff']],
 [10649,[1805,1808,'39fce98b61e9f4403dfd9f2c9f5466c8680ac469477fe648f69f5ab2efd137c5']],
 [10795,[1809,1821,'2c0ccd4d9792d08a83415e71f28df8bec9d0870be332f2da22e19c02af62462b']],
 [11100,[1822,1845,'6de316ef951a05d7a5b3ae5c38873c0d80b66cb0bace9fb9a5fc14124441e222']],
 [11440,[1846,1847,'6de316ef951a05d7a5b3ae5c38873c0d80b66cb0bace9fb9a5fc14124441e222']],]);
// Preserve the pre-1731 years of the partially affected first revision.
// A dated event receives its own annual card where the actual event occurred.
const boundaries=[1731,1732,1740,1741,1822,1824,1837,1841,1842,1847];
function matched(base){
 const r=pinned.get(base.sourceIndex);
 return !!r&&base.role==='polity'&&base.sourceName==='Kazakh Khanate'&&base.sourceWikidata==='Q1433867'&&
  base.sourceFrom===r[0]&&base.sourceTo===r[1]&&base.geometryId===r[2];
}
export function kazakhChronologyCuts(base){return matched(base)?boundaries:[];}
export function kazakhChronologyReview(base,from,to){
 if(!matched(base)||to<1731)return null;
 if(from<base.sourceFrom||to>base.sourceTo||from>to||boundaries.some(y=>from<y&&y<=to))throw new Error('Unsplit Kazakh administration chronology');
 const caveat=' The candidate outline is a regional aggregate, not a reconstruction of unified sovereignty or surveyed zhuz boundaries.';
 const caveatRu=' Сводный исходный контур не является границей единой суверенной власти или точно восстановленными рубежами жузов.';
 const review=(name,nameRu,reason,reasonRu,sources)=>({name,nameRu,reason:reason+caveat,reasonRu:reasonRu+caveatRu,sources});
 if(from===1731)return review('Kazakh Khanate (Abulkhair oath in 1731)','Казахское ханство (присяга Абулхаира, 1731)',
  'On 19 February 1731 Anna Ioannovna issued a charter to Khan Abulkhair and his following; on 10 (21) October Abulkhair and participating elders swore allegiance. This began a gradual incorporation process, not an instantaneous annexation of every zhuz.',
  '19 февраля 1731 г. Анна Иоанновна издала грамоту хану Абулхаиру; 10 (21) октября он и участвовавшие старшины принесли присягу. Начался постепенный процесс присоединения, а не одномоментное включение всех жузов.',[lowerOath,accession]);
 if(to<=1739)return review('Kazakh Khanate (uneven allegiance of the zhuzes)','Казахское ханство (различное подданство жузов)',
  'After the 1731 oath, the relations of individual Kazakh rulers and groups with the Russian Empire varied. The charter did not abolish local khan institutions or provide an exact territorial division.',
  'После присяги 1731 г. отношения отдельных казахских правителей и групп с Российской империей различались. Грамота не упраздняла местные ханские институты и не задавала точной территориальной границы.',[lowerOath,accession]);
 if(from===1740)return review('Kazakh Khanate (Middle Zhuz oath in 1740)','Казахское ханство (присяга Абулмамбета, 1740)',
  'The surviving oath of the Middle Zhuz Khan Abulmambet is dated 1740. It records an allegiance commitment by the ruler, not simultaneous territorial transfer or universal control over every community.',
  'Сохранившийся текст присяги хана Среднего жуза Абулмамбета датирован 1740 г. Он документирует обязательство правителя, но не одновременную передачу всех земель или фактическую власть над каждой общиной.',[middleOath,accession]);
 if(to<=1821)return review('Kazakh Khanate (uneven allegiance of the zhuzes)','Казахское ханство (различное подданство жузов)',
  'The 1731 and 1740 oaths document changing relations with Russia while local khan and community authorities continued. No single allegiance or precise frontier follows from the imported regional polygon.',
  'Присяги 1731 и 1740 гг. отражают меняющиеся отношения с Россией; местная ханская власть и управление общинами продолжали существовать. Единого подданства и точной границы из импортированного контура не следует.',[lowerOath,middleOath,accession]);
 if(to<=1823)return review('Kazakh lands (Middle Zhuz administrative reform of 1822)','Казахские земли (реформа управления Средним жузом, 1822)',
  'The 1822 Charter on the Siberian Kirghiz (Kazakhs), Complete Collection of Laws I, volume 38, No. 29127, reorganized the Middle Zhuz administration and abolished its imperial-recognized khan office. It did not place every Kazakh region under the same administration in that year.',
  'Устав о сибирских киргизах (казахах) 1822 г., ПСЗРИ, собрание I, т. 38, № 29127, изменил управление Средним жузом и упразднил признанную империей ханскую должность. Он не устанавливал единую администрацию во всех казахских землях в том же году.',[statute,statutePrinted,accession]);
 if(to<=1836)return review('Kazakh lands (Middle and Junior Zhuz reforms of 1822–1824)','Казахские земли (реформы жузов 1822–1824 гг.)',
  'The 1822 Siberian statute and the approved 31 January 1824 opinion of the Asian Affairs Committee reorganized the Middle and Junior Zhuz respectively. The 1824 act retired the khan office within the imperial administration, not every traditional title or all autonomous political forms across the steppe.',
  'Устав 1822 г. и утверждённое мнение Комитета азиатских дел 31 января 1824 г. переустроили управление Средним и Младшим жузами. Упразднение в 1824 г. ханской должности в имперской системе не означало ликвидации всех традиционных титулов и форм самостоятельной власти во всей степи.',[statute,orenburgReform,khanOffice]);
 if(to<=1840)return review('Kazakh lands (Kenesary movement since 1837)','Казахские земли (движение Кенесары с 1837 г.)',
  'After the administrative reforms of 1822–1824, Kenesary Kasymov led a resistance movement from 1837. Its participants and imperial administrations coexisted; the source polygon cannot stand for a uniform khanate or a map of the rebel-controlled region.',
  'После реформ 1822–1824 гг. Кенесары Касымов возглавил движение сопротивления с 1837 г. Его сторонники и имперские администрации сосуществовали; исходный контур не является картой единого ханства или территории фактического контроля восставших.',[orenburgReform,kenesary]);
 if(from===1841)return review('Kazakh lands (election of Kenesary as khan in 1841)','Казахские земли (избрание Кенесары ханом, 1841)',
  'Representatives of the zhuzes participating in the movement elected Kenesary khan in 1841. This was an attempt to restore khan authority, not proof that every Kazakh community or all land in the candidate outline came under his rule.',
  'В 1841 г. представители жузов, участвовавшие в движении, избрали Кенесары ханом. Это попытка восстановления ханской власти, а не доказательство подчинения ему каждой общины и всей площади исходного контура.',[kenesaryLetter,kenesary]);
 if(to<=1846)return review('Kazakh lands (Kenesary and imperial administration)','Казахские земли (ханство Кенесары и имперское управление)',
  'Kenesary exercised khan authority over supporters after his 1841 election while the Russian administrative system continued elsewhere. No exact frontier of his authority or complete unity of the regional source polygon is independently established.',
  'После избрания в 1841 г. Кенесары осуществлял ханскую власть над сторонниками; в других районах продолжалось имперское управление. Точные пределы его власти и единовременное единство исходной территории не установлены.',[kenesary,orenburgReform]);
 return review('Kazakh lands (death of Kenesary in 1847)','Казахские земли (гибель Кенесары, 1847)',
  'Kenesary died in 1847 and the movement ended. This event does not establish an immediate annexation or adjudicate the exact borders of all Kazakh lands.',
  'Кенесары погиб в 1847 г., движение завершилось. Само событие не устанавливает одномоментного присоединения всех казахских земель или их точных границ.',[kenesary,'https://e-history.kz/media/scorm/423/text/text.htm']);
}
