// Distinguish the Tyumen phase, tributary relations, the change in dynasty
// and the gradual conquest of the Siberian polity. These are historical
// status/chronology notes, not a reconstruction of its annual boundaries.
const pinned=new Map([
 [7084,['Khanate of Sibir','Q190513',1429,1439,'89b74e65d357a40e45457dc3e11cf9a937c126c5304fd58deb759613f859663b']],
 [7182,['Khanate of Sibir','Q190513',1440,1449,'53d6e8a5546b2aef373461657bb1a121d7a8d1c19f715cb7cc1539799b83aad6']],
 [7222,['Khanate of Sibir','Q190513',1450,1474,'0a67801c14505f153f59badc4ff7f41dbf82dce1cb96068f95dec72c4664f59d']],
 [7489,['Khanate of Sibir','Q190513',1475,1481,'e52f3b2a560539533a774758e3aa5bbb2d570f6e5d8a774bbda35e6dc76d383c']],
 [7552,['Khanate of Sibir','Q190513',1482,1486,'1eae170b02fbbc9c2d6348a52710023b597dca6b17de840338c6c367731f6af2']],
 [7556,['Khanate of Sibir','Q190513',1487,1491,'c31a1bd4f65214ff01a57c058ee7a7f1b3bf8daf9136fb89819fa266a4e23800']],
 [7605,['Khanate of Sibir','Q190513',1492,1496,'c31a1bd4f65214ff01a57c058ee7a7f1b3bf8daf9136fb89819fa266a4e23800']],
 [7667,['Khanate of Sibir','Q190513',1497,1520,'6107fb48ee887b6a98c254038e49b07b42d0582ed03e7146b0cb370abdd79dfc']],
 [7934,['Khanate of Sibir','Q190513',1521,1555,'d1658348ff5c183cb9242aa9deb1120a7033646307e3be91fd1465043e99b22e']],
 [8236,['Khanate of Sibir','Q190513',1556,1581,'996d33f37e924c534af502f33c1e371a73e0cd272c1cc77e2ee6eaf2ce8e770b']],
 [8387,['Khanate of Sibir','Q190513',1582,1587,'51805a5811ffe026061676cd4f3c52faed8a3fcb45ef165183dd5e0a5cf655fe']],
 [8406,['Tsardom of Russia','Q186096',1582,1587,'beaf35ba718f6d921aa64d36623b4af2fc03e9b18fcb32e5c3216ce9dcabd83f']],
 [8427,['Tsardom of Russia','Q186096',1588,1594,'fcae369914849959a18f99147108feb6a23b2fc6f84cf3c464a02fc53755512a']],
 [8464,['Tsardom of Russia','Q186096',1595,1599,'18ed99018e5ed1139aa2ccda300f940beee3fba39501cb70ce6663bb426d58fe']],
]);
const khan='https://tatarica.org/ru/razdely/istoriya/srednie-veka/gosudarstva/sibirskoe-hanstvo';
const tyumen='https://geohyst.ru/node/3291';
const chronology='https://niv.ru/doc/encyclopedia/bse/articles/9548/sibirskoe-hanstvo.htm';
const charters='https://goldhorde.ru/wp-content/uploads/2022/03/%D0%97%D0%9E-1-2022-184-211.pdf#page=3';
const tobolsk='https://www.prlib.ru/history/619312';
const yermak='https://www.prlib.ru/node/682502';
const seidyak='https://echovek.ru/en/node/2580';
const defeat='https://journals.eco-vector.com/2311-1402/article/view/49369/ru_RU';
const captives='https://docs.historyrussia.org/ru/nodes/344762';
const boundaries=[1495,1496,1555,1557,1563,1564,1571,1574,1581,1583,1585,1586,1587,1588,1598,1599];
function matched(b){const p=pinned.get(b.sourceIndex);return !!p&&b.role==='polity'&&b.sourceName===p[0]&&b.sourceWikidata===p[1]&&b.sourceFrom===p[2]&&b.sourceTo===p[3]&&b.geometryId===p[4];}
export function siberianChronologyCuts(b){return matched(b)?boundaries:[];}
export function siberianChronologyReview(b,from,to){
 if(!matched(b)||from>=1599)return null;
 if(from<b.sourceFrom||to>b.sourceTo||from>to||boundaries.some(y=>from<y&&y<=to))throw new Error('Unsplit western Siberia chronology');
 const suffix=' The imported outline reaches the Arctic and is not an independently established frontier or a proof of uniform administration of all its inhabitants.';
 const suffixRu=' Сводный исходный контур достигает Арктики и не является независимо установленной границей или доказательством единого управления всем населением.';
 const row=(name,nameRu,reason,reasonRu,sources)=>({name,nameRu,reason:reason+suffix,reasonRu:reasonRu+suffixRu,sources});
 const russian=(reason,reasonRu,sources)=>({name:'Tsardom of Russia',nameRu:'Русское царство',reason,reasonRu,sources});
 if(b.sourceName==='Tsardom of Russia'){
  const caveat=' The imported Russian polygon covers this region; its local and intra-year boundaries are not independently validated.';
  const caveatRu=' Исходный русский контур покрывает этот район; его местные и внутригодовые границы не прошли независимую проверку.';
  if(to<=1584)return russian('The 1581–1582 expedition and capture of the Siberian centre began progressive acquisition of western Siberia, not permanent control of every location. Tyumen and Tobolsk Russian fortified towns were founded only in 1586 and 1587.'+caveat,'Поход 1581–1582 гг. и занятие сибирского центра положили начало постепенному присоединению Западной Сибири, а не установлению постоянной власти во всех местах. Русские крепости Тюмень и Тобольск основаны лишь в 1586 и 1587 гг.'+caveatRu,[chronology,tobolsk]);
  if(to<=1587)return russian('After the Russian detachment left Isker in 1585, Ali and then Seidyak held the former centre according to the chronicles; sources differ on the exact sequence and end date. The new Russian forts of Tyumen (1586) and Tobolsk (1587) do not prove direct control of the former Isker site throughout this interval.'+caveat,'После ухода русского отряда из Искера в 1585 г. прежним центром, согласно летописям, владели Али, затем Сейдяк; точная последовательность и дата окончания их власти обсуждаются. Новые русские крепости Тюмень (1586) и Тобольск (1587) не доказывают непрерывный русский контроль самого Искера в этот период.'+caveatRu,[seidyak,chronology,tobolsk]);
  if(to<=1597)return russian('The source ceases to draw a separate Siberian Khanate from 1588. Kuchum, however, retained followers and continued resistance in the south. The absence of that polygon cannot establish an exact final border or the incorporation of every ulus.'+caveat,'С 1588 г. исходник перестаёт рисовать отдельное Сибирское ханство. Однако Кучум сохранял сторонников и продолжал сопротивление на юге. Отсутствие такого контура не устанавливает точной окончательной границы или присоединения каждого улуса.'+caveatRu,[chronology,defeat]);
  return russian('Kuchum was decisively defeated in 1598; a dated list of his captured relatives and followers survives. This does not establish his death in that year, nor an exact regional frontier.'+caveat,'В 1598 г. Кучум потерпел решающее поражение; сохранилась датированная роспись пленённых родственников и сторонников. Это не устанавливает его гибель именно в этом году или точную границу региона.'+caveatRu,[captives,defeat]);
 }
 if(to<=1494)return row('Western Siberian lands (Tyumen phase)','Сибирские владения (тюменский этап)',
  'Early western Siberian Tatar formations are described differently in scholarship: some emphasize the Tyumen khanate centred on Chingi-Tura, others treat it as the early history of the Siberian khanate. This is a regional aggregate, not a settled single state across the whole imported area.',
  'Ранние татарские образования Западной Сибири трактуются в литературе по-разному: выделяется Тюменское ханство с центром в Чимги-Туре либо ранний период истории Сибирского ханства. Это сводный региональный контур, а не доказанная граница единого государства.',[tyumen,khan]);
 if(from===1495)return row('Western Siberian lands (dynastic transition of 1495)','Сибирские владения (смена власти, 1495)',
  'In the traditional chronology the Tyumen khan Ibak was killed in 1495 and Muhammad Taibuga consolidated uluses around Kashlyk (Sibir). The year marks a dynastic and political transition, not a surveyed transfer of all lands.',
  'По традиционной хронологии в 1495 г. тюменский хан Ибак был убит, а Мухаммад Тайбуга объединил улусы вокруг Кашлыка (Сибири). Это смена династии и политического центра, а не установленная передача всех земель.',[tyumen,khan]);
 if(to<=1554)return row('Khanate of Sibir (Taibugid centre at Kashlyk)','Сибирское ханство (Тайбугиды, Кашлык)',
  'The political formation around Kashlyk consolidated under the Taibugid rulers after the late fifteenth-century transition. Exact dates of consolidation and limits of authority over surrounding communities are not specified by the source polygon.',
  'После перехода конца XV в. владения Тайбугидов складывались вокруг Кашлыка. Точные сроки объединения и пределы власти над окружающими общинами исходным контуром не определяются.',[tyumen,khan]);
 if(to<=1556)return row('Khanate of Sibir (Ediger agreement with Moscow from 1555)','Сибирское ханство (соглашение Едигера с Москвой, 1555)',
  'Ediger agreed in 1555 to pay tribute to Ivan IV. Archival research distinguishes this request and negotiations from the subsequent locally sworn charter brought to Moscow in 1557; neither event was an immediate full territorial annexation.',
  'В 1555 г. Едигер согласился выплачивать дань Ивану IV. Исследование архивных документов отделяет это соглашение и переговоры от последующего шертования, грамота о котором привезена в Москву в 1557 г.; ни одно событие не означает одномоментного присоединения всех земель.',[charters,khan]);
 if(to<=1562)return row('Khanate of Sibir (tributary relations with Moscow)','Сибирское ханство (данническая зависимость от Москвы)',
  'The oath charter reached Moscow in 1557. The local Taibugid ruler and his institutions survived; tributary obligations were not the same as direct Russian administration of the entire area.',
  'Шертная грамота доставлена в Москву в 1557 г. Местный правитель из рода Тайбугидов и его институты сохранялись; даннические обязательства не означали прямого русского управления всей областью.',[charters,khan]);
 if(from===1563)return row('Khanate of Sibir (Shaybanid return in 1563)','Сибирское ханство (возвращение Шибанидов, 1563)',
  'The Taibugid rule ended in 1563 and the Shaybanids returned to power. Scholars differ about the exact participation of Murtaza and Kuchum at this transition, so the annual entry does not assign an unproved sole ruler or territory.',
  'В 1563 г. власть Тайбугидов пала и вернулись Шибаниды. Участие в переходе Муртазы и Кучума трактуется исследователями по-разному; карточка не назначает недоказанного единоличного правителя или территорию.',[charters,khan]);
 if(to<=1570)return row('Khanate of Sibir (Shaybanids; contested relations with Moscow)','Сибирское ханство (Шибаниды, меняющиеся отношения с Москвой)',
  'The later rule of Kuchum was accompanied by renewed negotiations with Moscow. The surviving correspondence does not justify treating all of these years as a constant tributary regime or as direct annexation.',
  'Последующее правление Кучума сопровождалось возобновлением переговоров с Москвой. Сохранившаяся переписка не позволяет считать весь период неизменной даннической зависимостью или прямым присоединением.',[charters,khan]);
 if(to<=1573)return row('Khanate of Sibir (tribute negotiation and rupture, 1571–1573)','Сибирское ханство (соглашение и разрыв, 1571–1573)',
  'The surviving royal charter dates to October 1571 and documents a renewed tribute agreement. Kuchum refused tribute in 1572 or 1573 according to archival analysis; the precise year of the rupture is not forced into one annual boundary.',
  'Сохранившаяся царская грамота датирована октябрём 1571 г. и свидетельствует о возобновлении соглашения о дани. По анализу архивных документов отказ Кучума относится к 1572 или 1573 г.; спорная дата не превращена в искусственную границу одного года.',[charters,chronology]);
 if(to<=1580)return row('Khanate of Sibir (Kuchum; conflict with Moscow)','Сибирское ханство (Кучум, конфликт с Москвой)',
  'After the rupture of tribute relations in the early 1570s, Kuchum resisted Russian influence. His actual local borders are not proven by a constant regional source outline.',
  'После разрыва даннических отношений в начале 1570-х гг. Кучум противостоял русскому влиянию. Постоянный сводный контур не доказывает фактических местных рубежей его владений.',[charters,chronology]);
 if(to<=1582)return row('Khanate of Sibir (expedition and transition of 1581–1582)','Сибирское ханство (поход Ермака и переход 1581–1582 гг.)',
  'The chronology of Yermak’s expedition differs between historical accounts. The Presidential Library dates the capture of the Siberian centre to 1582; the campaign is conventionally placed in 1581–1582. This was the beginning of gradual incorporation rather than immediate full control.',
  'Хронология похода Ермака различается в источниках. Президентская библиотека относит занятие сибирского центра к 1582 г.; поход традиционно датируется 1581–1582 гг. Это начало постепенного присоединения, а не одномоментный полный контроль.',[khan,tobolsk,yermak]);
 if(to<=1584)return row('Siberian uluses (after the loss of Kashlyk)','Сибирские улусы (после потери Кашлыка)',
  'Yermak’s occupation of the former capital did not extinguish Kuchum’s authority over his followers. The source no longer includes the areas of modern Tyumen and Tobolsk, but still reaches the Arctic. The remaining area is not a map of his exact control.',
  'Занятие Ермаком прежней столицы не прекратило власть Кучума над его сторонниками. Исходник уже не включает районы современных Тюмени и Тобольска, но по-прежнему достигает Арктики. Остаток не является точной картой власти Кучума.',[chronology,tobolsk]);
 return row('Siberian uluses (contested former centre, 1585–1587)','Сибирские улусы (борьба за прежний центр, 1585–1587)',
  'After the Russian detachment left Isker in 1585, the chronicles describe Ali and Seidyak taking the former centre. Tyumen and Tobolsk Russian forts followed in 1586 and 1587. The source drops the Siberian polygon from 1588, despite Kuchum’s continued resistance until 1598; that does not establish a uniform annual frontier.',
  'После ухода русского отряда из Искера в 1585 г. летописи сообщают о занятии прежнего центра Али и Сейдяком. Русские крепости Тюмень и Тобольск основаны в 1586 и 1587 гг. С 1588 г. исходный сибирский контур исчезает, хотя Кучум сопротивлялся до поражения 1598 г.; единая годовая граница этим не устанавливается.',[seidyak,chronology,tobolsk,defeat]);
}
