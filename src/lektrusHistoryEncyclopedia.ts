import {historicalReferences} from "./lektrusHistoricalReferences";

/** Curated Russian-language introductory reference entries for classroom use.
 * These are educational summaries, NOT claims that the polygon dataset proves a
 * state's capital, duration, or government. Entries are shown only with matching
 * historical feature names AND in relevant years. Read linked articles critically. */
export type HistoricalArticle={
 name:string;aliases:string[];from:number;to:number;capital:string;
 summary:string;turn:string;article:string;sourceUrl?:string
};
const editorialHistoricalArticles:HistoricalArticle[]=[
  {
    "name": "Древний Египет",
    "aliases": [
      "Egypt"
    ],
    "from": -3100,
    "to": -30,
    "capital": "Мемфис, Фивы и другие",
    "summary": "Государственность возникла в долине Нила. В разные эпохи Египет переживал периоды объединения и распада, смену династий и иноземные завоевания.",
    "turn": "В 30 году до н. э. Египет стал римской провинцией.",
    "article": "Древний_Египет"
  },
  {
    "name": "Ассирия",
    "aliases": [
      "Assyria"
    ],
    "from": -2000,
    "to": -609,
    "capital": "Ашшур, Ниневия",
    "summary": "Царство и затем держава в Северной Месопотамии, известная военной организацией и расширением владений.",
    "turn": "В конце VII века до н. э. ассирийская держава была разгромлена.",
    "article": "Ассирия"
  },
  {
    "name": "Вавилония",
    "aliases": [
      "Babylonia"
    ],
    "from": -1894,
    "to": -539,
    "capital": "Вавилон",
    "summary": "Государство Южной Месопотамии, важный центр письменности, законодательства и городской культуры.",
    "turn": "В 539 году до н. э. Вавилон был завоёван персами.",
    "article": "Вавилония"
  },
  {
    "name": "Карфаген",
    "aliases": [
      "Carthage"
    ],
    "from": -814,
    "to": -146,
    "capital": "Карфаген",
    "summary": "Крупный торговый и морской центр западного Средиземноморья, соперничавший с Римом.",
    "turn": "В 146 году до н. э. город был разрушен в ходе Третьей Пунической войны.",
    "article": "Карфаген"
  },
  {
    "name": "Держава Ахеменидов",
    "aliases": [
      "Achaemenid Empire"
    ],
    "from": -550,
    "to": -330,
    "capital": "Персеполь; Сузы (административный центр)",
    "summary": "Персидская держава, охватывавшая значительные территории Западной и Центральной Азии и Египта.",
    "turn": "Завоевания Александра Македонского положили конец власти Ахеменидов.",
    "article": "Ахемениды"
  },
  {
    "name": "Держава Александра Македонского",
    "aliases": [
      "Empire of Alexander"
    ],
    "from": -336,
    "to": -323,
    "capital": "Пелла (Македония); Вавилон (последние годы)",
    "summary": "В ходе походов Александра Македония подчинила Персидскую державу и территории до северо-запада Индии.",
    "turn": "После смерти Александра держава распалась на эллинистические государства.",
    "article": "Александр_Македонский"
  },
  {
    "name": "Римская республика",
    "aliases": [
      "Roman Republic"
    ],
    "from": -509,
    "to": -27,
    "capital": "Рим",
    "summary": "Период римской истории с выборными должностными лицами, сенатом и постепенным распространением власти по Средиземноморью.",
    "turn": "В I веке до н. э. гражданские войны подготовили переход к принципату Августа.",
    "article": "Римская_республика"
  },
  {
    "name": "Римская империя",
    "aliases": [
      "Roman Empire"
    ],
    "from": -27,
    "to": 395,
    "capital": "Рим; позднее другие императорские резиденции",
    "summary": "Государство Средиземноморья, возникшее в результате перехода от республиканского строя к принципату.",
    "turn": "В 395 году управление восточной и западной частями окончательно разделилось.",
    "article": "Римская_империя"
  },
  {
    "name": "Западная Римская империя",
    "aliases": [
      "Western Roman Empire"
    ],
    "from": 395,
    "to": 476,
    "capital": "Равенна (в поздний период)",
    "summary": "Западная часть поздней Римской империи, подвергавшаяся внутренним кризисам и нашествиям.",
    "turn": "476 год традиционно считают концом Западной Римской империи.",
    "article": "Западная_Римская_империя"
  },
  {
    "name": "Восточная Римская империя (Византия)",
    "aliases": [
      "Eastern Roman Empire",
      "Byzantine Empire"
    ],
    "from": 395,
    "to": 1453,
    "capital": "Константинополь; в 1204–1261 годах центр преемственного государства — Никея",
    "summary": "Восточная часть Римской империи, сохранившая государственную традицию античного Рима и ставшая центром православного мира.",
    "turn": "В 1204 году крестоносцы захватили Константинополь; в 1261 году византийская власть была восстановлена. В 1453 году город взяли османы.",
    "article": "Византийская_империя",
    "sourceUrl": "https://www.metmuseum.org/pt/essays/byzantium-ca-330-1453"
  },
  {
    "name": "Империя Хань",
    "aliases": [
      "Han Empire"
    ],
    "from": -202,
    "to": 220,
    "capital": "Чанъань; позднее Лоян",
    "summary": "Один из наиболее значимых периодов ранней императорской истории Китая; укреплялись административная система и торговые связи.",
    "turn": "После кризисов II–III веков эпоха Хань завершилась периодом раздробленности.",
    "article": "Династия_Хань"
  },
  {
    "name": "Империя Тан",
    "aliases": [
      "Tang Empire"
    ],
    "from": 618,
    "to": 907,
    "capital": "Чанъань",
    "summary": "Китайская империя периода политического и культурного подъёма, развитых торговых контактов по Шёлковому пути.",
    "turn": "В 907 году династия Тан прекратила существование.",
    "article": "Династия_Тан"
  },
  {
    "name": "Империя Мин",
    "aliases": [
      "Ming Empire",
      "Ming Chinese Empire"
    ],
    "from": 1368,
    "to": 1644,
    "capital": "Нанкин; позднее Пекин",
    "summary": "Китайская династия после изгнания монгольской династии Юань; развивались города, ремёсла и морские экспедиции.",
    "turn": "В XVII веке Мин уступила место династии Цин.",
    "article": "Династия_Мин"
  },
  {
    "name": "Империя Цин",
    "aliases": [
      "Qing Empire"
    ],
    "from": 1644,
    "to": 1912,
    "capital": "Пекин",
    "summary": "Последняя императорская династия Китая, при которой территория государства заметно расширилась.",
    "turn": "В 1912 году была провозглашена республика.",
    "article": "Династия_Цин"
  },
  {
    "name": "Омейядский халифат",
    "aliases": [
      "Umayyad Caliphate"
    ],
    "from": 661,
    "to": 750,
    "capital": "Дамаск",
    "summary": "Государство, расширившее власть халифата от Пиренейского полуострова до Средней Азии.",
    "turn": "В 750 году правящую династию сменили Аббасиды.",
    "article": "Омейяды"
  },
  {
    "name": "Аббасидский халифат",
    "aliases": [
      "Abbasid Caliphate"
    ],
    "from": 750,
    "to": 1258,
    "capital": "Багдад (с 762 года; в 836–892 годах — Самарра)",
    "summary": "Средневековый халифат, важнейший центр науки, перевода, торговли и городской культуры.",
    "turn": "В 1258 году Багдад был взят монгольскими войсками.",
    "article": "Аббасиды"
  },
  {
    "name": "Франкское королевство",
    "aliases": [
      "Franks",
      "Frankish Kingdom"
    ],
    "from": 481,
    "to": 843,
    "capital": "Разные резиденции; Ахен при Карле Великом",
    "summary": "Государство франков на территории Западной Европы; при Карле Великом стало крупной империей.",
    "turn": "Верденский договор 843 года закрепил раздел империи Каролингов.",
    "article": "Франкское_государство"
  },
  {
    "name": "Священная Римская империя",
    "aliases": [
      "Holy Roman Empire"
    ],
    "from": 962,
    "to": 1806,
    "capital": "Единой постоянной столицы не было",
    "summary": "Сложное объединение территорий Центральной Европы под властью императора, князей и городов.",
    "turn": "В 1806 году империя была упразднена.",
    "article": "Священная_Римская_империя"
  },
  {
    "name": "Древняя Русь",
    "aliases": [
      "Kievan Rus",
      "Kyivan Rus"
    ],
    "from": 882,
    "to": 1240,
    "capital": "Киев",
    "summary": "Объединение восточнославянских земель вокруг княжеской власти и торговых путей; постепенно выделялись самостоятельные княжества.",
    "turn": "Крещение Руси традиционно датируется 988 годом; в XIII веке земли подверглись монгольскому нашествию.",
    "article": "Киевская_Русь"
  },
  {
    "name": "Золотая Орда",
    "aliases": [
      "Golden Horde",
      "Khanate of the Golden Horde"
    ],
    "from": 1240,
    "to": 1502,
    "capital": "Сарай; Сарай-Берке",
    "summary": "Государство Улуса Джучи, включавшее степи Евразии и осуществлявшее верховную власть над рядом русских княжеств.",
    "turn": "В XIV–XV веках произошло ослабление центральной власти и выделение ханств.",
    "article": "Золотая_Орда"
  },
  {
    "name": "Монгольская империя",
    "aliases": [
      "Mongol Empire"
    ],
    "from": 1206,
    "to": 1368,
    "capital": "Каракорум; позднее центр Хубилая — Даду (Пекин)",
    "summary": "Государство, созданное Чингисханом и его наследниками, охватившее значительную часть Евразии.",
    "turn": "Во второй половине XIII века империя распалась на самостоятельные улусы; 1368 год — конец правления династии Юань в Китае, а не единовременный распад всей империи.",
    "article": "Монгольская_империя",
    "sourceUrl": "https://www.metmuseum.org/fr/essays/the-legacy-of-genghis-khan"
  },
  {
    "name": "Московское княжество",
    "aliases": [
      "Grand Duchy of Moscow", "Muscovy"
    ],
    "from": 1263,
    "to": 1546,
    "capital": "Москва",
    "summary": "Одно из русских княжеств, ставшее центром объединения значительной части русских земель.",
    "turn": "В 1547 году Иван IV принял царский титул.",
    "article": "Великое_княжество_Московское"
  },
  {
    "name": "Русское царство",
    "aliases": [
      "Tsardom of Muscovy", "Tsardom of Russia", "Muscovy"
    ],
    "from": 1547,
    "to": 1721,
    "capital": "Москва; с 1712 года — Санкт-Петербург",
    "summary": "Государство после принятия Иваном IV царского титула; расширялось на Волгу, Урал и в Сибирь.",
    "turn": "В 1721 году Пётр I принял императорский титул.",
    "article": "Русское_царство"
  },
  {
    "name": "Российская империя",
    "aliases": [
      "Russian Empire"
    ],
    "from": 1721,
    "to": 1917,
    "capital": "Санкт-Петербург (с 1914 года Петроград); в 1728–1731 годах — Москва",
    "summary": "Государство эпохи императорской власти с обширной многонациональной территорией.",
    "turn": "Февральская революция 1917 года положила конец монархии.",
    "article": "Российская_империя"
  },
  {
    "name": "СССР",
    "aliases": [
      "USSR"
    ],
    "from": 1922,
    "to": 1991,
    "capital": "Москва",
    "summary": "Союзное государство, образованное в 1922 году и включавшее союзные республики.",
    "turn": "В декабре 1991 года СССР прекратил существование.",
    "article": "Союз_Советских_Социалистических_Республик"
  },
  {
    "name": "Османская империя",
    "aliases": [
      "Ottoman Empire",
      "Ottoman Sultanate"
    ],
    "from": 1299,
    "to": 1922,
    "capital": "Бурса; Эдирне; Константинополь (Стамбул)",
    "summary": "Государство, возникшее в Малой Азии и расширившее владения на Балканах, Ближнем Востоке и в Северной Африке.",
    "turn": "Султанат был упразднён в 1922 году.",
    "article": "Османская_империя"
  },
  {
    "name": "Речь Посполитая",
    "aliases": [
      "Poland-Lithuania",
      "Polish–Lithuanian Commonwealth"
    ],
    "from": 1569,
    "to": 1795,
    "capital": "Краков; позднее Варшава",
    "summary": "Федеративное государство Короны Польской и Великого княжества Литовского.",
    "turn": "В результате трёх разделов в конце XVIII века государство прекратило существование.",
    "article": "Речь_Посполитая"
  },
  {
    "name": "Пруссия",
    "aliases": [
      "Prussia"
    ],
    "from": 1701,
    "to": 1918,
    "capital": "Берлин",
    "summary": "Германское королевство, ставшее ведущей силой объединения Германии в XIX веке.",
    "turn": "В 1871 году прусский король стал германским императором. Королевство прекратило существование в 1918 году; Свободное государство Пруссия было формально упразднено в 1947 году.",
    "article": "Королевство_Пруссия"
  },
  {
    "name": "Австро-Венгрия",
    "aliases": [
      "Austria Hungary"
    ],
    "from": 1867,
    "to": 1918,
    "capital": "Вена и Будапешт",
    "summary": "Дуалистическая монархия Габсбургов, объединявшая территории Центральной и Юго-Восточной Европы.",
    "turn": "Распалась после Первой мировой войны.",
    "article": "Австро-Венгрия"
  },
  {
    "name": "Германская империя",
    "aliases": [
      "German Empire"
    ],
    "from": 1871,
    "to": 1918,
    "capital": "Берлин",
    "summary": "Объединённое германское государство под властью императора и правительства, в котором ведущую роль играла Пруссия.",
    "turn": "В 1918 году монархия была упразднена.",
    "article": "Германская_империя"
  },
  {
    "name": "Британская Индия",
    "aliases": [
      "British Raj"
    ],
    "from": 1858,
    "to": 1947,
    "capital": "Калькутта; с 1911 года Дели",
    "summary": "Территории Индийского субконтинента под управлением Британской короны.",
    "turn": "В 1947 году произошли раздел Британской Индии и образование независимых государств.",
    "article": "Британская_Индия"
  },
  {
    "name": "Империя инков",
    "aliases": [
      "Inca Empire"
    ],
    "from": 1438,
    "to": 1533,
    "capital": "Куско",
    "summary": "Крупное государство Анд в Южной Америке, отличавшееся развитой дорожной сетью и системой управления.",
    "turn": "В XVI веке было завоёвано испанскими конкистадорами.",
    "article": "Инки"
  },
  {
    "name": "Ацтекская держава",
    "aliases": [
      "Aztec Empire"
    ],
    "from": 1428,
    "to": 1521,
    "capital": "Теночтитлан",
    "summary": "Союз городов Центральной Мексики, подчинивший ряд соседних народов.",
    "turn": "В 1521 году Теночтитлан был взят испанцами и их союзниками.",
    "article": "Ацтеки"
  },
  {
    "name": "Чехословакия",
    "aliases": [
      "Czechoslovakia"
    ],
    "from": 1918,
    "to": 1992,
    "capital": "Прага",
    "summary": "Государство Центральной Европы, возникшее после распада Австро-Венгрии.",
    "turn": "1 января 1993 года образовались Чехия и Словакия.",
    "article": "Чехословакия"
  },
  {
    "name": "Югославия",
    "aliases": [
      "Yugoslavia"
    ],
    "from": 1918,
    "to": 1992,
    "capital": "Белград",
    "summary": "Южнославянское государственное объединение, менявшее формы государственного устройства на протяжении XX века.",
    "turn": "В 1990-е годы распад федерации сопровождался вооружёнными конфликтами.",
    "article": "Югославия"
  },
  {
    "name": "Японская империя",
    "aliases": [
      "Empire of Japan",
      "Imperial Japan"
    ],
    "from": 1868,
    "to": 1945,
    "capital": "Токио",
    "summary": "Период японской истории от преобразований Мэйдзи до окончания Второй мировой войны.",
    "turn": "В 1945 году Япония капитулировала; в последующие годы политическое устройство изменилось.",
    "article": "Японская_империя"
  },
  {
    "name": "Соединённые Штаты Америки",
    "aliases": [
      "United States of America",
      "United States"
    ],
    "from": 1776,
    "to": 2026,
    "capital": "Вашингтон (с 1800 года)",
    "summary": "Государство Северной Америки, объявившее независимость от Великобритании в 1776 году.",
    "turn": "В XIX веке территория расширялась; Гражданская война 1861–1865 годов изменила развитие страны.",
    "article": "Соединённые_Штаты_Америки"
  },
  {
    "name": "Индия",
    "aliases": [
      "India"
    ],
    "from": 1947,
    "to": 2026,
    "capital": "Нью-Дели",
    "summary": "Независимое государство, возникшее в 1947 году в ходе раздела Британской Индии.",
    "turn": "В 1950 году вступила в силу республиканская конституция.",
    "article": "Индия"
  },
  {
    "name": "Китайская Народная Республика",
    "aliases": [
      "China"
    ],
    "from": 1949,
    "to": 2026,
    "capital": "Пекин",
    "summary": "КНР была провозглашена в 1949 году; современный Китай имеет длительную предшествующую историю династий и республик.",
    "turn": "Карты суверенитета и фактического контроля отдельных территорий могут различаться.",
    "article": "Китайская_Народная_Республика"
  },
  {
    "name": "Франция",
    "aliases": [
      "France"
    ],
    "from": 1792,
    "to": 2026,
    "capital": "Париж",
    "summary": "Современное государство, прошедшее в XIX–XX веках через смену республик, монархий и империй.",
    "turn": "Политические режимы менялись, поэтому подпись «Франция» не означает неизменность формы правления.",
    "article": "Франция"
  },
  {
    "name": "Великобритания",
    "aliases": [
      "United Kingdom",
      "United Kingdom of Great Britain and Ireland"
    ],
    "from": 1801,
    "to": 2026,
    "capital": "Лондон",
    "summary": "Государство, сложившееся после союзов Англии, Шотландии и Ирландии; современное Соединённое Королевство не тождественно всему Британскому колониальному пространству.",
    "turn": "В XX веке произошла деколонизация значительной части Британской империи.",
    "article": "Великобритания"
  },
  // Источники: British Museum African Kingdoms Timeline (2024),
  // National Geographic Mali Empire and Britannica Songhai/Kongo.
  // Временные границы: школьные окна применимости, не геометрическая реконструкция.
  {
    "name": "Империя Мали",
    "aliases": [
      "Mali Empire",
      "Empire of Mali",
      "Mali (Empire)"
    ],
    "from": 1235,
    "to": 1600,
    "capital": "Ниани (традиционно)",
    "summary": "Западноафриканская держава, объединившая территории верхнего и среднего Нигера. При Сундиате и мансе Мусе усилила контроль над торговлей золотом и солью; Тимбукту стал одним из важных центров исламской учёности.",
    "turn": "В XV–XVI веках влияние центральной власти ослабевало, а многие прежние владения перешли под власть Сонгай. Конец имперского периода нельзя считать одномоментным событием.",
    "article": "Империя_Мали"
  },
  {
    "name": "Империя Сонгай",
    "aliases": [
      "Songhai Empire",
      "Songhay Empire",
      "Empire of Songhai"
    ],
    "from": 1464,
    "to": 1591,
    "capital": "Гао",
    "summary": "Государство среднего Нигера, усилившееся при Сонни Али и правителях династии Аския. Контролировало важные участки транссахарской торговли, а города Тимбукту и Дженне сохраняли образовательное и торговое значение.",
    "turn": "В 1591 году войска Марокко нанесли поражение армии Сонгай, что привело к распаду имперской политической системы; местные сонгайские государства продолжали существовать.",
    "article": "Сонгай_(государство)"
  },
  {
    "name": "Королевство Конго",
    "aliases": [
      "Kingdom of Kongo",
      "Kongo Kingdom",
      "Kingdom of the Kongo"
    ],
    "from": 1390,
    "to": 1888,
    "capital": "Мбанза-Конго (Сан-Салвадор)",
    "summary": "Центральноафриканское королевство с политическим центром в Мбанза-Конго, связывавшее области нижнего Конго и атлантического побережья. В XV веке установило дипломатические и торговые отношения с Португалией.",
    "turn": "В течение нескольких столетий территория и возможности королевской власти изменялись; в конце XIX века королевство оказалось под португальским протекторатом. Границы на разных картах не были постоянными.",
    "article": "Королевство_Конго"
  }
];
/** Merge the two ALREADY curated history datasets, rather than manually
 * duplicating their 120+ existing source-backed entries in the encyclopedia.
 * Preserve authored school overviews first, then import missing historical
 * names from the source-linked reference catalogue. Never create competing
 * aliases or pretend a historic polygon establishes a country's history.
 * The UI can open each entry's actual source URL if it is not Wikipedia.
 */
