/** Tuva chronology and dated source witnesses, not a reconstruction of its
 * territory. Independent from historicalRealmContext: several local problems
 * coexist within the large Russian/Soviet source polygon. */
const RussianImperial=['Russian Empire','Российская империя'];
const RussianRepublic=['Russian Republic','Российская республика','Российская Республика'];
const SovietAggregate=['Republics of the Soviet Union','Soviet Republics','Советские республики','Советские республики (до образования СССР)'];
const USSR=['Union of Soviet Socialist Republics','Soviet Union','USSR','СССР','Союз Советских Социалистических Республик','Союз Советских Социалистических Республик (СССР)'];
const Uryankhay=['Republic of Uryankhay','Республика Урянхай','Урянхайский край'];
const Tuva=['Tannu Tuva','Tannu-Tuva',"Tuvan People's Republic",'Tuva','Танну-Тува','Тувинская Народная Республика','Тувинская народная республика'];
const protectorate={label:'Национальный архив Республики Тыва: 1914',url:'https://gosarhivrt.ru/?p=2251'};
const archives1914={label:'Президентская библиотека: документы об Урянхайском крае',url:'https://www.prlib.ru/section/1969701'};
const independence={label:'Национальный архив Республики Тыва: хурал 1921',url:'https://gosarhivrt.ru/?p=10512'};
const localHistory={label:'Верховный Хурал Республики Тыва: история',url:'https://khural.rtyva.ru/info/history/'};
const recognition={label:'Президентская библиотека: документ 22 июля 1925',url:'https://www.prlib.ru/item/1379092'};
const capital={label:'Национальный архив Республики Тыва: столица',url:'https://gosarhivrt.ru/?p=5195'};
const naming={label:'ИЭА РАН: исследование государственной символики',url:'https://eo.iea.ras.ru/wp-content/uploads/2002/02/eoarchive_moskalenko_2002_2.pdf'};
const contemporary1942={label:'Карта 1942 (основа 1940), RCIN',url:'https://www.rcin.org.pl/dlibra/publication/225425/edition/216470'};
const contemporary1943={label:'Населённые пункты по карте 1943, UC Berkeley',url:'https://geodata-prod.lib.utexas.edu/catalog/berkeley-s7pd8t/metadata'};
const request1944={label:'Национальный архив Республики Тыва: обращение 17 августа 1944',url:'https://gosarhivrt.ru/?p=13369'};
const admissionUSSR={label:'Протокол Президиума Верховного Совета СССР 11 октября 1944',url:'https://www.prlib.ru/item/1823458'};
const admissionRSFSR={label:'Указ Президиума Верховного Совета РСФСР 13 октября 1944',url:'https://www.prlib.ru/item/1955079'};
const upper='Контур исторической Тувы пока не восстановлен; сведения о статусе не задают линию границы.';
const omission='На исходном годовом слое столичный район и другие проверенные точки Тувы заполнены советским полигоном. Это известное несоответствие: до октября 1944 года республика не входила в СССР. '+upper;
const maps=' На карте издания января 1942 года (основа ноября 1940-го) Танну-Тува выделена отдельно; в GIS по карте 1943 года Кызыл отмечен как национальная столица. Это точечное и картографическое свидетельство, не проверенная цифровая граница.';
const result=(description:string,sources:readonly {label:string;url:string}[])=>({title:'История Тувы: статус и границы',description,sources});
export function historicalTuvaContext(name:string,year:number){
 if(!Number.isInteger(year)||year<1912||year>1944)return null;
 const isTuva=Tuva.includes(name)||Uryankhay.includes(name);
 if(year<=1913&&isTuva)return result('В 1912–1913 годах после падения Цин статус Урянхайского края менялся. Название «Республика Урянхай» в картографическом источнике не доказывает международно признанный суверенитет или точный охват. Решение о принятии под российский протекторат относится к 1914 году. '+upper,[archives1914,protectorate]);
 if(year>=1914&&year<=1916&&(isTuva||RussianImperial.includes(name)))return result('4 апреля 1914 года по старому стилю (17 апреля по новому) принято решение о российском протекторате над Урянхайским краем. Протекторат нельзя отождествлять с позднейшим включением Тувы в состав СССР в 1944 году. '+upper,[protectorate,archives1914,admissionUSSR]);
 if(year>=1917&&year<=1920&&(isTuva||RussianRepublic.includes(name)||SovietAggregate.includes(name)))return result('После революции и в ходе Гражданской войны политический статус и фактический контроль Урянхайского края менялись. Единая российская или советская заливка годового источника не доказывает неизменный контроль всего края. Учредительный хурал, определивший отдельное государственное устройство, состоялся в августе 1921 года. '+upper,[localHistory,independence]);
 if(year===1921&&(isTuva||SovietAggregate.includes(name)))return result('14 августа 1921 года учредительный хурал определил самостоятельное устройство Танну-Тувы во внутренних делах при покровительстве Советской России во внешних сношениях. Это переходный год, а не утверждение о статусе на 1 января. Отдельная республика не показана в исходной советской заливке. '+upper,[independence,localHistory,admissionUSSR]);
 if(year<1922||!(isTuva||USSR.includes(name)||SovietAggregate.includes(name)))return null;
 if(year===1944)return result('17 августа 1944 года Малый Хурал обратился с просьбой о принятии республики в СССР. 11 октября решение оформлено Президиумом Верховного Совета СССР, 13 октября — указом о включении в РСФСР на правах автономной области. До этих решений республика не входила в СССР. Советская заливка годового слоя не означает принадлежность с января. '+upper,[request1944,admissionUSSR,admissionRSFSR]);
 const state=year<=1925?'Танну-Тува существовала отдельно от СССР; название «Тувинская Народная Республика» закрепилось в конституции 1926 года.':'Тувинская Народная Республика существовала отдельно от СССР, при тесных связях и сильном советском влиянии.';
 const recognitionNote=year<=1924?' Официальное советское признание относится к 22 июля 1925 года.':year===1925?' 22 июля 1925 года оформлено признание республики Советским Союзом.':' Советское признание оформлено 22 июля 1925 года.';
 const capitalNote=year<=1922?' В марте 1922 года правительство переехало из Турана в район будущего Кызыла.':year<=1924?' В 1923 году город Красный утверждён столицей; решение о названии Кызыл принято в декабре 1925 года.':year===1925?' Красный — столичный город; решение о названии Кызыл принято 24 декабря 1925 года.':'';
 return result(state+recognitionNote+capitalNote+' '+omission+(year===1942||year===1943?maps:''),
  [independence,recognition,naming,...(year<=1925?[capital]:[]),...(year===1942||year===1943?[contemporary1942,contemporary1943]:[]),admissionUSSR,admissionRSFSR]);
}
