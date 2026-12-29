import assert from 'node:assert/strict';
// Separate only the two literal source components of the 1564–1587 aggregate.
// The later remnant has insufficient dated geographic evidence for a new
// sovereign eastern polygon; use a dated aggregate label, not a transfer.
const QID='Q631210';
const TREP='https://royalhouseofsiberia.org/wp-content/uploads/2018/07/%D1%82%D1%8E%D1%80%D0%BA%D0%B8-%D1%81%D1%80%D0%B5%D0%B4%D0%BD%D0%B5%D0%B2%D0%B5%D0%BA%D0%BE%D0%B2%D1%8C%D1%8F.pdf#page=48';
const POSOL='https://www.vostlit.info/Texts/Dokumenty/Russ/XVI/1560-1580/Posol_kniga_nog_orda_1576/pred.htm';
const PRIMARY1565='https://www.vostlit.info/Texts/Dokumenty/M.Asien/XV/1480-1500/Russ_posol_mat/81-100/90.phtml';
const PRIMARY1569='https://vostlit.info/Texts/Dokumenty/Russ/XVI/1560-1580/Malcev_reci_1569/pril1.htm';
const PRIMARY1577='https://www.vostlit.info/Texts/Dokumenty/M.Asien/XV/1480-1500/Russ_posol_mat/81-100/100.phtml';
const ARCHIVE='https://guides.rusarchives.ru/funds/snosheniya-rossii-s-nogayskimi-tatarami';
const QUOTES1592='https://eo.iea.ras.ru/wp-content/uploads/2000/04/eoarchive_2000_4_095_trepavlov.pdf#page=5';
const COLLAPSE='https://newpast.sfedu.ru/upload/iblock/34e/%D0%9D%D0%BE%D0%B2%D0%BE%D0%B5_%D0%BF%D1%80%D0%BE%D1%88%D0%BB%D0%BE%D0%B5_1_2022-246-258.pdf#page=3';
const WEST='6af12b2901b5d486fb98cb92a00b57e04bb5d4b17a4d5e84920891e31359a9ef';
const PREVIOUS=[1556,1563,'22eb159a65f5ae72dfc0737848948e52bfcfd4934815551230b181d6bf1f60cb','957d9b3a2130161953c758576bd63ee8f7efb735299d2d0eccf5d5c47eaa589a'];
const pins=new Map([
 [8257,[1564,1571,'0b02ba20307f6971f069967c8a92efb260d72c57f6a60ca2467fcabdf976446c','957d9b3a2130161953c758576bd63ee8f7efb735299d2d0eccf5d5c47eaa589a']],
 [8331,[1572,1587,'f207a4ccac0fccab30aeaf153c4a5d48708cca9a6feb50746d3b50bd6b5dc000','c181b9fe70a4a39267946aee62953ee61fd975d8022dfcab98560f9610d86852']],
 [8450,[1588,1635,'a2dcdafbd66f8d8f3f9f401ceda42c466665e7adff576e416b859a950cb6e627','1ca6887beb80c6c1e6c998dba899b03d90fc42066f6230b308ed125b44d4b79c']]
]);
const boundaries=[1569,1634];
function valid(base){const p=pins.get(base.sourceIndex);return !!p&&base.role==='polity'&&base.sourceName==='Small Horde'&&base.sourceWikidata===QID&&base.sourceFrom===p[0]&&base.sourceTo===p[1]&&base.geometryId===p[2];}
export function nogaiChronologyCuts(base){return valid(base)?boundaries:[];}
export function nogaiChronologyReview(base,from,to){
 if(!valid(base)||from<base.sourceFrom||to>base.sourceTo||from>to)return null;
 if(base.sourceIndex===8257||base.sourceIndex===8331){
  const formative=to<=1568;if(from<=1568&&to>=1569)return null;
  return {name:formative?'Kazy ulus (formation of the Lesser Nogai Horde; western source component)':'Lesser Nogai Horde (Kazy ulus; western source component)',
   nameRu:formative?'Казыев улус (формирование Малой Ногайской Орды; западный компонент)':'Малая Ногайская Орда (Казыев улус; западный компонент)',
   reason:'The split after the Nogai internal struggles of the 1550s created a western grouping in the north-west Caucasus under Gazi, distinct from the main trans-Volga Horde. Trepavlov dates the emergence of a stable separate governing structure approximately to June 1569, not the first migration. The old multi-polygon incorrectly combined the western and eastern components under Small Horde. Only the exact western component is retained here; this does not verify its detailed borders or imply unconditional independence from Crimea.',
   reasonRu:'После ногайских междоусобиц 1550-х гг. на Северо-Западном Кавказе сформировалась отдельная западная группировка во главе с Гази, отличная от заволжской Орды. В. В. Трепавлов относит появление устойчивой отдельной структуры власти приблизительно к июню 1569 г., а не к первому переселению. Исходный мультиполигон ошибочно объединял западный и восточный компоненты под названием Малой Орды. Здесь сохранён только точный западный компонент источника; его детальные границы и безусловная самостоятельность от Крыма не утверждаются.',
   sources:[TREP,POSOL,PRIMARY1569]};
 }
 if(to<=1633)return {name:'Great and Lesser Nogais (unverified source aggregate)',nameRu:'Большие и Малые Ногаи (непроверенный сводный контур)',
  reason:'The 1592 diplomatic instruction and 1600 report of Grigorii Mikulin explicitly distinguish the Great trans-Volga Horde and the Kazy ulus; 1616 archival correspondence also distinguishes the two rulers. Source 8450 still has the same western component but a different, reduced eastern extent. Its exact territory is not corroborated. Preserve both source components together as an unresolved aggregate, not as the exclusive territory of the Lesser Horde or as a new independent eastern state.',
  reasonRu:'Дипломатический наказ 1592 г. и статейный список Григория Микулина 1600 г. прямо различают Большую Заволжскую Орду и Казыев улус; переписка 1616 г. также различает двух правителей. В записи 8450 сохраняется тот же западный компонент, но восточный значительно уменьшился. Точная принадлежность и границы уменьшившегося контура не установлены. Оба исходных компонента сохранены вместе как неразрешённый сводный контур, а не территория только Малой Орды или новое самостоятельное восточное государство.',
  sources:[QUOTES1592,TREP,ARCHIVE]};
 if(from>=1634)return {name:'Nogai groups (disintegration of the Great Horde; unresolved source aggregate)',nameRu:'Ногайские улусы (распад Большой Орды; непроверенный сводный контур)',
  reason:'Archival reports for 1634–1635 document the migration of Great Nogai clans westwards, Kalmyk pressure and the disintegration of the authority of Biy Kanai. The former eastern source component cannot identify sovereign control in this transition. The two raw components remain one unresolved candidate aggregate; neither a new eastern polity nor a transfer to Russia, the Kalmyks or Crimea is inferred.',
  reasonRu:'Архивные донесения за 1634–1635 гг. фиксируют отход улусов Больших Ногаев на запад, давление калмыков и распад власти бия Каная. Прежний восточный компонент не устанавливает суверенную принадлежность в переходный период. Оба исходных компонента остаются одним непроверенным кандидатом; новое восточное государство или передача земель России, калмыкам либо Крыму не выводятся из этой геометрии.',
  sources:[COLLAPSE,TREP,ARCHIVE]};
 return null;
}
// Strict production gate for the existing source-component restoration
// mechanism. The full source release is already SHA-pinned by the generator.
export function deriveNogaiSplit(features,{sha256,componentHash,intersection,existingExclusions=[]}){
 const previous=features[8191];assert.ok(previous&&previous.properties.Name==='Nogai Horde'&&previous.properties.Wikidata===QID&&previous.properties.Type==='POLITY');
 assert.deepEqual([previous.properties.FromYear,previous.properties.ToYear,sha256(JSON.stringify(previous.geometry)),componentHash(previous.geometry.coordinates)],PREVIOUS);
 assert.equal(previous.geometry.type,'Polygon');
 const exclusions=[],restorations=[];
 for(const [index,p] of pins){
  const f=features[index];assert.ok(f&&f.properties.Name==='Small Horde'&&f.properties.Wikidata===QID&&f.properties.Type==='POLITY');
  assert.deepEqual([f.properties.FromYear,f.properties.ToYear,sha256(JSON.stringify(f.geometry))],p.slice(0,3));
  assert.equal(f.geometry.type,'MultiPolygon');const parts=f.geometry.coordinates;assert.equal(parts.length,2);
  assert.deepEqual(parts.map(componentHash),[WEST,p[3]]);
  assert.equal(intersection(parts[0],parts[1]).length,0,`Nogai source components overlap: ${index}`);
  if(index===8450)continue; // do not partition 1588–1635
  assert.ok(!existingExclusions.some(r=>r[0]===index&&r[2]<=p[1]&&(r[7]??Infinity)>=p[0]),`Prior component decision conflicts with Nogai split: ${index}`);
  const [from,to]=p;const exact=index===8257;
  if(exact)assert.equal(componentHash(parts[1]),componentHash(previous.geometry.coordinates));
  const sources=[TREP,POSOL,exact?PRIMARY1565:PRIMARY1577,PRIMARY1569];
  const decision={name:'Great Nogai Horde (trans-Volga source component)',nameRu:'Большая Ногайская Орда (заволжский компонент источника)',entity:'great-nogai-trans-volga',identitySource:8191,identitySourceName:'Nogai Horde',
   reason:exact?'The eastern component is exactly the previous 1556–1563 Nogai Horde source polygon 8191. The contemporary correspondence to Biy Din-Ahmad in 1565–1566 and the account of the 1569 embassy distinguish the eastern Horde from Gazi’s western grouping. Restore only that literal eastern component under its distinct historical identity; no independent survey of exact borders is claimed.':'The 1576 diplomatic book and the 1577 report of envoys to Biy Din-Ahmad document the continuing distinct trans-Volga Great Horde. Source 8331 retains the exact earlier western component but separately contains this reduced eastern component. Its identity is distinguished from the Lesser Horde; its altered perimeter is not independently verified. Preserve only the literal existing eastern source component, candidate not certified border.',
   reasonRu:exact?'Восточный компонент точно совпадает с контуром прежней Ногайской Орды 8191 за 1556–1563 гг. Современная переписка с бием Дин-Ахмедом 1565–1566 гг. и сведения посольства 1569 г. различают заволжскую Орду и западную группировку Гази. Восстановлен только этот буквальный восточный компонент источника под отдельной исторической идентичностью; независимой съёмки точных границ не утверждается.':'Посольская книга 1576 г. и отчёт посланников к бию Дин-Ахмеду 1577 г. подтверждают продолжение существования отдельной заволжской Большой Орды. Запись 8331 сохраняет точный прежний западный компонент, но содержит отдельно сокращённый восточный. Его атрибуция различается с Малой Ордой; изменившийся периметр независимо не проверен. Сохранён только буквальный исходный восточный компонент, кандидат, а не подтверждённая граница.',
   sources};
  exclusions.push([index,2,from,[1],decision.reason,decision.reasonRu,sources[0],to]);
  restorations.push({source:index,part:1,from,to,hash:p[3],group:'Большая и Малая Ногайские Орды',decision,geometry:{type:'MultiPolygon',coordinates:[parts[1]]}});
 }
 return {exclusions,restorations};
}
