/** Dated state-card context only; the unapplied 1934 masks are evidence, not map geometry. */
export function historicalRigaBorderContext(name:string,year:number){
 const pol=['Second Polish Republic','Polish Republic','Poland','Польша','Польская республика','Вторая Речь Посполитая','Вторая Польская Республика'].includes(name);
 const sov=['Union of Soviet Socialist Republics','Soviet Union','USSR','СССР'].includes(name);
 // The Poland card covers the entire 1920–1939 interval, including transition
 // years. USSR 1922–24 already has a distinct Central Asia context; no override.
 if(!Number.isInteger(year)||(!pol&&(!sov||year<1925))||year<1920||year>1939)return null;
 const sources=[
  {label:'Рижский мирный договор, 18 марта 1921',url:'https://docs.historyrussia.org/ru/nodes/136134'},
  {label:'Президентская библиотека: Рижский мир',url:'https://www.prlib.ru/history/619101'},
  {label:'Польский МИД: архив договора и обмен грамотами 30 апреля 1921',url:'https://www.gov.pl/web/rossija/-----6'}
 ];
 if(year===1920)return {title:'Польша: граница в ходе войны',description:'12 октября 1920 года подписаны предварительные условия мира; окончательный договор ещё не заключён. Год переходный: нельзя выдавать годовую заливку за неизменную границу в течение всего 1920 года или за точную линию военного контроля.',sources};
 if(year===1921)return {title:'Польша: Рижский мир',description:'Рижский мирный договор подписан 18 марта 1921 года, ратификационные грамоты обменены 30 апреля. Восточная граница установлена договором, однако 1921 год переходный. Годовой контур не является точной демаркацией.',sources};
 sources.push({label:'Исторический GIS 1931: IH PAN и Варшавская политехника',url:'https://data.atlasfontium.pl/layers/datafontium_data:geonode:stat_w_19310/metadata_detail'},
  {label:'Исторический GIS 1934: Т. Панецкий / IH PAN',url:'https://data.atlasfontium.pl/layers/geonode:a__1934_rp_wojewodztwa/metadata_detail'},
  {label:'Архив польской карты 1934 года (WIG, 1:1 000 000)',url:'https://rcin.org.pl/dlibra/publication/41588/edition/29977'});
 if(year===1939){
  sources.push({label:'Президентская библиотека: территориальные изменения 1939',url:'https://www.prlib.ru/history/619685'});
  return {title:'Польша и СССР: переходный 1939 год',description:'После Рижского мира восточная граница Польши отличалась от послевоенной. В сентябре 1939 года началась война, затем осенью западные земли Украины и Белоруссии были включены в СССР. Нельзя считать весь 1939 год единообразным по политической принадлежности; карты 1931 и 1934 годов не устанавливают границу после сентябрьских событий.',sources};
 }
 return {title:'Советско-польская граница после Рижского мира',description:'Западные земли Белоруссии и Украины находились по польскую сторону границы после договора 1921 года. В исходной версии Cliopatria 0.2.1 контрольные точки Глубокого, Дисны, Докшиц и Острога попадают в советский контур, а Турова — в польский. Отдельно датированные GIS 1931 и 1934 годов подтверждают расхождения. Точная линия требует проверки на каждый период; контур 1934 года не переносится автоматически на другие годы.',sources};
}
