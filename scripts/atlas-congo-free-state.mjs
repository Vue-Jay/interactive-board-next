// The pinned source puts a Belgian colony into 1890–1907, although Leopold
// and Belgium were distinct legal authorities until 15 November 1908.
// There is no separate EIC source entity; do not invent one or redraw borders.
export const congoFreeStateWitness=Object.freeze({
 name:'Belgian Congo',qid:'Q213510',role:'polity',
 rows:[[12093,1890,1894,'88bf964de4cb211e9dd80f09e097a2063035bfad465fd726696041752b87f36f'],
  [12106,1895,1897,'cf781eec4bbc72683077e417b8ca82fb7fbd7ef4a87faf3ab00f617ce3a1cc00'],
  [12154,1898,1899,'34f6a96b125fe38011543141feff5f33de527478898ab1c6fbd3544ce5264ca2'],
  [12210,1900,1910,'482636a9d9a87c2ac0252569bb95c43dde1ce7a022d84da7caf6b04cc126813a']],
});
const personalUnion='https://history.state.gov/historicaldocuments/frus1886/d10';
const museum='https://api2.archives.africamuseum.be/agents/corporate_entities/6';
const treaty='https://history.state.gov/historicaldocuments/frus1907p2/d221';
const annexation='https://history.state.gov/historicaldocuments/frus1908/d560';
const law='https://history.state.gov/historicaldocuments/frus1908/d559';
const local='https://www.africamuseum.be/fr/discover/history_articles/the_yeke_and_the_congo_free_state';
const common=' Legal international status is not evidence of local consent or a complete map of direct administration. The source outline remains a candidate.';
const commonRu=' Международно-правовой статус не доказывает согласия местного населения или полноту непосредственного управления. Исходный контур остаётся кандидатом.';
const intervals=[
 [1890,1906,'Congo Free State (personal union with Belgium)','Свободное государство Конго (личная уния с Бельгией)',
  'The 1885 Belgian parliamentary resolutions and diplomatic notification identify Leopold II as sovereign of a separate state in personal union with Belgium. The territory had not yet been legally annexed by Belgium.',
  'Парламентские решения и дипломатическое уведомление 1885 г. определяют Леопольда II как суверена отдельного государства, связанного с Бельгией личной унией. Территория ещё не была юридически аннексирована Бельгией.',[personalUnion,museum,local]],
 [1907,1907,'Congo Free State (cession treaty signed 28 November)','Свободное государство Конго (договор о передаче 28 ноября)',
  'The annexation treaty was signed on 28 November 1907 and introduced into the Belgian Parliament for consideration; sovereignty and administration had not yet passed to Belgium. Effective transfer followed on 15 November 1908.',
  'Договор о присоединении подписан 28 ноября 1907 г. и передан на рассмотрение бельгийского парламента; власть и управление ещё не перешли к Бельгии. Фактическое вступление в силу последовало 15 ноября 1908 г.',[treaty,annexation]],
 [1908,1908,'Congo Free State → Belgian Congo (15 November transition)','Свободное государство Конго → Бельгийское Конго (переход 15 ноября)',
  'The law approving cession was published in October 1908; the royal decree specified 15 November for the Belgian Government to assume the exercise of sovereignty. This annual snapshot marks the transition rather than treating the entire year as a Belgian colony.',
  'Закон об утверждении передачи опубликован в октябре 1908 г.; королевский декрет назначил 15 ноября датой начала осуществления суверенной власти бельгийским правительством. Годовой срез отмечает переход, а не объявляет весь год периодом Бельгийского Конго.',[law,annexation]],
];
const matches=base=>{
 const w=congoFreeStateWitness;
 return base.role===w.role&&base.sourceName===w.name&&base.sourceWikidata===w.qid&&base.geometryStatus==='candidate'&&base.components.length===0&&base.memberOf.length===0&&
  w.rows.some(([index,from,to,hash])=>base.sourceIndex===index&&base.sourceFrom===from&&base.sourceTo===to&&base.geometryId===hash&&base.from>=from&&base.to<=to);
};
export const congoFreeStateCuts=base=>matches(base)?intervals.flatMap(([from,to])=>[from,to+1]):[];
export function congoFreeStateReview(base,from,to){
 if(!matches(base))return undefined;
 const interval=intervals.find(([a,b])=>from>=a&&to<=b);if(!interval)return undefined;
 const [,,name,nameRu,reason,reasonRu,sources]=interval;
 return {name,nameRu,reason:reason+common,reasonRu:reasonRu+commonRu,sources};
}
