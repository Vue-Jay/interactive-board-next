// Dated constitutional transitions and the still unresolved 1903–04
// Panama outline. Identity crosswalks reuse existing exact geometry source
// witnesses; no new state border or geographic interpolation is introduced.
const geometryId='6a09e0b3903d053502036eba4179e16ef9d276be2af9506afd69d1f30d03f978';
export const colombiaChronologyWitness=Object.freeze({
 geometryId,role:'polity',
 rows:[
  [11605,'Republic of New Granada','Q630882',1857,1858],
  [11646,'Granadine Confederation','Q1141215',1859,1861],
  [11708,'Granadine Confederation','Q1141215',1862,1862],
  [11792,'Republic of Colombia','Q739',1866,1904]
 ],identities:{
  granadine:['source-polity','Granadine Confederation','Q1141215'],
  federal:['source-polity','United States of Colombia','Q1061488']
 }
});
const constitution1858='https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=13697';
const official1858='https://babel.banrepcultural.org/digital/api/collection/p17054coll26/id/26609/download#page=1';
const pacto='https://www.suin-juriscol.gov.co/biblioteca/DboRegistros/DetailsBasic/7.%20Cambios%20sociales%20Final.12%20.pdf#page=256';
const provisional='https://enciclopedia.banrepcultural.org/Francisco_Javier_Zald%C3%BAa_Racines';
const constitution1863='https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=13698';
const abrogation='https://www.archivogeneral.gov.co/sites/default/files/exposiciones_patrimonio/ConstitucionesColombia/1863/Texto1863.pdf#page=5';
const constitution1886='https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=7153';
const panamaDate='https://history.state.gov/countries/panama';
const panamaAct='https://history.state.gov/historicaldocuments/frus1903/d309';
const common=' The existing candidate outline remains unchanged; a constitutional name cannot certify direct administration or a day-dated international border.';
const commonRu=' Исходный кандидатный контур сохраняется; конституционное название не доказывает непосредственное управление или международную границу на конкретную дату.';
const intervals=[
 [1858,1858,'granadine','Granadine Confederation (Constitution of 22 May)','Гранадская конфедерация (конституция 22 мая)',
  'Article 1 of the 1858 Constitution created the Granadine Confederation. The official decree of 17 June explicitly replaced the former Republic of New Granada designation on official documents, seals and money. This annual label marks the change during 1858.',
  'Статья 1 Конституции от 22 мая 1858 г. учредила Гранадскую конфедерацию. Декрет от 17 июня прямо заменил прежнее наименование Республики Новая Гранада на документах, печатях и монете. Подпись отмечает переход в течение 1858 г.',[constitution1858,official1858]],
 [1861,1861,null,'Colombia (Union Pact of 20 September; civil-war transition)','Колумбия (Пакт союза 20 сентября; переход в ходе гражданской войны)',
  'The 20 September 1861 Union Pact adopted the name United States of Colombia. Competing authorities during the civil war make a single uniform political designation for the entire year misleading; retain the imported lineage and mark the dated federal transition.',
  'Пакт союза от 20 сентября 1861 г. принял название «Соединённые Штаты Колумбии». Сосуществование соперничающих властей в ходе гражданской войны не позволяет приписать всему году единый политический режим; сохраняется исходная идентификация и датируется переход к федерации.',[pacto,provisional,abrogation]],
 [1862,1862,'federal','United States of Colombia (provisional federation before the Rionegro Constitution)','Соединённые Штаты Колумбии (временная федерация до конституции Рионегро)',
  'The Union Pact operated as the provisional statute of Mosquera’s de facto regime. The definitive 8 May 1863 Constitution replaced the 20 September 1861 Pact. The federal title for 1862 denotes the provisional constitutional regime, not the fully implemented 1863 settlement or settled territorial control.',
  'Пакт союза служил временным основным актом правительства Москеры де-факто. Конституция от 8 мая 1863 г. заменила Пакт от 20 сентября 1861 г. Название федерации для 1862 г. относится к временному конституционному режиму, а не к уже введённой системе 1863 г. или установленным пределам власти.',[pacto,provisional,abrogation]],
 [1866,1885,'federal','United States of Colombia','Соединённые Штаты Колумбии',
  'Article 1 of the 1863 Rionegro Constitution named the federation United States of Colombia. The 5 August 1886 Constitution reconstituted the country as a unitary republic. The intervening rows must retain the existing federal identity.',
  'Статья 1 Конституции Рионегро 1863 г. закрепила за федерацией название «Соединённые Штаты Колумбии». Конституция от 5 августа 1886 г. переустроила страну в унитарную республику. Промежуточные годовые записи относятся к существующей федеральной политии.',[constitution1863,constitution1886]],
 [1886,1886,null,'Republic of Colombia (unitary Constitution of 5 August)','Республика Колумбия (унитарная конституция 5 августа)',
  'Article 1 of the 1886 Constitution reconstituted the Colombian nation as a unitary republic; the final transitional provision specifies commencement for national powers on sanction and for the nation thirty days after publication. The annual title marks the transition rather than treating all of 1886 as unitary.',
  'Статья 1 Конституции 1886 г. переустроила Колумбию в унитарную республику; заключительное переходное положение различает вступление в силу для высших властей с санкционирования и для всей страны через тридцать дней после публикации. Подпись датирует переход, не объявляя всю Колумбию унитарной весь 1886 г.',[constitution1886,constitution1863]],
 [1903,1903,null,'Colombia and Panama (separation on 3 November; unresolved source outline)','Колумбия и Панама (отделение 3 ноября; единый исходный контур)',
  'Panama declared independence on 3 November 1903; the municipal act of 4 November documented the separation. The imported Colombian outline still includes Panama City and the source provides no separate Panama record until 1905. Neither country is assigned the entire outline for the post-separation period; the frontier is unresolved.',
  'Панама провозгласила независимость 3 ноября 1903 г.; муниципальный акт от 4 ноября документировал отделение. Исходный колумбийский контур всё ещё включает город Панаму, а отдельной записи Панамы в источнике до 1905 г. нет. После отделения весь контур не приписывается какой-либо из стран; граница остаётся неуточнённой.',[panamaDate,panamaAct]],
 [1904,1904,null,'Colombia and Panama (separate states; unresolved source outline)','Колумбия и Панама (раздельные государства; граница источника не восстановлена)',
  'Panama had already established a separate government in November 1903, recognised by the United States on 6 November. The 1904 source still shows the earlier combined footprint and lacks a separate Panama row; it does not demonstrate Colombian administration of the isthmus or agreement on the border. No 1905 outline is transferred backwards.',
  'В ноябре 1903 г. в Панаме уже образовано отдельное правительство, признанное США 6 ноября. Источник за 1904 г. сохраняет прежний объединённый контур и не содержит отдельной записи Панамы; это не доказывает колумбийского управления перешейком или согласованной границы. Контуры 1905 г. не переносятся назад.',[panamaDate,panamaAct]],
];
const matches=base=>{
 const w=colombiaChronologyWitness;
 return base.role===w.role&&base.geometryId===w.geometryId&&base.geometryStatus==='candidate'&&base.components.length===0&&base.memberOf.length===0&&
  w.rows.some(([index,name,qid,from,to])=>base.sourceIndex===index&&base.sourceName===name&&base.sourceWikidata===qid&&base.sourceFrom===from&&base.sourceTo===to&&base.from>=from&&base.to<=to);
};
export const colombiaChronologyCuts=base=>matches(base)?intervals.flatMap(([from,to])=>[from,to+1]):[];
export function colombiaChronologyReview(base,from,to){
 if(!matches(base))return undefined;
 const interval=intervals.find(([a,b])=>from>=a&&to<=b);if(!interval)return undefined;
 const [,,key,name,nameRu,reason,reasonRu,sources]=interval;
 return {identity:key?colombiaChronologyWitness.identities[key]:undefined,name,nameRu,reason:reason+common,reasonRu:reasonRu+commonRu,sources};
}
