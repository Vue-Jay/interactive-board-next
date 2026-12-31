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
  for(const prompt of ['Увеличь масштаб доски до 150%','Перемести камеру вправо','Нарисуй круг радиусом 100','Создай прямоугольник шириной 200 и высотой 50','Установи масштаб доски 150%'])blocked(prompt);
  assert.equal(plan('Выбери петлю').actions[0].tool,'lasso');
  console.log("Board agent planner: explicit multi-step, camera/tool, literal scope, and negative regressions passed.");
} finally { await server.close(); }
