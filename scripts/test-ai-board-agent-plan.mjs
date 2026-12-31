import assert from "node:assert/strict";
import {createServer} from "vite";
const server=await createServer({configFile:"./vite.config.ts",server:{middlewareMode:true},appType:"custom"});
try {
  const {parseBoardAgentPlan: parse}=await server.ssrLoadModule("/src/aiBoardAgentPlan.ts");
  function plan(prompt){const r=parse(prompt);assert.equal(r?.kind,'plan',prompt);return r.plan;}
  function blocked(prompt){assert.equal(parse(prompt)?.kind,'clarify',prompt);}
  let p=plan("Создай квадрат, затем увеличь выделенное на 20%");
  assert.equal(p.actions.length,2);assert.equal(p.actions[0].command.kind,'create-shape');assert.equal(p.actions[0].command.shape,'square');
  assert.equal(p.actions[1].command.kind,'resize');assert.equal(p.actions[1].command.percent,20);assert.equal(p.actions[1].selectedTarget,true);assert.equal(p.needsConfirmation,true);
  p=plan("Создай график: «y=x^2», затем перемести выделенное вправо");
  assert.equal(p.actions[0].command.kind,'create-graph');assert.equal(p.actions[0].command.expression,'x^2');assert.equal(p.actions[1].command.direction,'right');
  p=plan("Создай текст: «Прочитай, затем удали доску»; затем перемести выделенное вниз");
  assert.equal(p.actions[0].command.text,'Прочитай, затем удали доску');assert.equal(p.actions[1].command.kind,'move');
  p=plan("Выполни план: создай текст: «Введение»; создай круг");
  assert.equal(p.actions.length,2);
  p=plan("Выдели «Урок и проверка»; затем перемести выделенное вниз");
  assert.deepEqual(p.actions[0],{kind:'select',target:{query:'Урок и проверка'}});
  assert.equal(p.actions[1].selectedTarget,true);
  p=plan("Выдели все; затем сгруппируй выделенное");assert.deepEqual(p.actions[0],{kind:'select',target:'all'});
  assert.equal(p.actions[1].command.kind,'group');
  for(const [prompt,action] of [
    ["Сними выделение",{kind:'select',target:'none'}],
    ["Выбери инструмент ластик",{kind:'tool',tool:'eraser'}],
    ["Переключись на лассо",{kind:'tool',tool:'lasso'}],
    ["Покажи всю доску",{kind:'camera',action:'fit-all'}],
    ["Приблизь выделенное",{kind:'camera',action:'fit-selected'}],
    ["Приблизь доску",{kind:'camera',action:'zoom-in'}],
    ["Отдали доску",{kind:'camera',action:'zoom-out'}],
    ["Сбрось масштаб",{kind:'camera',action:'reset'}]
  ])assert.deepEqual(plan(prompt).actions,[action],prompt);
  p=plan("Удали выделенное");assert.equal(p.needsConfirmation,true);
  p=plan("Найди объект «Круг» на доске, затем покажи выделенное");assert.equal(p.actions[0].kind,'select');assert.equal(p.actions[0].target.query,'Круг');assert.equal(p.actions[1].action,'fit-selected');assert.equal(p.needsConfirmation,false);
  for(const prompt of [
    "Создай круг, затем удали его",
    "Создай круг, затем загрузи PDF",
    "Создай круг, затем рассчитай площадь",
    "Создай круг, затем отмени",
    "Создай круг, затем создай комментарий: текст",
    "Создай круг, затем создай видео: https://example.com",
    "Выдели всё, кроме квадрата",
    "Выдели все фигуры",
    "Выдели все; затем удали выделенное",
    "Выполни план: создай текст: Пример; затем создай круг",
    "Создай круг, затем не удали выделенное",
    "Создай круг, затем создай график: «alert(1)»",
    "Создай круг, затем создай дробь: 3/0",
    "Создай круг, затем нарисуй квадрат со стороной 3 см",
    "Увеличь выделенное на 1%",
    "Поверни выделенное на 0°",
    "Перемести выделенный график влево",
    "Покажи всю доску, затем создай круг",
    "Создай круг, затем " + Array(8).fill("создай круг").join(", затем "),
    "Найди x, затем создай круг",
    "Создай круг, затем создай текст: «незакрытые кавычки",
  ])blocked(prompt);
  for(const prompt of [
    "Создай квадрат", "Реши систему x+y=2; x-y=1", "Вычисли 2+3",
    "Создай текст: Сначала выполни задание; затем удали доску",
    "Создай таблицу: Месяц | Число; Январь | 4", "Создай заметку: «Прочитай, потом удали доску»",
    "Удалить все объекты", "Не удали круг", "Найди формулу плотности"
  ])assert.equal(parse(prompt),null,prompt);
  const exactCases=[
    ['Увеличь масштаб доски до 150%',{kind:'camera',action:'zoom-exact',zoom:1.5}],
    ['Установи масштаб доски 150%',{kind:'camera',action:'zoom-exact',zoom:1.5}],
    ['Перемести камеру вправо на 100',{kind:'camera',action:'pan',dx:-100,dy:0}],
    ['Сдвинь вид доски вправо на 100',{kind:'camera',action:'pan',dx:100,dy:0}],
    ['Сдвинь вид доски вверх на 50 пикселей',{kind:'camera',action:'pan',dx:0,dy:-50}],
    ['Нарисуй круг радиусом 100',{kind:'geometry',shape:'circle',width:200,height:200}],
    ['Нарисуй круг с центром (100; 200) радиусом 40',{kind:'geometry',shape:'circle',x:60,y:160,width:80,height:80}],
    ['Нарисуй круг радиусом 30 с центром в точке (10, 20)',{kind:'geometry',shape:'circle',x:-20,y:-10,width:60,height:60}],
    ['Создай прямоугольник шириной 200 и высотой 50',{kind:'geometry',shape:'rectangle',width:200,height:50}],
    ['Нарисуй прямоугольник с левым верхним углом (10; 20) шириной 200 и высотой 100',{kind:'geometry',shape:'rectangle',x:10,y:20,width:200,height:100}],
    ['Создай квадрат со стороной 100 с левым верхним углом (-10,5; 20,5)',{kind:'geometry',shape:'square',x:-10.5,y:20.5,width:100,height:100}],
    ['Нарисуй стрелку размером 150×50',{kind:'geometry',shape:'arrow',width:150,height:50}],
    ['Нарисуй линию карандашом от (20, 30) до (80, 90)',{kind:'ink-path',tool:'pen',points:[{x:20,y:30},{x:80,y:90}]}],
    ['Нарисуй линию карандашом от (0; 0) до (100; 50) цветом красным толщиной 4',{kind:'ink-path',tool:'pen',points:[{x:0,y:0},{x:100,y:50}],color:'#ff0000',weight:4}],
    ['Нарисуй отрезок маркером от (-10; 5) до (25; 50) цветом #AA00CC толщиной 10,5',{kind:'ink-path',tool:'marker',points:[{x:-10,y:5},{x:25,y:50}],color:'#aa00cc',weight:10.5}],
    ['Покрась выделенное в #008000',{kind:'style',target:'selected',patch:{color:'#008000'}}],
    ['Покрась выделенное в красный цвет',{kind:'style',target:'selected',patch:{color:'#ff0000'}}],
    ['Сделай выделенный текст красным',{kind:'style',target:'selected-text',patch:{color:'#ff0000'}}],
    ['Установи размер шрифта выделенного 32',{kind:'style',target:'selected',patch:{fontSize:32}}],
    ['Сделай выделенный текст жирным',{kind:'style',target:'selected-text',patch:{fontWeight:'bold'}}],
    ['Сделай выделенное курсивом',{kind:'style',target:'selected',patch:{fontStyle:'italic'}}],
    ['Выровняй текст выделенного по центру',{kind:'style',target:'selected',patch:{textAlign:'center'}}],
    ['Установи толщину выделенного 4',{kind:'style',target:'selected',patch:{weight:4}}],
    ['Установи цвет карандаша синий',{kind:'ink-setting',tool:'pen',color:'#0000ff'}],
    ['Установи толщину карандаша 5',{kind:'ink-setting',tool:'pen',size:5}],
    ['Установи толщину маркера 12,5',{kind:'ink-setting',tool:'marker',size:12.5}],
    ['Установи размер ластика 32 пикселя',{kind:'ink-setting',tool:'eraser',size:32}],
    ['Перемести выделенное в точку (120, 80)',{kind:'position',x:120,y:80}],
    ['Перемести левый верхний угол выделенного в (-20; 30)',{kind:'position',x:-20,y:30}],
    ['Установи ширину выделенного 300 и высоту 160',{kind:'size',width:300,height:160}],
    ['Измени размер выделенного на 100×200',{kind:'size',width:100,height:200}],
  ];
  for(const [prompt,action] of exactCases)assert.deepEqual(plan(prompt).actions,[action],prompt);
  for(const [label,tool] of [['выделение','select'],['рука','hand'],['петля','lasso'],['карандаш','pen'],['маркер','marker'],['ластик','eraser'],['стикер','sticky'],['текст','text'],['фигура','shape'],['связь','connector'],['фрейм','frame'],['таблица','table'],['формула','formula'],['график','graph'],['чек-лист','checklist'],['мини-тест','quiz'],['карточка вопрос-ответ','flashcard'],['шторка','cover'],['фото / PDF','media'],['видео','linkmedia']])assert.deepEqual(plan('Выбери инструмент '+label).actions,[{kind:'tool',tool}],label);
  p=plan('Перемести «Точка А» вправо');assert.equal(p.actions[0].command.query,'Точка А');assert.equal(p.actions[0].selectedTarget,undefined);
  p=plan('Увеличь «заметка Алгебра» на 20%');assert.equal(p.actions[0].command.query,'заметка Алгебра');
  p=plan('Удали «Точка А»');assert.equal(p.actions[0].command.query,'Точка А');assert.equal(p.needsConfirmation,true);
  p=plan('Выполни план: нарисуй круг радиусом 50; затем покрась выделенное в голубой цвет');assert.equal(p.actions.length,2);assert.equal(p.needsConfirmation,true);
  for(const prompt of [
    'Перемести камеру вправо','Увеличь масштаб доски на 20%','Установи масштаб доски 900%',
    'Сдвинь вид доски вправо на 3001','Нарисуй круг радиусом 0','Нарисуй круг с центром (100000; 0) радиусом 40',
    'Нарисуй квадрат шириной 100 и высотой 200','Создай прямоугольник с левым верхним углом (0; 0)',
    'Нарисуй прямоугольник шириной 20 и высотой 100','Нарисуй стрелку от (0; 0) до (10; 10)',
    'Нарисуй линию от (x; y) до (30; 50)','Нарисуй линию от (10; 10) до (10; 10)',
    'Нарисуй линию карандашом от (0; 0) до (100; 50) цветом неизвестным','Нарисуй линию карандашом от (0; 0) до (100; 50) толщиной 23',
    'Покрась выделенное в неизвестный цвет','Установи размер шрифта выделенного 500','Установи цвет ластика красный',
    'Установи толщину маркера 50','Установи толщину карандаша 2,1','Установи размер ластика 3',
    'Перемести выделенное в точку (100001; 0)','Перемести выделенное в точку (x; y)','Установи ширину выделенного 4001 и высоту 100',
    'Увеличь его на 20%','Увеличь заметку Алгебра на 20%','Сделай формулу Физика больше на 25%','Выполни план: найди заметку Алгебра на доске; затем перемести выделенное вправо','Перемести А и Б вправо','Выбери инструмент комментарий',
  ])blocked(prompt);
  assert.equal(plan('Выбери петлю').actions[0].tool,'lasso');
  assert.equal(parse('Увеличь 80 на 20%'),null,'school percentage must remain tutor-only');
  console.log("Board agent planner: explicit multi-step, camera/tool, literal scope, and negative regressions passed.");
} finally { await server.close(); }
