/** Independent local evidence; never a source-polygon replacement or assertion
 * that alliance, occupation, civil administration and sovereignty coincide. */
const romania=['Kingdom of Romania','Romania','Румыния','Королевство Румыния'];
const ussr=['Union of Soviet Socialist Republics','Soviet Union','СССР'];
const germany=['Nazi Germany','Germany','Германия','Нацистская Германия'];
const saint={label:'Сен-Жерменский договор 1919, ст. 59 (ООН)',url:'https://legal.un.org/legislativeseries/pdfs/chapters/book17/book17_part1_III.pdf#page=17'};
const hgis={label:'RoHGIS: административная карта 1930',url:'https://geo-spatial.org/vechi/download/rohgis'};
const note={label:'Советская нота 26 июня 1940, FRUS',url:'https://history.state.gov/historicaldocuments/frus1940v01/d502'};
const receipt={label:'Обмен нотами 28 июня 1940, FRUS',url:'https://history.state.gov/historicaldocuments/frus1940v01/d506'};
const oss={label:'Карта границ 1940, OSS, составлена 26 ноября 1942',url:'https://collections.lib.uwm.edu/digital/collection/agdm/id/29424/'};
const law={label:'Monitorul Oficial №209, 4 сентября 1941, ст. 1 и 15',url:'https://upload.wikimedia.org/wikipedia/commons/7/71/Monitorul_Oficial_al_Rom%C3%A2niei._Partea_1_1941-09-04%2C_nr._209.pdf#page=2'};
const hertsa1942={label:'Monitorul Oficial №120, 27 мая 1942, с. 4341',url:'https://upload.wikimedia.org/wikipedia/commons/1/15/Monitorul_Oficial_al_Rom%C3%A2niei._Partea_1_1942-05-27%2C_nr._120.pdf#page=43'};
const hertsa1943={label:'Monitorul Oficial II №163, 15 июля 1943, с. 4857',url:'https://upload.wikimedia.org/wikipedia/commons/5/51/Monitorul_Oficial_al_Rom%C3%A2niei._Partea_a_2-a_1943-07-15%2C_nr._163.pdf#page=5'};
const recon={label:'Реконструкция административной карты мая 1942',url:'https://commons.wikimedia.org/wiki/File:GUVERNAMANTUL_BUCOVINEI.png'};
const armistice={label:'Перемирие 12 сентября 1944, ст. 4',url:'https://avalon.law.yale.edu/wwii/rumania.asp'};
const sovDeclaration={label:'Заявление СССР о независимости Румынии, 1944',url:'https://history.state.gov/historicaldocuments/frus1944v04/d209'};
const post={label:'Карта границ СССР, 1 июля 1946, Библиотека Конгресса',url:'https://www.loc.gov/item/2014585445/'};
const groza={label:'Обмен посланиями 8–9 марта 1945, FRUS',url:'https://history.state.gov/historicaldocuments/frus1945v05/d370'};
const talks={label:'Румынская делегация на мирной конференции 1946, FRUS',url:'https://history.state.gov/historicaldocuments/frus1946v04/d58'};
const peace={label:'Парижский мир 10 февраля 1947, ст. 1–2',url:'https://wwws.loc.gov/law/help/us-treaties/bevans/m-ust000004-0403.pdf#page=2'};
const card=(description:string,sources:readonly {label:string;url:string}[])=>({title:'Северная Буковина, Герца и Румыния',description,sources});
export function historicalBukovinaContext(name:string,year:number){
 if(!Number.isInteger(year)||year<1919||year>1947)return null;
 const r=romania.includes(name),s=ussr.includes(name),g=germany.includes(name);
 if(year<=1939&&r)return card('Герца входила в уезд Дорохой Румынии, а не в Бессарабию или бывшее герцогство Буковину. Статья 59 Сен-Жерменского договора 10 сентября 1919 года касалась бывшей австрийской Буковины. Независимая административная карта 1930 года отдельно показывает уезды Черновцы, Сторожинец, Рэдэуци и Дорохой; Герца — район и город внутри Дорохоя. Точность политической границы иных лет не установлена.',[saint,hgis]);
 if(year===1940&&(r||s))return card('26 июня 1940 года советская нота потребовала возвращения Бессарабии и передачи части Буковины. После обмена нотами 28 июня под советское управление перешла также Герца, отдельно не названная в тексте ноты. На карте OSS, составленной в 1942 году, явно показана новая граница 1940 года, а не фронт 1942 года. Район Герцы 1930 года целиком нельзя приравнивать к переданной территории. Переходный 1940 год не атрибутируется целиком.',[note,receipt,oss,hgis]);
 if(year===1941&&(r||s))return card('Летом 1941 года северная Буковина и Герца вновь перешли под румынское управление. Закон №790 от 3 сентября (опубликован 4 сентября 1941 года) создал провинциальную администрацию с центром в Черновцах. Военный и правовой статус различны; отдельный точный фронт и граница на этот переходный год не восстановлены.',[law,hertsa1942,armistice]);
 if((year===1942||year===1943)&&(r||g))return card('В 1942–1943 годах Черновцами и Северной Буковиной управляла румынская провинциальная администрация; Герца оставалась в румынском управлении. '+(year===1942?'Официальный выпуск 27 мая 1942 года подтверждает налоговый округ Герцы в Дорохое.':'Официальный выпуск 15 июля 1943 года публикует решение суда Дорохоя от 19 апреля о Герце.')+' Немецкая заливка северных точек в исходном слое не различает гражданскую администрацию союзника и военный контроль. Не означает немецкий суверенитет или окончательное изменение границы 1940 года. Точный военный контур пока не восстановлен.',[law,year===1942?hertsa1942:hertsa1943,recon,armistice]);
 if(year===1944&&(r||s))return card('12 сентября 1944 года перемирие восстановило советско-румынскую границу по соглашению 28 июня 1940 года. Заявление СССР в августе 1944 года отдельно подтвердило отсутствие намерения посягать на независимость Румынии. Продвижение войск, контроль союзной комиссии и государственная принадлежность — разные вещи; весь переходный 1944 год не представлен одной неизменной линией.',[armistice,sovDeclaration]);
 if((year===1945||year===1946)&&(r||s))return card('Королевство Румыния оставалось отдельным государством при сильном советском влиянии, присутствии советских войск и союзном контроле. В марте 1945 года румынская администрация восстановлена в Северной Трансильвании; в 1946 году Румыния участвовала в мирных переговорах. На карте административных границ СССР от 1 июля 1946 года Бухарест расположен вне советской территории. В исходном годовом слое 1945–1946 отдельная Румыния отсутствует: это несоответствие представления политической карты, а не её присоединение к СССР. Точные военные/государственные границы пока не восстановлены.',[armistice,groza,talks,post,peace]);
 if(year===1947&&(r||s))return card('Парижский мир 10 февраля 1947 года закрепил советско-румынскую границу по соглашению 28 июня 1940 года и советско-чехословацкому соглашению 29 июня 1945 года; румыно-венгерская граница восстановлена по состоянию на 1 января 1938 года. Договор вступил в силу 15 сентября 1947 года. Не переносить весь довоенный район Герцы или всю Буковину по одной точке: точная линия требует отдельной картографической проверки.',[peace,post,hgis]);
 return null;
}
