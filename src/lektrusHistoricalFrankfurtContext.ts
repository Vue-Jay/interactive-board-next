// The two kinds of evidence are deliberately distinct: source point coverage
// and dated historical record. Neither supplies a surveyed territorial shape.
const city={label:'Институт истории Франкфурта: городская хронология',url:'https://www.stadtgeschichte-ffm.de/de/stadtgeschichte/zeittafel'};
const hgis={label:'IEG Mainz / HGISG: административный статус Франкфурта, 1820',url:'https://www.hgisg-ekompendium.ieg-mainz.de/Dokumentation_Datensaetze/Gebietszuordnungen/Staaten/Frankfurt.htm'};
const plan={label:'IGN: каталог плана вольного Франкфурта и Заксенхаузена 1842 г., F-12-2',url:'https://contenido.ign.es/web/catalogo-cartoteca/resources/html/024944.html'};
const federal={label:'Федеральный архив Германии: Германский союз и временная центральная власть',url:'https://www.bundesarchiv.de/im-archiv-recherchieren/archivgut-recherchieren/nach-themen/deutscher-bund-und-provisorische-zentralgewalt/'};
const act={label:'Германский исторический музей: Союзный акт 8 июня 1815 г.',url:'https://www.dhm.de/lemo/kapitel/vormaerz-und-revolution/wiener-kongress/bundesakte'};
const peace={label:'Германский исторический музей: Пражский мир 23 августа 1866 г.',url:'https://www.dhm.de/lemo/kapitel/reaktionszeit/deutscher-bund-und-nationale-frage/prager-frieden-1866'};
const restored={label:'Германский исторический музей: Дрезденская конференция министров 1850–1851',url:'https://www.dhm.de/lemo/kapitel/reaktionszeit/deutscherbund/dresdener-ministerialkonferenzen-1850/51'};
const north={label:'Германский исторический музей: Конституция Северогерманского союза с 1 июля 1867',url:'https://www.dhm.de/archiv/ausstellungen/bismarck/doku/html/raum7a.html'};
const empire={label:'Бундестаг: создание Германской империи и первый рейхстаг',url:'https://www.bundestag.de/dokumente/textarchiv/2021/kw11-kalenderblatt-150jahre-reichstag-828278'};
const coordinate={label:'GeoNames 6946257: Рёмер (современный географический ориентир)',url:'https://www.geonames.org/6946257/roemer.html'};
const romer={lon:8.68167,lat:50.11030};
const frankfurtSources=[city,hgis,plan,coordinate];
const geographicWarning='Контрольная точка исторической ратуши Рёмер показывает местоположение центра города, а не его территориальную границу. Геометрия исходника не исправлена.';
const freeCity='Франкфурт-на-Майне получил статус вольного города Германского союза в 1815 году и оставался самостоятельным до аннексии Пруссией в 1866 году.';
const bergGap='В исходной карте 1815–1819 годов точка ратуши попадает в контур Великого герцогства Берг, собственной отрисовываемой записи вольного Франкфурта ещё нет. Это расхождение, а не подтверждение власти Берга над городом.';
const hesseGap='В исходной карте 1820–1865 годов точка ратуши попадает в контур Великого герцогства Гессен; отдельный кандидат вольного Франкфурта лежит западнее ратуши и её не охватывает. Это расхождение, а не подтверждение власти Гессена над городом.';
export function historicalFrankfurtContext(name:string,year:number){
 if(!Number.isInteger(year)||year<1815||year>1871)return null;
 const isBerg=['Grand Duchy of Berg','Великое герцогство Берг','Великое герцогство Берга'].includes(name);
 const isHesse=['Grand Duchy of Hesse','Великое герцогство Гессен','Великое герцогство Гессенское','Гессен-Дармштадт'].includes(name);
 const isCity=['Free City of Frankfurt','Free City of Frankfurt am Main','Вольный город Франкфурт','Вольный город Франкфурт-на-Майне','Свободный город Франкфурт'].includes(name);
 const isGerman=['German Confederation','Германский союз'].includes(name);
 const isNorth=['North German Confederation','Северогерманский союз'].includes(name);
 const isEmpire=['German Empire','Германская империя'].includes(name);
 if(year<=1819&&isBerg)return {title:'Франкфурт: отдельная заливка вольного города отсутствует',description:freeCity+' '+bergGap+' '+geographicWarning,sources:frankfurtSources};
 if(year>=1820&&year<=1865&&(isCity||isHesse))return {title:'Франкфурт: отдельный вольный город и неверно расположенный контур',description:freeCity+' '+hesseGap+' HGISG за 1820 год описывает город и шесть эксклавов общей площадью 106 км². В архивном каталоге есть городской план 1842 года, но не весь государственный периметр. '+geographicWarning,sources:frankfurtSources};
 if(year<=1865&&isGerman){
  const transition=year===1815?'8 июня 1815 года подписан Германский союзный акт. Это переходный год.':year===1848||year===1849?'В 1848–1849 годах в ходе революции органы союза временно заменяла общегерманская временная центральная власть; попытка создать национальное государство тогда не завершилась.':year===1850||year===1851?'В 1850–1851 годах продолжалось восстановление союзных органов после революции 1848–1849 годов.':'Германский союз учреждён союзным актом 8 июня 1815 года.';
  return {title:'Германский союз: объединение государств, а не единое государство',description:transition+' В союзе сохранялись отдельные германские государства и вольные города; его общая Федеральная ассамблея заседала во Франкфурте-на-Майне. Исходная заливка одной политией не показывает всех отдельных членов, конституционных различий или точных пределов их территорий.',sources:[act,federal,city,...(year===1850||year===1851?[restored]:[])]};
 }
 if((year===1866||year===1867)&&isGerman)return {title:year===1866?'Распад Германского союза в 1866 году':'1867: прежняя подпись источника устарела',description:year===1866?'Пражский мир 23 августа 1866 года закрепил прекращение прежнего Германского союза, а Франкфурт был аннексирован Пруссией. Началось образование Северогерманского союза, получившего собственную Конституцию в 1867 году. Исходная годовая заливка «Германский союз» не различает этапы перехода; границы не переносились.':'Прежний Германский союз прекратился в 1866 году. С 1 июля 1867 года вступила в силу Конституция нового Северогерманского союза под руководством Пруссии. Исходный слой за 1867 год всё ещё подписан «Германский союз»; использовать его как подтверждённую территорию прежнего союза неверно. Контур не переименован автоматически, поскольку его полный состав требует проверки.',sources:[peace,north,federal,city]};
 if(year>=1868&&year<=1870&&isNorth)return {title:'Северогерманский союз: федеративное государство',description:'С 1 июля 1867 года действовала Конституция Северогерманского союза. Это федеративное государство с общими органами, отличное от прежнего Германского союза. Южные государства ещё не все входили в его состав.'+(year===1870?' Ноябрьские договоры 1870 года подготовили их вступление с 1 января 1871 года.':'')+' Исходный контур не удостоверяет точные границы всех членов.',sources:[north,peace,empire]};
 if(year===1871&&isEmpire)return {title:'Германская империя: создание в 1871 году',description:'Объединение Северогерманского союза с южногерманскими государствами оформилось с 1 января 1871 года. 18 января провозглашение Вильгельма I германским императором символически закрепило создание империи. Это не восстановление Германского союза 1815 года. Годовой контур не показывает отдельные дни и этапы территориального устройства.',sources:[empire,north]};
 return null;
}
export function frankfurtDatedGapCenters(year:number){
 if(!Number.isInteger(year)||year<1815||year>1865)return [];
 const sources=frankfurtSources.map(s=>s.url);
 return [{id:'historical-center-frankfurt-romer-source-gap',group:'Франкфурт — неточное исходное покрытие',from:1815,to:1865,year,...romer,title:'Франкфурт — вольный город (ратуша Рёмер)',description:freeCity+' '+(year<=1819?bergGap:hesseGap)+' '+geographicWarning+' Ромб не является государственной территорией.',url:sources[0],sources}];
}
