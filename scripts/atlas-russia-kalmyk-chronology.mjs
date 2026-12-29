// Reviewed labels/authority, not territorial transfers. All source indices,
// QID, original periods, role and original geometry hashes must agree.
const pins=new Map([
 [8792,[1636,1737,'918c0a92fb1cfc3e67a3a5a10873d13837daba39380e5e59677e0cd65fae818d']],
 [9725,[1738,1768,'27441a59d1112edc1bf95bb85758d4022dcca4be5f2acbaf98ea5db15d387ded']],
 [10053,[1769,1771,'3c330ba029d240c956dc2a442e62dc4f9dac79a9b9bd38a0a92f34cf2c685c5e']],
]);
const boundaries=[1655,1724,1725,1771];
const shert1655='https://www.vostlit.info/Texts/Dokumenty/Mongol/Lunnij_svet/text5.phtml?id=12301';
const shert1660='https://gis.spbiiran.ru/cyrillic/cyrillic-alphabet-1217/acts/3324';
const shertArchive='https://guides.rusarchives.ru/funds/kalmyckie-dela';
const bakunin='https://pravmission.pravorg.ru/files/2013/02/%D0%91%D0%B0%D0%BA%D1%83%D0%BD%D0%B8%D0%BD.pdf#page=25';
const chronicle='https://www.vostlit.info/Texts/Dokumenty/Mongol/Mesjaceslov/o_kalmykach_1788.htm';
const decrees='https://bg.cherkasgu.press/pdf.html?n=1512486849.pdf#page=7';
const reform='https://journals.rudn.ru/law/article/download/21542/17133#page=13';
const exodus='https://www.vostlit.info/Texts/Dokumenty/M.Asien/XVIII/1760-1780/Nurali_chan/text1.htm';
const laterOrders='https://www.academia.edu/32726993/%D0%9A%D0%BE%D1%87%D0%B5%D0%B2%D1%8B%D0%B5_%D0%BD%D0%B0%D1%80%D0%BE%D0%B4%D1%8B_%D0%A6%D0%B5%D0%BD%D1%82%D1%80%D0%B0%D0%BB%D1%8C%D0%BD%D0%BE%D0%B9_%D0%95%D0%B2%D1%80%D0%B0%D0%B7%D0%B8%D0%B8_%D0%A5VIII_XIX_%D0%B2%D0%B2_%D1%81%D1%80%D0%B0%D0%B2%D0%BD%D0%B8%D1%82%D0%B5%D0%BB%D1%8C%D0%BD%D0%BE_%D0%B8%D1%81%D1%82%D0%BE%D1%80%D0%B8%D1%87%D0%B5%D1%81%D0%BA%D0%B8%D0%B9_%D0%B0%D0%BD%D0%B0%D0%BB%D0%B8%D0%B7_%D0%BF%D0%BE%D0%BB%D0%B8%D1%82%D0%B8%D0%BA%D0%B8_%D0%A0%D0%BE%D1%81%D1%81%D0%B8%D0%B9%D1%81%D0%BA%D0%BE%D0%B9_%D0%B8%D0%BC%D0%BF%D0%B5%D1%80%D0%B8%D0%B8_%D1%81%D0%B1%D0%BE%D1%80%D0%BD%D0%B8%D0%BA_%D0%BD%D0%B0%D1%83%D1%87%D0%BD%D1%8B%D1%85_%D1%81%D1%82%D0%B0%D1%82%D0%B5%D0%B9_%D0%BE%D1%82%D0%B2_%D1%80%D0%B5%D0%B4_%D0%93_%D0%A1_%D0%A1%D1%83%D0%BB%D1%82%D0%B0%D0%BD%D0%B3%D0%B0%D0%BB%D0%B8%D0%B5%D0%B2%D0%B0_%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B_%D2%9A%D0%B0%D0%B7%D0%B0%D2%9B_%D1%83%D0%BD%D0%B8%D0%B2%D0%B5%D1%80%D1%81%D0%B8%D1%82%D0%B5%D1%82%D1%96_2015_293_%D1%81';
const stages=[
 [1655,1723,'Kalmyk Khanate (Russian oath agreements; internal self-rule)','Калмыцкое ханство (шертные договоры с Россией; самоуправление)',
 'The 4 February 1655 oath of the principal Kalmyk taishas to Tsar Aleksei Mikhailovich, the renewed 1660 record and subsequent oaths (1661, 1673 and others) document obligations of allegiance and military service. The ulus institutions and internal self-rule continued. 1655 is a documented agreement, not a claim that the Khanate first existed then.',
 'Шертная запись главных калмыцких тайшей от 4 февраля 1655 г., подтверждённая записью 1660 г. и последующими шертями (1661, 1673 и др.), документирует обязательства верности царю и военной службы. Сохранялись собственные улусные институты и внутреннее самоуправление. 1655 г. означает документированный договор, а не утверждение о точном годе возникновения ханства.',
 [shert1655,shert1660,shertArchive,reform]],
 [1724,1724,'Kalmyk Khanate (succession crisis after Ayuka, 1724)','Калмыцкое ханство (борьба за преемство после Аюки, 1724)',
 'Ayuka died on 19 February 1724. Competition among the ulus rulers and the intervention of Governor Artemii Volynskii concerned succession and authority, not the disappearance of all Kalmyk institutions.',
 'После смерти Аюки 19 февраля 1724 г. развернулась борьба владетелей улусов за преемство при вмешательстве астраханского губернатора Артемия Волынского; ханство и его внутренние институты не исчезли в этот год.',
 [bakunin,chronicle]],
 [1725,1770,'Kalmyk Khanate (rulers confirmed by imperial authority)','Калмыцкое ханство (утверждение правителей имперской властью)',
 'Catherine I confirmed Tseren-Donduk as regent in the charters sent on 22 February 1725. Later imperial confirmations and supervision of khans and regents increased (including appointment of the chief ruler in 1735 and the title of khan in 1737). The Khanate and its ulus institutions persisted; this is gradual administrative subordination, not a new territorial annexation date.',
 'Грамоты Екатерины I, отправленные 22 февраля 1725 г., подтвердили наместничество Церен-Дондука. Впоследствии усиливались утверждение имперской властью ханов и наместников и надзор за ними (в частности, назначение главного управителя в 1735 г. и пожалование ханского титула в 1737 г.). Ханство и улусные институты сохранялись; постепенное административное подчинение не является датой нового территориального присоединения.',
 [bakunin,chronicle,decrees]],
 [1771,1771,'Kalmyk steppe (Khanate abolished in 1771; old outline unresolved)','Калмыцкая степь (ханство упразднено в 1771 г.; граница не уточнена)',
 'The January 1771 departure of a large part of the Kalmyks under Ubashi is documented in contemporary correspondence. Catherine II’s rescript of 19 October and order of 12 December 1771 abolished the offices of khan and regent; the remaining uluses were placed under the Astrakhan governor. The unchanged polygon is a pre-transition candidate extent, not an assertion of a separate surviving state, full-year sovereign control or an exact post-reform administrative boundary. The 1771 Russian source does not cover this outline; the 1772 source is not an exact match, so no land is reassigned.',
 'Уход значительной части калмыков во главе с Убаши в январе 1771 г. документирован современной ему перепиской. Рескриптом Екатерины II от 19 октября и указом от 12 декабря 1771 г. упразднены ханская и наместническая должности, оставшиеся улусы подчинены астраханскому губернатору. Сохранённый исходный контур относится к периоду до перехода и остаётся кандидатом: это не самостоятельное ханство в конце года, не свидетельство неизменного контроля весь год и не точная административная граница после реформы. Русский исходный контур 1771 г. эту область не покрывает, а контур 1772 г. не совпадает с ней точно, поэтому территория не переносится.',
 [exodus,decrees,laterOrders,reform]]
];
function valid(base){const p=pins.get(base.sourceIndex);return !!p&&base.role==='polity'&&base.sourceName==='Kalmyk Khanate'&&base.sourceWikidata==='Q4210248'&&base.sourceFrom===p[0]&&base.sourceTo===p[1]&&base.geometryId===p[2];}
export function kalmykChronologyCuts(base){return valid(base)?boundaries:[];}
export function kalmykChronologyReview(base,from,to){
 if(!valid(base)||from<base.sourceFrom||to>base.sourceTo||from>to)return null;
 const s=stages.find(x=>x[0]<=from&&to<=x[1]);if(!s)return null;
 const caveat=' The source geometry remains an unverified annual candidate; the legal status cannot determine its exact border.';
 const caveatRu=' Исходный годовой контур остаётся непроверенным кандидатом; юридический статус не определяет точную границу.';
 return {name:s[2],nameRu:s[3],reason:s[4]+caveat,reasonRu:s[5]+caveatRu,sources:s[6]};
}
