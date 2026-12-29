// The 1487 protectorate, later interruptions and the 1551–1557 conquest
// chronology are not equivalent to a single territorial annexation date.
const pinned=new Map([
 [7214,['Khanate of Kazan','Q186537',1450,1491,'a64efcc75b48609669cabbed0e4244c4bb631a3d76d471e03dd75222589e90f4']],
 [7612,['Khanate of Kazan','Q186537',1492,1501,'690a33584736ecfc724bb8bdfe952efd26549b198eb16b2e8c3f8b016c2b3993']],
 [7694,['Khanate of Kazan','Q186537',1502,1546,'381e4d9c8a7cfe21032784990606879988ced4a50145c1d3a72ae96572c277f7']],
 [8108,['Khanate of Kazan','Q186537',1547,1551,'381e4d9c8a7cfe21032784990606879988ced4a50145c1d3a72ae96572c277f7']],
 [8184,['Tsardom of Russia','Q186096',1552,1555,'8bdd0a3e53ee73099c731ba19ca8069d6d11e863d12f37e43c5fe9874b0ab6cf']],
 [8202,['Tsardom of Russia','Q186096',1556,1563,'eefa2ae68e7d6b3830735abfe8c9a9546ff0656a5a393c3a3940b9b17723e934']],
]);
const khan='https://tatarica.org/ru/razdely/istoriya/srednie-veka/gosudarstva/kazanskoe-hanstvo';
const protectorate='https://tatarica.org/ru/razdely/istoriya/srednie-veka/moskovskij-protektorat';
const chronicle='https://journals.rcsi.science/2308-152X/article/view/362283';
const herberstein='https://drevlit.ru/texts/g/gerbershtein7.php';
const unesco='https://whc.unesco.org/en/decisions/6898/';
const capture='https://www.prlib.ru/history/619591';
const war='https://tatarica.org/ru/razdely/istoriya/srednie-veka/znachimye-sobytiya/kazanskaya-vojna-1552-1556-gg';
const boundaries=[1487,1488,1495,1502,1505,1507,1519,1521,1522,1531,1535,1536,1545,1547,1549,1551,1552,1553,1557,1558];
function matched(b){const p=pinned.get(b.sourceIndex);return !!p&&b.role==='polity'&&b.sourceName===p[0]&&b.sourceWikidata===p[1]&&b.sourceFrom===p[2]&&b.sourceTo===p[3]&&b.geometryId===p[4];}
export function kazanChronologyCuts(b){return matched(b)?boundaries:[];}
export function kazanChronologyReview(b,from,to){
 if(!matched(b)||to<1487||from>=1558)return null;
 if(from<b.sourceFrom||to>b.sourceTo||from>to||boundaries.some(y=>from<y&&y<=to))throw new Error('Unsplit Kazan chronology');
 const suffix=' The year-specific extent of authority and borders is not established by this imported footprint.';
 const suffixRu=' Точный внутригодовой объём власти и границы не установлены этим импортированным контуром.';
 const row=(name,nameRu,reason,reasonRu,sources)=>({name,nameRu,reason:reason+suffix,reasonRu:reasonRu+suffixRu,sources});
 const russian=(reason,reasonRu,sources)=>row('Tsardom of Russia','Русское царство',reason,reasonRu,sources);
 if(b.sourceName==='Tsardom of Russia'){
  if(from===1552)return russian('Kazan was taken by Ivan IV on 2 October 1552 (Julian calendar). The disappearance of its separate annual source outline represents a transition, not Russian control throughout the entire calendar year or an end to local resistance.', '2 октября 1552 г. (по юлианскому календарю) Казань была взята Иваном IV. Исчезновение её отдельного годового контура обозначает переход, а не русский контроль в течение всего календарного года или прекращение местного сопротивления.',[capture,khan,war]);
  if(to<=1556)return russian('Following the conquest of Kazan in 1552, resistance and warfare in the former khanate continued in 1553–1556. The Russian source fill does not independently establish effective control of every locality or a dated military frontier.', 'После взятия Казани в 1552 г. в бывшем ханстве продолжались сопротивление и военные действия 1553–1556 гг. Исходная русская заливка не является доказательством фактического контроля каждого места или датированной линии противостояния.',[khan,war]);
  return russian('The last major centres of resistance to the conquest were suppressed by 1557; local administration was incorporated into the Russian state. This is a historical transition, not evidence for the exact regional outline.', 'К 1557 г. последние крупные очаги сопротивления завоеванию были подавлены; местное управление вошло в Русское государство. Этот исторический переход не устанавливает точного регионального контура.',[khan,war]);
 }
 if(from===1487)return row('Khanate of Kazan (Moscow protectorate begins, 1487)','Казанское ханство (начало московского протектората, 1487)',
  'Chronicle accounts place the capture of Kazan and installation of Muhammad Amin under Ivan III in July 1487. A dependent khanate remained, rather than immediate incorporation of all its territory into the Moscow state.',
  'Летописные известия относят взятие Казани и возведение Мухаммад-Амина при Иване III к июлю 1487 г. Сохранилось зависимое ханство, а не произошло одномоментное включение всей его территории в Московское государство.',[chronicle,protectorate]);
 if(to<=1494)return row('Khanate of Kazan (Moscow protectorate)','Казанское ханство (московский протекторат)',
  'After 1487, Moscow influenced appointments and decisions while the Kazan khanate retained its institutions; the protectorate is not direct territorial annexation.',
  'После 1487 г. Москва влияла на назначение правителей и принятие решений, при сохранении институтов Казанского ханства; протекторат не равнозначен прямому присоединению территории.',[protectorate,chronicle]);
 if(to<=1501)return row('Khanate of Kazan (contested Moscow influence)','Казанское ханство (оспариваемое московское влияние)',
  'Opposition overthrew Muhammad Amin in 1495 and installed Mamuk; Abd al-Latif followed in 1496 and relations changed. The protectorate was interrupted and contested, not continuous effective administration by Moscow.',
  'В 1495 г. противники промосковского правительства свергли Мухаммад-Амина и возвели Мамука; в 1496 г. к власти пришёл Абдул-Латиф, отношения менялись. Протекторат был прерывистым и оспариваемым, а не непрерывным управлением из Москвы.',[protectorate,khan]);
 if(to<=1504)return row('Khanate of Kazan (Muhammad Amin restored in 1502)','Казанское ханство (возвращение Мухаммад-Амина, 1502)',
  'Ivan III restored Muhammad Amin in 1502, but influence of Russian governors declined under the returned khan.',
  'В 1502 г. Иван III вернул Мухаммад-Амина на престол, однако в последующие годы влияние русских воевод ослабло.',[chronicle,protectorate]);
 if(to<=1506)return row('Khanate of Kazan (war with Moscow, 1505–1506)','Казанское ханство (война с Москвой, 1505–1506)',
  'Hostilities in 1505–1506 demonstrate a rupture in relations within the broader period often called the Moscow protectorate.',
  'Военные действия 1505–1506 гг. отражают разрыв прежних отношений в более широком периоде, обычно называемом московским протекторатом.',[protectorate,khan]);
 if(to<=1518)return row('Khanate of Kazan (peace with Moscow after 1507)','Казанское ханство (мир с Москвой после 1507)',
  'Peace was concluded in 1507; later agreements maintained relations between the states. This does not imply uninterrupted subordination during the whole 1487–1521 period.',
  'В 1507 г. заключён мир; последующие соглашения поддерживали отношения двух государств. Это не означает непрерывного подчинения на всём протяжении 1487–1521 гг.',[protectorate,khan]);
 if(to<=1520)return row('Khanate of Kazan (Shah Ali, Moscow influence)','Казанское ханство (Шах-Али, московское влияние)',
  'Under Shah Ali in 1519–1521 Moscow advisers regained influence; the khanate itself remained.',
  'При Шах-Али в 1519–1521 гг. вновь усилилось влияние московских советников, но само ханство сохранялось.',[protectorate,khan]);
 if(from===1521)return row('Khanate of Kazan (break with Moscow in 1521)','Казанское ханство (разрыв протектората, 1521)',
  'Shah Ali was displaced in 1521 and Sahib Giray from the Crimean dynasty took power. This ended the Moscow protectorate, not the Kazan polity.',
  'В 1521 г. Шах-Али был смещён, а власть перешла к Сахиб-Гирею из крымской династии. Прекратился московский протекторат, а не Казанское ханство.',[protectorate,khan,herberstein]);
 if(to<=1530)return row('Khanate of Kazan (Giray rulers)','Казанское ханство (правители из династии Гиреев)',
  'The Giray rulers and their dynastic links with Crimea did not make Kazan a province of the Crimean Khanate. Contemporary accounts describe renewed Muscovite campaigns against the distinct Kazan state.',
  'Правители из династии Гиреев и династические связи с Крымом не означали включения Казани в состав Крымского ханства. Современники описывают новые московские походы против отдельного Казанского государства.',[khan,herberstein]);
 if(to<=1534)return row('Khanate of Kazan (Jan Ali, pro-Moscow government)','Казанское ханство (Джан-Али, промосковское правительство)',
  'The pro-Moscow council invited Jan Ali, the Kasimov khan, to the Kazan throne in 1531. Political support did not establish direct Russian territorial administration.',
  'В 1531 г. промосковский диван пригласил касимовского хана Джан-Али на казанский престол. Политическая поддержка не означает прямого русского территориального управления.',[khan,protectorate]);
 if(from===1535)return row('Khanate of Kazan (dynastic transition of 1535)','Казанское ханство (смена правителя, 1535)',
  'The reign of Jan Ali ended in 1535 and Safa Giray returned. The year was a political transition, not a change of state borders established by the source.',
  'В 1535 г. закончилось правление Джан-Али и вернулся Сафа-Гирей. Это политический переход, а не установленное исходником изменение государственных границ.',[khan]);
 if(to<=1544)return row('Khanate of Kazan (Safa Giray)','Казанское ханство (Сафа-Гирей)',
  'Safa Giray ruled during a period of conflict with Moscow and disputes among the Kazan elite; no exact local limits follow from the imported outline.',
  'Сафа-Гирей правил в период конфликта с Москвой и разногласий среди казанской знати; точные местные пределы власти из исходного контура не следуют.',[khan]);
 if(to<=1546)return row('Khanate of Kazan (throne contested, 1545–1546)','Казанское ханство (борьба за престол, 1545–1546)',
  'The 1545–1546 opposition to Safa Giray led to Shah Ali briefly taking the throne before Safa Giray returned. These events should not be read as a permanent territorial transfer.',
  'В ходе борьбы 1545–1546 гг. противники Сафа-Гирея ненадолго возвели Шах-Али, после чего Сафа-Гирей вернулся. Эти события не означают постоянной передачи территории.',[khan]);
 if(to<=1548)return row('Khanate of Kazan (Safa Giray restored)','Казанское ханство (возвращение Сафа-Гирея)',
  'After restoring his rule in 1546, Safa Giray remained ruler until his death in 1549.',
  'После восстановления власти в 1546 г. Сафа-Гирей оставался правителем до смерти в 1549 г.',[khan]);
 if(to<=1550)return row('Khanate of Kazan (Suyumbike regency)','Казанское ханство (регентство Сююмбике)',
  'Following Safa Giray’s death in March 1549, his young son Utyamysh Giray succeeded and Suyumbike served as regent. The year of succession was a transition.',
  'После смерти Сафа-Гирея в марте 1549 г. престол перешёл к его малолетнему сыну Утямыш-Гирею при регентстве Сююмбике. Год смены власти был переходным.',[khan]);
 return row('Khanate of Kazan (Sviyazhsk and Mountain Side transition, 1551)','Казанское ханство (Свияжск и переход Горной стороны, 1551)',
  'Ivan IV founded Sviyazhsk in 1551 and Shah Ali returned to the Kazan throne. The Mountain Side passed under Russian authority; the source still paints that fort location as Kazan. The independent UNESCO city evidence does not establish exact boundaries or justify moving the whole former polygon.',
  'В 1551 г. Иван IV основал Свияжск, а Шах-Али вернулся на казанский престол. Горная сторона перешла под русскую власть; исходник всё ещё относит точку крепости к Казани. Независимые сведения ЮНЕСКО о городе не устанавливают точную границу и не оправдывают передачу всего прежнего контура.',[khan,unesco,capture]);
}
