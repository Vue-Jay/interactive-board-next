// Reviewed annual titles and jurisdiction for seven pinned Cliopatria source
// records. No new line is drawn; the 1802 contour remains a candidate.
import {createHash} from 'node:crypto';
const identity=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const chronology='https://www.georgianencyclopedia.ge/ka/form_eng/768';
const independentChronology='https://www.iranicaonline.org/articles/erekle-ii/';
const treaty='https://www.prlib.ru/item/810789';
const annexation='https://base.garant.ru/58101064/';
const archive='https://www.prlib.ru/history/618993';
// sourceIndex, [original years], raw geometry SHA256. The generic Q154667
// also labels medieval Georgia; never apply these facts to those records.
const pinned=new Map([
 [9799,[1744,1762,'068ac2a4dd0fa1e497c37d5c36a89514733c42c2f48aa543c8fa000433475f61']],
 [9989,[1762,1762,'cef7bb47abbb8e7201c1e92e8684efefabd8b1b6b042b4f811f068657db849f9']],
 [10014,[1763,1774,'86f31521111b034d3e71a747a6798056f59038421a4a37e0988e4ce6c207c9ea']],
 [10150,[1775,1795,'40032bd0c3c7480e168f0cbec0a9a400d855ef6a8cf67c22e9c3954fcf338251']],
 [10439,[1796,1796,'50e2e81b46e213f57719ace79861773d56537bdec73c8208ce168a6db01efd6b']],
 [10467,[1797,1799,'40032bd0c3c7480e168f0cbec0a9a400d855ef6a8cf67c22e9c3954fcf338251']],
 [10523,[1800,1802,'40032bd0c3c7480e168f0cbec0a9a400d855ef6a8cf67c22e9c3954fcf338251']],
]);
const boundaries=[1762,1763,1783,1784,1795,1796,1801,1802];
function matched(base){
 const r=pinned.get(base.sourceIndex);
 return !!r&&base.role==='polity'&&base.geometryId===r[2]&&base.sourceFrom===r[0]&&base.sourceTo===r[1]&&
  (base.sourceIndex===9989?base.sourceName==='Kingdom of Kakheti'&&base.sourceWikidata==='Q1209822':
   base.sourceName==='Kingdom of Georgia'&&base.sourceWikidata==='Q154667');
}
export function easternGeorgiaCuts(base){return matched(base)?boundaries:[];}
export function easternGeorgiaReview(base,from,to){
 if(!matched(base))return null;
 if(from<base.sourceFrom||to>base.sourceTo||from>to||boundaries.some(y=>from<y&&y<=to))throw new Error('Unsplit eastern Georgian chronology');
 const review=(name,nameRu,entityId,reason,reasonRu,sources)=>({name,nameRu,entityId,reason,reasonRu,sources});
 const kartli=identity('source-polity','Kingdom of Kartli','Q195972');
 const merged=identity('reviewed-polity','kartli-kakheti');
 // The source has two cartographic pieces in 1762. Respect that annual
 // transition instead of pretending the union was effective on 1 January.
 if(base.sourceIndex===9989)return review('Kingdom of Kakheti (1762 union transition)','Кахетинское царство (объединение с Картли в 1762 г.)',base.entityId,
  'Erekle II succeeded his father as ruler of Kartli in 1762, uniting the two eastern Georgian kingdoms. The inherited separate outline is a transition-year witness, not a reconstruction of the united frontier.',
  'В 1762 г. Ираклий II унаследовал Картли и объединил два восточногрузинских царства. Раздельные исходные контуры отражают переходный год, а не восстановленную границу объединённого царства.',[chronology,independentChronology]);
 if(from<=1761)return review('Kingdom of Kartli','Картлийское царство',kartli,
  'Teimuraz II ruled Kartli from 1744; Erekle II held the distinct Kakheti throne until their union in 1762. The source footprint covers Tbilisi and Gori, not the Kakheti and Imereti centres. No exact frontier or uniform independence is inferred.',
  'С 1744 г. Теймураз II правил Картли, Ираклий II — отдельной Кахетией; их объединение последовало в 1762 г. Исходный контур содержит Тифлис и Гори, но не центры Кахетии и Имеретии. Точные границы и единый внешнеполитический статус не выводятся из контура.',[chronology,independentChronology]);
 if(from===1762)return review('Kingdom of Kartli (1762 union transition)','Картлийское царство (объединение с Кахетией в 1762 г.)',kartli,
  'The two thrones were united under Erekle II in 1762. The atlas retains the two source pieces in this transition year rather than constructing an intra-year frontier.',
  'В 1762 г. Ираклий II объединил два престола. В переходном году сохранены две исходные части, без вымышленной внутригодовой границы.',[chronology,independentChronology]);
 if(to<=1782)return review('Kingdom of Kartli-Kakheti','Картли-Кахетинское царство',merged,
  'Following the 1762 union this is the eastern Georgian kingdom, distinct from Imereti. The source outline covers Tbilisi and Telavi but not Kutaisi; the exact boundaries are not certified.',
  'После объединения 1762 г. это Картли-Кахетинское царство в Восточной Грузии, отдельное от Имеретии. Исходный контур содержит Тифлис и Телави, но не Кутаиси. Точная линия границы не подтверждена.',[chronology,independentChronology]);
 if(from===1783)return review('Kingdom of Kartli-Kakheti (1783 Treaty of Georgievsk)','Картли-Кахетинское царство (Георгиевский трактат 1783 г.)',merged,
  'The treaty signed on 24 July (4 August) 1783 placed the eastern Georgian kingdom under Russian protection, retaining its monarchy. The annual outline cannot establish the situation before and after the treaty on particular days.',
  'Трактат 24 июля (4 августа) 1783 г. установил российское покровительство над Восточной Грузией при сохранении её монархии. Годовой контур не передаёт точное положение до и после договора в конкретный день.',[treaty,chronology]);
 if(to<=1800){
  const invasion=from===1795&&to===1795;
  return review('Kingdom of Kartli-Kakheti (under Russian protection)','Картли-Кахетинское царство (под покровительством России)',merged,
   'The 1783 Treaty of Georgievsk established Russian protection, not provincial incorporation. '+(invasion?'Iranian forces captured Tbilisi in September 1795; the candidate outline is not a military-control map.':'The treaty does not prove a continuous military-control line.'),
   'Георгиевский трактат 1783 г. установил российское покровительство, а не включение в губернии империи. '+(invasion?'В сентябре 1795 г. персидские войска заняли Тифлис; исходный контур не является картой военного контроля.':'Договор не доказывает неизменную линию фактического контроля.'),[treaty,chronology,independentChronology]);
 }
 if(from===1801)return review('Kartli-Kakheti (1801 incorporation transition)','Картли-Кахетинское царство (присоединение к России в 1801 г.)',merged,
  'The manifest of 18 (30) January 1801 and the decree of 12 (24) September 1801 established incorporation and an imperial administration. Keep the candidate source outline as evidence of the transition, not an independent kingdom throughout 1801.',
  'Манифест 18 (30) января 1801 г. и указ 12 (24) сентября 1801 г. оформили присоединение и имперское управление. Старая исходная геометрия показана как свидетельство переходного года, а не независимого царства на весь 1801 г.',[annexation,archive]);
 return review('Russian Empire — former Kingdom of Kartli-Kakheti (source outline)','Российская империя — бывшее Картли-Кахетинское царство',identity('reviewed-territory','east-georgia-1802'),
  'The 1801 decree instituted Russian administration. In 1802 the source must no longer identify this footprint as an independent Georgian kingdom. The inherited candidate regional outline is unchanged; its exact boundary is still unverified and is not merged into the imperial polygon.',
  'Указ 1801 г. установил российское управление. В 1802 г. этот контур нельзя считать самостоятельным грузинским царством. Приближённый исходный региональный контур оставлен без изменений: точная граница не подтверждена, с имперским полигоном он не объединялся.',[annexation,archive]);
}
