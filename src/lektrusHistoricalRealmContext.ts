import {historicalRigaBorderContext} from './lektrusHistoricalRigaBorderContext.ts';
/** Evidence-led political dependencies; the source shape is not a legal survey. */
export function historicalRealmContext(name:string,year:number){
 // The atlas omits the protectorates' separate polygons for these years.
 // Explain their status without changing source territory or revising its IDs.
 if(['Russian Empire','Российская империя'].includes(name)&&year>=1868&&year<=1916){
  const bukhara=year===1868?'23 июня (5 июля) 1868 года Бухарский эмират вступил в зависимые отношения с Россией; это переходный год.':'Бухарский эмират сохранял собственного эмира и внутреннее управление при зависимости от Российской империи с 1868 года.';
  const khiva=year<1873?' Хивинское ханство до договора 1873 года оставалось отдельным государством.':year===1873?' 12 (24) августа 1873 года Хивинское ханство признало российское покровительство, уступив земли правого берега Амударьи. Это переходный год.':' Хивинское ханство также сохраняло хана и внутреннюю автономию под российским протекторатом после договора 1873 года; правобережье Амударьи было уступлено России.';
  return {title:'Российская империя: Бухара и Хива',description:bukhara+khiva+(year<1873?' Позднее, в 1873 году, зависимое положение Бухары было закреплено новым договором.':' В 1873 году зависимое положение Бухары было закреплено новым договором.')+' Заливка империи не означает прямого включения всей территории зависимых государств; точные границы требуют отдельной даты и проверки.',sources:[
   {label:'Президентская библиотека: ханства Российской империи',url:'https://www.prlib.ru/node/1155766'},
   {label:'Президентская библиотека: договор с Хивой 1873',url:'https://www.prlib.ru/node/619484'},
   {label:'РУДН: среднеазиатские протектораты',url:'https://journals.rudn.ru/russian-history/article/view/27272/ru_RU'},
   {label:'Исторический GIS 1897 года: HeiDATA (Sablin и др.)',url:'https://doi.org/10.11588/DATA/10064'}]};
 }
 if(year>=1918&&year<=1919&&['Khanate of Khiva','Khiva Khanate','Хивинское ханство'].includes(name))
  return {title:'Хива: исходный контур требует датировки',description:'Хивинское ханство сохранилось после договора с Россией 1873 года и до своего упразднения в 1920 году. В исходной версии Cliopatria 0.2.1 за 1918–1919 годы повторяется прежний контур 1864–1872 годов, составленный до уступки правобережья Амударьи. Его нельзя считать подтверждённой послереволюционной границей или отображением всей зоны реальной власти.',sources:[
   {label:'Президентская библиотека: договор 1873',url:'https://www.prlib.ru/node/619484'},
   {label:'Исторический GIS 1897 года: HeiDATA',url:'https://doi.org/10.11588/DATA/10064'},
   {label:'РСФСР и Хорезмская республика: договор 1920',url:'https://docs.historyrussia.org/ru/nodes/342241'}]};
 if(year>=1918&&year<=1919&&['Emirate of Bukhara','Bukharan Emirate','Bukhara Emirate','Бухарский эмират'].includes(name))
  return {title:'Бухара: исходный контур требует датировки',description:'Бухарский эмират существовал до свержения династии в 1920 году. Исходная геометрия Cliopatria 0.2.1 за 1918–1919 годы почти совпадает с контуром 1864–1867 годов, до заключения договоров с Россией и последующих территориальных изменений. Это не независимо восстановленная граница во время Гражданской войны.',sources:[
   {label:'Большая российская энциклопедия: Бухарский эмират',url:'https://old.bigenc.ru/world_history/text/1891508'},
   {label:'Исторический GIS 1897 года: HeiDATA',url:'https://doi.org/10.11588/DATA/10064'}]};
 if(year>=1920&&year<=1924&&['Republics of the Soviet Union','Union of Soviet Socialist Republics','Soviet Union','USSR','СССР','Soviet republics before the formation of the USSR (source aggregate)','Советские республики до образования СССР (сводный контур источника)'].includes(name)){
  const description=year===1920?'В течение 1920 года на месте прежних Хивинского ханства и Бухарского эмирата образованы Хорезмская и Бухарская народные советские республики. 1920 год переходный.':year===1924?'В 1924 году национально-территориальное размежевание Средней Азии изменило устройство Бухарской и Хорезмской республик. Постановление ЦИК СССР от 27 октября 1924 года касается размежевания и вхождения Узбекской ССР и Туркменской ССР в СССР. Нельзя считать весь год однородным по принадлежности.':'Бухарская и Хорезмская советские республики были формально самостоятельными, связанными с РСФСР союзными договорами 1920–1921 годов; союзные отношения не означали включения этих республик в СССР при его образовании в 1922 году.';
  return {title:'Бухара и Хорезм: советские республики и размежевание',description:description+' Сводная заливка источника не устанавливает отдельные государственные границы, степень реальной самостоятельности или линии военного контроля.',sources:[
   {label:'Союзный договор РСФСР и Хорезма, 13 сентября 1920',url:'https://docs.historyrussia.org/ru/nodes/342241'},
   {label:'Союзный договор РСФСР и Бухары, 4 марта 1921',url:'https://docs.historyrussia.org/ru/nodes/342257'},
   {label:'Постановление ЦИК СССР, 27 октября 1924',url:'https://docs.historyrussia.org/ru/nodes/394597-postanovlenie-tsentralnogo-ispolnitelnogo-komiteta-o-razmezhevanii-sovetskih-respublik-v-sredney-azii-i-o-vhozhdenii-v-soyuz-ssr-uzbekskoy-sovetskoy-sotsialisticheskoy-respubliki-i-turkmenskoy-sovetskoy-sotsialisticheskoy-respubliki-27-oktyabrya-1924-g'}]};
 }
 const riga=historicalRigaBorderContext(name,year); if(riga)return riga;
 if(!['Denmark','Kingdom of Denmark','Дания'].includes(name)||year<1948||year>2024)return null;
 const faroe='Фарерские острова обладают автономией в составе Королевства Дания с 23 марта 1948 года.';
 const greenland=year>=2009?'Гренландия получила расширенное самоуправление в 2009 году, оставаясь частью Королевства Дания.':year>=1979?'Гренландия получила домашнее правление в 1979 году, оставаясь частью Королевства Дания.':'Домашнее правление Гренландии началось позднее, в 1979 году.';
 return {title:'Королевство Дания и автономии',
 description:faroe+' '+greenland+' Исходная заливка королевства не равнозначна только материковой Дании и не является независимо проверенной линией границ автономий.',
 sources:[
  {label:'Датское правительство',url:'https://english.stm.dk/the-prime-ministers-office/the-unity-of-the-realm'},
  {label:'Правительство Фарер',url:'https://www.government.fo/en/foreign-relations/constitutional-status/'}
 ]};
}