export const normalizeHistoricalName=(s:string)=>s.trim().toLocaleLowerCase("en").replace(/[’‘ʼ]/g,"'").replace(/\s+/g," ");
const used=new Set<string>();
for(const article of editorialHistoricalArticles)
 for(const alias of [article.name,...article.aliases])
  used.add(normalizeHistoricalName(alias));
const importedHistoricalArticles:HistoricalArticle[]=[];
for(const item of historicalReferences){
 // An encyclopedia entry already authored for the same historical title
 // takes precedence over the shorter sourced reference.
 if(editorialHistoricalArticles.some(entry=>
  normalizeHistoricalName(entry.name)===normalizeHistoricalName(item.title)))continue;
 const aliases=[item.title,...item.aliases].filter(alias=>{
  const key=normalizeHistoricalName(alias);
  if(!key||used.has(key))return false;
  used.add(key);return true;
 });
 // Do not create a record with no unambiguous lookup name.
 if(!aliases.length)continue;
 importedHistoricalArticles.push({
  name:item.title,aliases,
  from:item.from,to:item.to,
  capital:item.capital??"Не указана в справочном источнике",
  summary:item.description.length>=60?item.description:
   item.description+" "+item.change,
  turn:item.change,
  article:item.title,
  sourceUrl:item.sourceUrl
 });
}
export const historicalArticles:HistoricalArticle[]=[
 ...editorialHistoricalArticles,...importedHistoricalArticles
];
export function findHistoricalArticle(rawName:string,year:number):HistoricalArticle|undefined{
 const key=normalizeHistoricalName(rawName);
 return historicalArticles.find(entry=>year>=entry.from&&year<=entry.to&&
  entry.aliases.some(alias=>normalizeHistoricalName(alias)===key));
}
export function historicalRussianName(rawName:string,year:number):string|undefined{
 return findHistoricalArticle(rawName,year)?.name;
}
export const historyArticleUrl=(article:HistoricalArticle)=>
 article.sourceUrl??"https://ru.wikipedia.org/wiki/"+encodeURIComponent(article.article);
