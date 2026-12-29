// Historical political status, keeping the Crimean khanate distinct from
// the Ottoman coastal possessions and from the Russian Empire after 1783.
// The treaty text does not supply an independently surveyed annual polygon.
const pinned=new Map([
 [7475,['Crimean Khanate','Q160440',1475,1486,'4c1510d58dbcfa69277e1d1d35ccbd3bdd8352397c42464f28f7314fb8e1681e']],
 [7569,['Crimean Khanate','Q160440',1487,1501,'320c5014ad1e4d0eed0bbb0980ee5cf635405cc6d83c651d35cd61b7332cf012']],
 [7684,['Crimean Khanate','Q160440',1502,1506,'f065191b943ee8a8d34bee74c077c54d1e44e06ba01b9ac40146d8d3fa0a4f53']],
 [7766,['Crimean Khanate','Q160440',1507,1551,'136e7ae1f9b0a9d10b4228c140dc196799d2b6ef19626c9a346c12a0edc51e98']],
 [8153,['Crimean Khanate','Q160440',1552,1571,'38d4b7ec39237362c8af269d65d0b7795364d6b698a49d450d8c00e718a14ec7']],
 [8305,['Crimean Khanate','Q160440',1572,1578,'8ebc0328dabaf855f692c64a326b9a676db739a1100fdf14d3aff5f3be2c8e6c']],
 [8358,['Crimean Khanate','Q160440',1579,1594,'828d3784e97e59a0fb41d1c4b2fe1f84ae83495f1d1f54756b11f9a8e32d2cab']],
 [8491,['Crimean Khanate','Q160440',1595,1647,'4972223de93ccd68a77219ea2592f9dcb76dc2d4cb480288abce0828135a8337']],
 [8972,['Crimean Khanate','Q160440',1648,1661,'291c35e456bc65b1b063d14c09f0e8c27b151bb6f1c45c2e3647e2dfd558ee8e']],
 [9078,['Crimean Khanate','Q160440',1662,1669,'b5da9f0ae6a023f544ffb6fe9711dcefbc4d7f91efc659f98100703123cc8352']],
 [9125,['Crimean Khanate','Q160440',1670,1672,'9ab0ed3a6e92de9ccbd43d3c65c77b1f8df0e39ea04b34a1d6074020e060cf3c']],
 [9150,['Crimean Khanate','Q160440',1673,1682,'2be33098b0df2d1ebcb90b6af04cdf35dd53251919b41d9b9ba11b11651054d9']],
 [9227,['Crimean Khanate','Q160440',1683,1686,'b5da9f0ae6a023f544ffb6fe9711dcefbc4d7f91efc659f98100703123cc8352']],
 [9293,['Crimean Khanate','Q160440',1687,1737,'9ab0ed3a6e92de9ccbd43d3c65c77b1f8df0e39ea04b34a1d6074020e060cf3c']],
 [9734,['Crimean Khanate','Q160440',1738,1768,'163be3b1daa4ce54c16085f43e61892386e1a897acf7966def8d0dcc5c550053']],
 [10041,['Crimean Khanate','Q160440',1769,1771,'a344bcc6812639fb9ec035bc42fafdd533ccc99aac5ebe5c8ca724be407e46bb']],
 [10099,['Crimean Khanate','Q160440',1772,1774,'7e3260db0e2c0582b79c6fa643f3e0dfe350ecfea8ec26086ff4eb0cd3e20cab']],
 [10155,['Crimean Khanate','Q160440',1775,1780,'c553b2d9bc611f4b5d8d6f4f1515241821fc7f0b6dab1624334317f4685f698b']],
 [10215,['Crimean Khanate','Q160440',1781,1782,'c553b2d9bc611f4b5d8d6f4f1515241821fc7f0b6dab1624334317f4685f698b']],
 [10230,['Russian Empire','Q34266',1783,1787,'6536dbfa772721b4c31216e46bb61c95974843eba9ae1be058f6cd32f15e5bde']],
]);
const khan='https://tatarica.org/ru/razdely/istoriya/srednie-veka/gosudarstva/krymskoe-hanstvo';
const early='https://journals.rcsi.science/2308-152X/article/view/406795';
const letter='https://www.vostlit.info/Texts/Dokumenty/Krym/XV/Mengli_Girej/Brief_Bayazid_II_1486.phtml?id=12752';
const karasu='https://historyrussia.org/otdeleniya/respublika-krym/cbornik-dokumentov-posvyashchennykh-zaklyucheniyu-v-1772-godu-karasubazarskogo-traktata.html';
const peace='https://www.vostlit.info/Texts/Dokumenty/Turk/XVIII/1760-1780/Traktat_Kucuk_Karnaji_1774/text.phtml';
const manifest='https://nb.nlr.ru/opac-detail.pl?biblionumber=10036945';
const recognize='https://www.vostlit.info/Texts/Dokumenty/Turk/XVIII/1780-1800/Akt_Konstantinopel_1783/text.phtml';
const boundaries=[1478,1771,1772,1773,1774,1775,1777,1783,1784,1785];
function matched(b){const p=pinned.get(b.sourceIndex);return !!p&&b.role==='polity'&&b.sourceName===p[0]&&b.sourceWikidata===p[1]&&b.sourceFrom===p[2]&&b.sourceTo===p[3]&&b.geometryId===p[4];}
export function crimeanChronologyCuts(b){return matched(b)?boundaries:[];}
export function crimeanChronologyReview(b,from,to){
 if(!matched(b)||from>=1785)return null;
 if(from<b.sourceFrom||to>b.sourceTo||from>to||boundaries.some(y=>from<y&&y<=to))throw new Error('Unsplit Crimean historical status chronology');
 const suffix=' The imported outline is a candidate, not an independently surveyed frontier or proof of year-round uniform control.';
 const suffixRu=' Исходный контур остаётся кандидатом, а не независимо восстановленной границей или доказательством неизменной власти весь год.';
 const row=(name,nameRu,reason,reasonRu,sources)=>({name,nameRu,reason:reason+suffix,reasonRu:reasonRu+suffixRu,sources});
 const russian=(reason,reasonRu,sources)=>row('Russian Empire','Российская империя',reason,reasonRu,sources);
 if(b.sourceName==='Russian Empire'){
  if(from===1783)return russian('Catherine II signed the manifesto on taking Crimea, Taman and the Kuban side into the Russian Empire on 8 (19) April 1783. The independent khanate ceased during this year, not at an assumed 1 January snapshot; the Ottoman agreement followed on 28 December 1783 (8 January 1784 in the Gregorian calendar).','8 (19) апреля 1783 г. Екатерина II подписала манифест о принятии Крыма, Тамани и Кубанской стороны в состав Российской империи. Самостоятельное ханство прекратилось в течение года, а не на предполагаемую дату 1 января; соглашение с Портой последовало 28 декабря 1783 г. (8 января 1784 г. по григорианскому календарю).',[manifest,recognize,khan]);
  return russian('The Constantinople Act of 28 December 1783 / 8 January 1784 cancelled Article III of the 1774 treaty insofar as the khanate’s independence was concerned. Ochakov remained Ottoman and the Kuban river was designated as border; the 1784 source outline does not reconstruct the exact treaty line.','Константинопольский акт 28 декабря 1783 г. / 8 января 1784 г. отменил статью III договора 1774 г. в части самостоятельности ханства. Очаков остался у Порты, река Кубань обозначена границей; исходный контур 1784 г. не восстанавливает точную договорную линию.',[recognize,manifest]);
 }
 if(to<=1477)return row('Crimean Khanate (Ottoman expansion and disputed rule, 1475–1477)','Крымское ханство (османская экспансия и борьба за власть, 1475–1477)',
  'The Ottoman conquest of Caffa and other coastal centres took place in 1475. Historians often date the start of vassalage to 1475, but the effective return of Mengli Giray under Ottoman suzerainty to 1478; the intervening struggle is not represented as a constant full-year regime.',
  'Османское завоевание Кафы и других прибрежных центров относится к 1475 г. Начало зависимости часто датируется 1475 г., а возвращение Менгли-Гирея под османским верховенством — 1478 г.; промежуточная борьба не обозначается как неизменный режим на все годы.',[khan,early]);
 if(to<=1770)return row('Crimean Khanate (Ottoman suzerainty)','Крымское ханство (османское верховенство)',
  'With the return of Mengli Giray in 1478, effective Ottoman suzerainty became established; his surviving correspondence with Bayezid II corroborates the dependent relationship. The khanate retained its own dynasty and local institutions; this must not be conflated with directly administered Ottoman coastal towns or unvarying effective control.',
  'С возвращением Менгли-Гирея в 1478 г. закрепилось фактическое османское верховенство; сохранившаяся переписка с Баязидом II подтверждает зависимость. Ханство сохраняло собственную династию и местные институты; оно не равнозначно прямо управляемым Портой прибрежным городам или неизменной фактической власти.',[early,letter,khan]);
 if(from===1771)return row('Crimean Khanate (wartime transition, 1771)','Крымское ханство (военный переход, 1771)',
  'Russian military intervention in 1771 brought the khanate into a transitional situation before the bilateral Karasubazar agreement of 1772. Military occupation did not by itself establish the later legal annexation of the whole peninsula.',
  'Вмешательство русских войск в 1771 г. создало переходное положение ханства перед двусторонним Карасубазарским договором 1772 г. Военное присутствие само по себе не означает позднейшего юридического присоединения всего полуострова.',[karasu,khan]);
 if(from===1772)return row('Crimean Khanate (Karasubazar treaty, 1772)','Крымское ханство (Карасубазарский договор, 1772)',
  'The bilateral Karasubazar agreement of November 1772 stated the separate status of the khanate and provided for Russia to retain Kerch and Yenikale. Ottoman recognition followed in the 1774 peace treaty; the year 1772 is a transition, not full-year sovereign control.',
  'Двусторонний Карасубазарский договор ноября 1772 г. закреплял отдельный статус ханства и оставление за Россией Керчи и Еникале. Признание Портой последовало по мирному договору 1774 г.; 1772 г. — переходный, а не неизменная принадлежность на весь год.',[karasu,peace]);
 if(from===1773)return row('Crimean Khanate (separate status under the 1772 treaty)','Крымское ханство (отдельный статус по договору 1772 г.)',
  'The 1772 bilateral treaty separated the khanate politically from the Ottoman Empire in the Russian–Crimean agreement. The Ottoman government’s international recognition followed in 1774; practical Russian influence must be distinguished from legal status.',
  'Договор 1772 г. закрепил политическое отделение ханства от Порты в русско-крымском соглашении. Международное признание османским правительством последовало в 1774 г.; практическое российское влияние нельзя смешивать с правовым статусом.',[karasu,peace]);
 if(from===1774)return row('Crimean Khanate (independence recognized in the 1774 treaty)','Крымское ханство (договорное признание независимости, 1774)',
  'Article III of the Treaty of Küçük Kaynarca of 10 (21) July 1774 recognized political independence and retained the sultan’s religious position as caliph. Article XIX confirmed Kerch and Yenikale with their districts for Russia. These terms distinguish sovereignty, religious relations and specific cessions from the generalized outline.',
  'Статья III Кючук-Кайнарджийского мира 10 (21) июля 1774 г. признала политическую независимость, сохранив религиозную роль султана как халифа. Статья XIX закрепила за Россией Керчь и Еникале с их уездами. Суверенитет, религиозную связь и отдельные уступки нельзя смешивать со сводным контуром.',[peace,karasu]);
 if(to<=1776)return row('Crimean Khanate (formal independence; Russian influence)','Крымское ханство (формальная независимость, российское влияние)',
  'Under the 1774 treaty the independent khanate continued, subject to strong external pressure; Kerch and Yenikale were separately retained by Russia under Articles III and XIX. They are missing from the imported fill at the modern Kerch screening point, not grounds for an invented district border.',
  'По договору 1774 г. самостоятельное ханство сохранялось при сильном внешнем влиянии; Керчь и Еникале оставались за Россией по статьям III и XIX. Исходная карта не покрывает современный городской ориентир Керчи; это не основание рисовать недоказанный уездный контур.',[peace,khan]);
 return row('Crimean Khanate (Shahin Giray; formal independence)','Крымское ханство (Шагин-Гирей, формальная независимость)',
  'Shahin Giray ruled from 1777 amid Russian influence and internal conflict. The 1774 treaty’s independence provisions remained the legal basis until the annexation in 1783 and the Constantinople Act. Kerch and Yenikale were not parts of the independent khanate under Article XIX.',
  'Шагин-Гирей правил с 1777 г. при российском влиянии и внутренней борьбе. Положения о независимости договора 1774 г. оставались юридической основой до присоединения 1783 г. и Константинопольского акта. Керчь и Еникале по статье XIX не входили в состав самостоятельного ханства.',[khan,peace,recognize]);
}
