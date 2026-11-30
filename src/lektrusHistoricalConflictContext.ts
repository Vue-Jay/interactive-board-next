/** Legal national territory must not be conflated with civil-war front lines. */
export function historicalConflictContext(name:string,year:number){
 if(['Bosnia and Herzegovina','Republic of Bosnia and Herzegovina','Босния и Герцеговина'].includes(name)&&year>=1992&&year<=1995)
  return {title:'Босния: международные границы и военные линии',
  description:'В 1992–1995 годах военные линии контроля не являлись государственными границами. Дейтонское соглашение 1995 года определило внутреннюю линию между двумя образованиями, сохранив международные границы Боснии и Герцеговины. Исходный контур не является точной картой фронта 1994 года.',
  sources:[{label:'ООН: резолюция 942 (1994)',url:'https://digitallibrary.un.org/record/161700'},
   {label:'Дейтонские соглашения 1995',url:'https://www.ohr.int/dayton-peace-agreement/?lang=en'}]};
 if(['Afghanistan','Islamic State of Afghanistan','Афганистан'].includes(name)&&year>=1996&&year<=2001)
  return {title:'Афганистан: суверенитет и фактический военный контроль',
  description:'В 1996–2001 годах движение «Талибан» контролировало значительную часть Афганистана; Северный альянс и правительство Бурхануддина Раббани сохраняли собственные районы и международное представительство. Военный контроль менялся и не равнозначен государственной границе. Исходный контур не доказывает власть одного правительства над всем Афганистаном в каждом году.',
  sources:[{label:'Госдепартамент США: 2000 год',url:'https://www.refworld.org/reference/annualreport/usdos/2001/en/25964'},
   {label:'SIPRI Yearbook 2000',url:'https://www.sipri.org/yearbook/2000'}]};
 if(['Russia','Russian Federation','Russian Federation (Russia)','Россия','Российская Федерация','Ukraine','Украина'].includes(name)&&year>=2014&&year<=2024)
  return {title:'Россия и Украина: государственные границы и фактический контроль',
  description:year>=2022?'Россия объявила о присоединении Крыма в 2014 году и четырёх украинских областей в 2022 году; Генеральная Ассамблея ООН не признала эти изменения границ. Линия фактического контроля изменялась. Годовой политический контур не является датированной картой военных действий.':'С 2014 года Крым находится под фактическим контролем России; резолюция ГА ООН 68/262 подтверждает территориальную целостность Украины в международно признанных границах. Годовой контур не является картой фактического контроля.',
  sources:year>=2022?[{label:'ООН: резолюция 68/262',url:'https://mandates.un.org/mandate/A/RES/68/262'},{label:'ООН: резолюция ES-11/4',url:'https://mandates.un.org/mandate/A/RES/ES-11/4'}]:[{label:'ООН: резолюция 68/262',url:'https://mandates.un.org/mandate/A/RES/68/262'}]};
 if(['Soviet Union','USSR','СССР','Union of Soviet Socialist Republics'].includes(name)&&year===1991)
  return {title:'1991 год: распад СССР',
   description:'Прибалтийские государства восстановили независимость; другие союзные республики стали независимыми государствами. 24 декабря Россия уведомила ООН о продолжении членства СССР. Советский контур относится к периоду существования Союза в 1991 году, а не к границам на 31 декабря.',
   sources:[{label:'ООН: Российская Федерация',url:'https://www.un.org/en/about-us/member-states/russian-federation'},{label:'Дипломатический архив США: распад СССР',url:'https://history.state.gov/milestones/1989-1992/collapse-soviet-union'}]};
 if(['Finland','Republic of Finland','Grand Duchy of Finland','Финляндия'].includes(name)&&year>=1917&&year<=1920)
  return {title:'Финляндия: независимость и установление границ',
   description:'6 декабря 1917 г. провозглашена независимость. Гражданская война 1918 г. не означает прекращения независимости. Тартуский мирный договор октября 1920 г. установил границу с Советской Россией; исходный контур не является картой фронта.',
   sources:[{label:'МИД Финляндии: Финляндия в 1918 году',url:'https://um.fi/current-affairs/-/asset_publisher/gc654PySnjTX/content/suomi-vuonna-nolla'}]};
 if(['Soviet Union','USSR','СССР','Union of Soviet Socialist Republics'].includes(name)&&year>=1940&&year<=1990)
  return {title:'СССР: статус прибалтийских республик',
  description:'В 1940 году Эстония, Латвия и Литва были включены в СССР; США и ряд других государств не признали аннексию. В 1941–1944/1945 годах территории находились под германской оккупацией, затем восстановлено советское управление. В 1991 году восстановление независимости получило широкое международное признание. Политический контур не является картой фронта.',
  sources:[{label:'Дипломатический архив США: непризнание включения Прибалтики',url:'https://history.state.gov/historicaldocuments/frus1950v04/d163'},{label:'Дипломатический архив США: Литва',url:'https://history.state.gov/countries/lithuania'}]};
 return null;
}
