// Dated city location, not a reconstruction of municipal or state borders.
const monument={label:'Rijksdienst voor het Cultureel Erfgoed: ратуша, Markt 78, №27382',url:'https://monumentenregister.cultureelerfgoed.nl/monumenten/27382'};
const pointSource={label:'Mapcarta / OpenStreetMap: современная точка ратуши',url:'https://mapcarta.com/N13719180437'};
const enclave={label:'Monumenten in Nederland: Limburg, Маастрихт',url:'https://www.dbnl.org/tekst/sten009monu08_01/sten009monu08_01_0090.php'};
const treaty={label:'Лондонский договор 19 апреля 1839, ст. IV, п. 2 (французский текст)',url:'https://maxius.nl/tractaat-tussen-het-koninkrijk-der-nederlanden-en-het-koninkrijk-belgie-betreffende-de-scheiding-der-wederzijdse-grondgebieden-londen-19-04-1839'};
const register={label:'Официальный реестр договоров Нидерландов: №001258',url:'https://verdragenbank.overheid.nl/en/Treaty/Details/001258.html'};
const neutrality={label:'Canon van Nederland: Лимбург в Первую мировую войну',url:'https://www.canonvannederland.nl/nl/limburg/limburg/venster-91-de-eerste-wereldoorlog'};
const liberation={label:'Национальный комитет 4 и 5 мая: памятник освобождению Маастрихта',url:'https://www.4en5mei.nl/oorlogsmonumenten/zoeken/663/maastricht-bevrijdingsmonument/'};
const occupation={label:'Исторический маршрут Маастрихта: оккупация и освобождение',url:'https://www.visitmaastricht.com/en/routes/city-walk-maastricht-80-years-liberated'};
const sources=[monument,pointSource,enclave,treaty,register];
const point={lon:5.69137,lat:50.85135};
const caution='Точка обозначает историческую ратушу (1659–1664), а не государственную границу. Политические контуры исходника не исправлены.';
function context(year:number){
 if(!Number.isInteger(year)||year<1830||year>2024)return null;
 const base='Маастрихт оставался под нидерландским управлением при отделении Бельгии; в 1830–1839 годах город был нидерландским анклавом в бельгийской территории.';
 const legal='Лондонский договор от 19 апреля 1839 года (вступил в силу 8 июня, ст. IV, п. 2) закрепил сохранение города под суверенитетом Нидерландов.';
 let phase:string, title:string, refs=[...sources];
 if(year<1839){title='Маастрихт: нидерландский анклав, а не территория Бельгии';phase=base+' '+(year===1830?'1830 год — переходный. ':'')+'Исходная бельгийская заливка охватывает центр города ошибочно.';}
 else if(year===1839){title='Маастрихт: договор 1839 года';phase=base+' '+legal+' Год переходный. Центр города в исходнике по-прежнему ошибочно находится в бельгийском контуре.';}
 else if(year>=1915&&year<=1918){title='Маастрихт: нейтральные Нидерланды в Первую мировую';phase=legal+' Нидерланды сохраняли нейтралитет в 1914–1918 годах. В исходнике одновременно бельгийская и германская заливки включают ратушу; ни одна не подтверждает власть Бельгии или Германии в городе.';refs.push(neutrality);}
 else if(year>=1940&&year<=1944){title='Маастрихт: оккупация не равна суверенитету';phase=legal+' Немецкая оккупация продолжалась с мая 1940 года до освобождения города 13–14 сентября 1944 года. Исходная германская заливка не означает перехода суверенитета.'+(year===1940||year===1944?' Это переходный год: заливка не отражает внутригосударственную хронологию.':'');refs.push(occupation,liberation);}
 else {title='Маастрихт: ошибка исходного покрытия';phase=legal+' Исходный бельгийский контур включает точку голландского города. Это географическое расхождение, а не подтверждённая принадлежность Маастрихта Бельгии.';if(year===1914){phase+=' Нидерланды сохраняли нейтралитет в Первую мировую войну.';refs.push(neutrality);}if(year===1945){phase+=' Город освобождён 13–14 сентября 1944 года.';refs.push(liberation);}}
 return {title,description:phase+' '+caution,sources:refs};
}
export function historicalMaastrichtContext(name:string,year:number){
 const belgium=['Kingdom of Belgium','Belgium','Королевство Бельгия','Бельгия'].includes(name),german=['German Empire','Германская империя'].includes(name),nazi=['Nazi Germany','Нацистская Германия','Германия (нацистский режим)'].includes(name);
 if(year>=1940&&year<=1944)return nazi?context(year):null;
 if(belgium||german&&year>=1915&&year<=1918)return context(year);
 return null;
}
export function maastrichtDatedGapCenters(year:number){
 const c=context(year);if(!c)return [];
 const refs=c.sources.map(s=>s.url);
 return [{id:'historical-center-maastricht-townhall-source-gap',group:'Маастрихт — принадлежность и неточное покрытие',from:1830,to:2024,year,...point,title:'Маастрихт — историческая ратуша',description:c.description+' Ромб не является государственной территорией.',url:refs[0],sources:refs}];
}
