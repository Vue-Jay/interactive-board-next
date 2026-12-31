import type { TutorSolution } from './aiBoardTutorTypes';

// A finite curriculum of school formula relations. Every supplied quantity must
// be consumed by one relation and carry a recognized, dimension-correct unit.
// This is not a general natural-language parser or chemistry simulator.
type Quantity = { name: string; symbol: string; aliases: string[]; unit: string; units: Record<string, number>; positive?: boolean };
const q = (name: string, symbol: string, aliases: string[], unit: string, units: Record<string, number>, positive = false): Quantity => ({ name, symbol, aliases, unit, units, positive });
const distance = q('путь', 's', ['путь', 'расстояние', 'пройденный путь'], 'м', {'м':1,'км':1000,'см':.01,'мм':.001,'метр':1,'метра':1,'метров':1,'километр':1000,'километра':1000,'километров':1000});
const time = q('время', 't', ['время', 'длительность'], 'с', {'с':1,'сек':1,'секунду':1,'секунды':1,'секунд':1,'мин':60,'минуту':60,'минуты':60,'минут':60,'ч':3600,'час':3600,'часа':3600,'часов':3600}, true);
const speed = q('скорость', 'v', ['скорость'], 'м/с', {'м/с':1,'км/ч':1/3.6,'см/с':.01});
const mass = q('масса', 'm', ['масса', 'массу'], 'кг', {'кг':1,'г':.001,'мг':.000001,'т':1000}, true);
const volume = q('объём', 'V', ['объем','объёма','объема','объём'], 'м³', {'м³':1,'см³':.000001,'дм³':.001,'л':.001,'мл':.000001}, true);
const density = q('плотность','ρ',['плотность'],'кг/м³',{'кг/м³':1,'г/см³':1000,'г/мл':1000},true);
const acceleration = q('ускорение','a',['ускорение'],'м/с²',{'м/с²':1,'см/с²':.01});
const force = q('сила','F',['сила','силу','равнодействующая','равнодействующую'],'Н',{'Н':1,'кН':1000,'мН':.001,'МН':1000000});
const voltage = q('напряжение','U',['напряжение'],'В',{'В':1,'мВ':.001,'кВ':1000});
const current = q('сила тока','I',['сила тока','силу тока','ток'],'А',{'А':1,'мА':.001});
const resistance = q('сопротивление','R',['сопротивление'],'Ом',{'Ом':1,'кОм':1000,'МОм':1000000},true);
const work = q('работа','A',['работа','работу','механическая работа','механическую работу'],'Дж',{'Дж':1,'кДж':1000,'мДж':.001,'МДж':1000000});
const power = q('мощность','P',['мощность'],'Вт',{'Вт':1,'кВт':1000,'мВт':.001,'МВт':1000000});
const pressure = q('давление','p',['давление'],'Па',{'Па':1,'кПа':1000,'МПа':1000000});
const area = q('площадь','S',['площадь','площадь опоры'],'м²',{'м²':1,'см²':.0001,'мм²':.000001},true);
const amount = q('количество вещества','n',['количество вещества'],'моль',{'моль':1,'ммоль':.001});
const chemMass = q('масса','m',['масса','массу','масса вещества','массу вещества'],'г',{'г':1,'кг':1000,'мг':.001},true);
const molarMass = q('молярная масса','M',['молярная масса','молярную массу'],'г/моль',{'г/моль':1,'кг/моль':1000},true);

type Relation = { subject: TutorSolution['subject']; title: string; law: string; product: Quantity; factors: [Quantity, Quantity] };
const relations: Relation[] = [
  {subject:'Физика',title:'Равномерное движение',law:'Пройденный путь равен произведению средней путевой скорости на время. При равномерном движении средняя и постоянная скорость совпадают.',product:distance,factors:[speed,time]},
  {subject:'Физика',title:'Плотность вещества',law:'Масса однородного тела равна произведению плотности на объём.',product:mass,factors:[density,volume]},
  {subject:'Физика',title:'Второй закон Ньютона',law:'Модуль равнодействующей сил равен произведению массы тела на модуль ускорения.',product:force,factors:[mass,acceleration]},
  {subject:'Физика',title:'Закон Ома',law:'Для омического участка цепи напряжение равно произведению силы тока и сопротивления.',product:voltage,factors:[current,resistance]},
  {subject:'Физика',title:'Работа и средняя мощность',law:'Работа равна произведению средней мощности и времени.',product:work,factors:[power,time]},
  {subject:'Физика',title:'Электрическая мощность',law:'Для цепи постоянного тока мощность равна произведению напряжения и силы тока.',product:power,factors:[voltage,current]},
  {subject:'Физика',title:'Давление',law:'Сила, действующая перпендикулярно поверхности, равна произведению среднего давления на площадь.',product:force,factors:[pressure,area]},
  {subject:'Химия',title:'Количество вещества',law:'Масса вещества равна произведению количества вещества и молярной массы.',product:chemMass,factors:[amount,molarMass]},
];

function numberText(value: number): string {
  return String(Number(value.toPrecision(10))).replace('.', ',');
}
function approximate(value: number): string {
  // Treat binary round-off (e.g. 0.1 × 10) separately from visible rounding.
  const rounded = Number(value.toPrecision(10));
  return Math.abs(value-rounded)<=Math.abs(value)*1e-14 ? '=' : '≈';
}
const canonicalUnit = (unit: string) => unit.replace(/\^2/g, '²').replace(/\^3/g, '³');
type Reading = { value: number; source: number; unit: string };
function reading(raw: string, spec: Quantity): Reading | null {
  const match = raw.match(/^([0-9]{1,9}(?:[.,][0-9]{1,8})?)\s*([^\s\d][^\s]*)$/u);
  if (!match) return null;
  const source = Number(match[1].replace(',', '.'));
  const unit = canonicalUnit(match[2]);
  if (!Object.hasOwn(spec.units, unit)) return null;
  const value = source * spec.units[unit];
  if (!Number.isFinite(value) || value > 1e12 || (value !== 0 && value < 1e-12) || value < 0 || (spec.positive && value === 0)) return null;
  return {value, source, unit:match[2]};
}
function solveRelation(prompt: string): TutorSolution | null {
  // Exactly one requested quantity and exactly two labelled given quantities.
  const question = prompt.match(/^(?:найди|найдите|вычисли|вычислите|определи|определите)\s+([^:,?]+?)(?::\s*|,\s*если\s+)(.+)$/iu);
  if (!question) return null;
  const targetText = question[1].trim();
  const given = question[2].split(/,\s+|;\s*|\s+и\s+/u);
  if (given.length !== 2) return null;
  const fields = given.map(field => field.match(/^([а-яё\s]+?)\s*(?:=\s*)?([0-9].*)$/iu));
  if (!fields[0] || !fields[1]) return null;
  const alias = (quantity: Quantity, word: string) => quantity.aliases.some(a => a.replace(/ё/g,'е') === word.trim().toLowerCase().replace(/ё/g,'е'));
  const answers: TutorSolution[] = [];
  for (const {subject,title,law,product,factors} of relations) {
    const quantities = [product, ...factors];
    const target = quantities.find(spec => alias(spec,targetText));
    if (!target) continue;
    const provided = new Map<Quantity,Reading>();
    for (const field of fields) {
      if (!field) continue;
      const spec = quantities.find(entry => alias(entry,field[1]));
      if (!spec || spec === target || provided.has(spec)) break;
      const v = reading(field[2],spec);
      if (!v) break;
      provided.set(spec,v);
    }
    if (provided.size !== 2) continue;
    const left = target === product ? factors[0] : product;
    const right = target === product || target === factors[0] ? factors[1] : factors[0];
    const a=provided.get(left), b=provided.get(right);
    if (!a || !b || (target !== product && b.value === 0)) continue;
    const multiply = target === product;
    const value = multiply ? a.value * b.value : a.value / b.value;
    if (!Number.isFinite(value) || value > 1e12 || (value !== 0 && value < 1e-12) || (target.positive && value === 0)) continue;
    const op = multiply ? '·' : '/';
    const steps = [{text:`${product.symbol} = ${factors[0].symbol} · ${factors[1].symbol}`,why:law}];
    for (const [spec,r] of provided) {
      if (r.unit.toLowerCase() !== spec.unit.toLowerCase() || r.source !== r.value) {
        steps.push({text:`${spec.symbol}: ${numberText(r.source)} ${r.unit} ${approximate(r.value)} ${numberText(r.value)} ${spec.unit}`,why:'Приводим известную величину к согласованным единицам формулы.'});
      }
    }
    if (!multiply) steps.push({text:`${target.symbol} = ${left.symbol} / ${right.symbol}`,why:'Выражаем искомую величину, разделив обе части уравнения на известный ненулевой множитель.'});
    steps.push({text:`${target.symbol} = ${numberText(a.value)} ${left.unit} ${op} (${numberText(b.value)} ${right.unit}) ${approximate(value)} ${numberText(value)} ${target.unit}`,why:'Подставляем значения и выполняем действие. Единицы результата согласованы с формулой.'});
    answers.push({subject,title,steps,answer:`${target.symbol} ${approximate(value)} ${numberText(value)} ${target.unit}`});
  }
  return answers.length === 1 ? answers[0] : null;
}

// Only these standard symbolic classroom equations are accepted. No suggested
// reactants/products, experimental method, conditions, quantities or synthesis.
type Species = [formula: string, coefficient: number, atoms: Record<string,number>];
type Equation = [Species[],Species[]];
const equations: Equation[] = [
  [[['NaOH',1,{Na:1,O:1,H:1}],['HCl',1,{H:1,Cl:1}]],[['NaCl',1,{Na:1,Cl:1}],['H2O',1,{H:2,O:1}]]],
  [[['Ca(OH)2',1,{Ca:1,O:2,H:2}],['HCl',2,{H:1,Cl:1}]],[['CaCl2',1,{Ca:1,Cl:2}],['H2O',2,{H:2,O:1}]]],
  [[['CaCO3',1,{Ca:1,C:1,O:3}],['HCl',2,{H:1,Cl:1}]],[['CaCl2',1,{Ca:1,Cl:2}],['CO2',1,{C:1,O:2}],['H2O',1,{H:2,O:1}]]],
  [[['Na2CO3',1,{Na:2,C:1,O:3}],['CaCl2',1,{Ca:1,Cl:2}]],[['CaCO3',1,{Ca:1,C:1,O:3}],['NaCl',2,{Na:1,Cl:1}]]],
  [[['KOH',1,{K:1,O:1,H:1}],['HCl',1,{H:1,Cl:1}]],[['KCl',1,{K:1,Cl:1}],['H2O',1,{H:2,O:1}]]],
  [[['Mg(OH)2',1,{Mg:1,O:2,H:2}],['HCl',2,{H:1,Cl:1}]],[['MgCl2',1,{Mg:1,Cl:2}],['H2O',2,{H:2,O:1}]]],
  [[['Ca(OH)2',1,{Ca:1,O:2,H:2}],['CO2',1,{C:1,O:2}]],[['CaCO3',1,{Ca:1,C:1,O:3}],['H2O',1,{H:2,O:1}]]],
  [[['Na2CO3',1,{Na:2,C:1,O:3}],['HCl',2,{H:1,Cl:1}]],[['NaCl',2,{Na:1,Cl:1}],['CO2',1,{C:1,O:2}],['H2O',1,{H:2,O:1}]]],
  [[['NaHCO3',1,{Na:1,H:1,C:1,O:3}],['CH3COOH',1,{C:2,H:4,O:2}]],[['CH3COONa',1,{C:2,H:3,O:2,Na:1}],['CO2',1,{C:1,O:2}],['H2O',1,{H:2,O:1}]]],
  [[['CaCl2',1,{Ca:1,Cl:2}],['K2CO3',1,{K:2,C:1,O:3}]],[['CaCO3',1,{Ca:1,C:1,O:3}],['KCl',2,{K:1,Cl:1}]]],
];
const subscript = '₀₁₂₃₄₅₆₇₈₉';
function total(species: Species[], atom: string) { return species.reduce((sum,[,n,atoms]) => sum+n*(atoms[atom] || 0),0); }
function solveEquation(prompt: string): TutorSolution | null {
  const raw = prompt.replace(/^(?:уравняй|уравняйте|расставь коэффициенты|расставьте коэффициенты)\s*:?[\t ]+/iu,'');
  const [lhs,rhs,...extra] = raw.replace(/[₀-₉]/gu,c=>String(subscript.indexOf(c))).split(/\s*(?:→|->|=)\s*/u);
  if (!lhs || !rhs || extra.length) return null;
  const sides = [lhs,rhs].map(side=>side.split(/\s*\+\s*/u));
  if (sides.some(side=>side.some(f=>!f || !/^[A-Za-z0-9()]+$/u.test(f)) || new Set(side).size!==side.length)) return null;
  for (const equation of equations) {
    if (!equation.every((side,i)=>side.length===sides[i].length && side.every(([formula])=>sides[i].includes(formula)))) continue;
    const atoms = [...new Set(equation.flatMap(side=>side.flatMap(([, , a])=>Object.keys(a))))];
    if (!atoms.every(a=>total(equation[0],a)===total(equation[1],a))) return null;
    const formatted = equation.map((side,i)=>sides[i].map(formula=>{const species=side.find(s=>s[0]===formula)!;return `${species[1]===1?'':species[1]}${formula}`;}).join(' + ')).join(' → ');
    return {subject:'Химия',title:'Баланс атомов в уравнении реакции',steps:[
      {text:'Сохраняем химические формулы без изменения индексов.',why:'По закону сохранения массы число атомов каждого элемента должно совпадать по обе стороны уравнения.'},
      {text:formatted,why:'Используем минимальные целые коэффициенты для указанного школьного уравнения; единицы перед формулами не пишем.'},
      ...atoms.map(atom=>({text:`${atom}: ${total(equation[0],atom)} = ${total(equation[1],atom)}`,why:'Проверяем число атомов слева и справа с учётом коэффициентов.'})),
    ],answer:formatted};
  }
  return null;
}

// Explicit natural-language variants used by the local exercise bank. Captures
// are still validated by the same labelled/unit-aware parser, not guessed.
function rewriteWordProblem(prompt: string): string {
  const patterns: [RegExp, string][] = [
    [/^(?:Автомобиль|поезд|велосипедист|пешеход|тело) (?:ехал|ш[её]л|двигался|двигалось) (?:равномерно )?(?:со скоростью )?(.+?) в течение (.+?)\. Какой путь (?:он|оно) прош[её]л(?:о)?$/iu, 'Найди путь: скорость $1; время $2'],
    [/^(?:Автомобиль|поезд|велосипедист|пешеход|тело) (?:проехал|прош[её]л|прошло) (.+?) за (.+?)\. (?:Какова (?:его )?(?:средняя )?скорость|Найди(?:те)? (?:среднюю )?скорость)$/iu, 'Найди скорость: путь $1; время $2'],
    [/^За какое время (?:автомобиль|поезд|велосипедист|пешеход|тело) (?:проедет|пройд[её]т) (.+?),? (?:двигаясь )?(?:равномерно )?со скоростью (.+?)$/iu, 'Найди время: путь $1; скорость $2'],
    [/^Каков[ао]? (?:средняя )?скорость (?:автомобиля|поезда|пешехода|велосипедиста), если он (?:проехал|прош[её]л) (.+?) за (.+?)$/iu, 'Найди скорость: путь $1; время $2'],
    [/^Масса тела (?:равна )?(.+?), (?:а )?его объ[её]м (?:равен )?(.+?)\. Какова (?:его )?плотность$/iu, 'Найди плотность: масса $1; объём $2'],
    [/^Тело массой (.+?) имеет ускорение (.+?)\. (?:Какая равнодействующая сила действует на тело|Какова равнодействующая сил(?:а)?)$/iu, 'Найди силу: масса $1; ускорение $2'],
    [/^Через резистор сопротивлением (.+?) теч[её]т ток (.+?)\. Каково напряжение на резисторе$/iu, 'Найди напряжение: сопротивление $1; сила тока $2'],
    [/^Напряжение на резисторе (.+?), его сопротивление (.+?)\. Какова сила тока$/iu, 'Найди силу тока: напряжение $1; сопротивление $2'],
    [/^За (.+?) совершена работа (.+?)\. Какова средняя мощность$/iu, 'Найди мощность: время $1; работа $2'],
    [/^Прибор мощностью (.+?) работает в течение (.+?)\. Какую работу он совершит$/iu, 'Найди работу: мощность $1; время $2'],

    [/^Тело движется равномерно со скоростью (.+?) в течение (.+?)\. Найди путь и укажи используемую формулу$/iu, 'Найди путь: скорость $1; время $2'],
    [/^На тело массой (.+?) действует постоянная сила, сообщающая ускорение (.+?)\. Найди равнодействующую силу$/iu, 'Найди силу: масса $1; ускорение $2'],
    [/^На участке проводника напряжение (.+?), сила тока (.+?)\. Найди сопротивление$/iu, 'Найди сопротивление: напряжение $1; сила тока $2'],
    [/^К резистору сопротивлением (.+?) приложено напряжение (.+?)\. Найди силу тока и запиши закон Ома для расч[её]та$/iu, 'Найди силу тока: сопротивление $1; напряжение $2'],
    [/^При напряжении (.+?) сила тока в проводнике равна (.+?)\. Найди сопротивление проводника$/iu, 'Найди сопротивление: напряжение $1; сила тока $2'],
    [/^По закону Ома для участка цепи сопротивление равно (.+?), сила тока [—–-] (.+?)\. Найди напряжение и запиши формулу$/iu, 'Найди напряжение: сопротивление $1; сила тока $2'],
    [/^Сила (.+?) равномерно распределена по площади (.+?)\. Найди давление на поверхность$/iu, 'Найди давление: сила $1; площадь $2'],
    [/^Плотность вещества равна (.+?), объ[её]м тела [—–-] (.+?)\. Найди массу тела$/iu, 'Найди массу: плотность $1; объём $2'],
    [/^Масса однородного тела (.+?), а его плотность (.+?)\. Найди объ[её]м тела$/iu, 'Найди объём: масса $1; плотность $2'],
    [/^Тело имеет массу (.+?) и объ[её]м (.+?)\. Найди плотность вещества$/iu, 'Найди плотность: масса $1; объём $2'],
  ];
  for (const [pattern,replacement] of patterns) {
    if (pattern.test(prompt)) return prompt.replace(pattern,replacement);
  }
  return prompt;
}

function solveSaltFraction(prompt: string): TutorSolution | null {
  const match=prompt.match(/^В (.+?) воды растворили (.+?) соли\. Найди массовую долю соли в растворе в процентах$/iu);
  if (!match) return null;
  const water=reading(match[1],chemMass), salt=reading(match[2],chemMass);
  if (!water || !salt) return null;
  const totalMass=water.value+salt.value;
  const percent=100*salt.value/totalMass;
  return {subject:'Химия', title:'Массовая доля соли',steps:[
    {text:`m(воды) = ${numberText(water.value)} г; m(соли) = ${numberText(salt.value)} г`,why:'Выражаем обе массы в граммах.'},
    {text:`m(раствора) = ${numberText(water.value)} + ${numberText(salt.value)} ${approximate(totalMass)} ${numberText(totalMass)} г`,why:'Масса раствора равна сумме масс воды и полностью растворённой соли.'},
    {text:`ω = ${numberText(salt.value)} / ${numberText(totalMass)} · 100% ${approximate(percent)} ${numberText(percent)}%`,why:'Разделим массу растворённой соли на массу всего раствора и выразим долю в процентах.'},
  ],answer:`ω ${approximate(percent)} ${numberText(percent)}%`};
}

// Rounded relative atomic masses used in school exercises. This table is a
// deliberately closed classroom reference, not an exhaustive chemical database.
// We expose the entries in every answer rather than implying exact isotope masses.
const schoolAtomicMasses: Readonly<Record<string, number>> = {
  H:1, C:12, N:14, O:16, Na:23, Mg:24, Al:27, Si:28, P:31, S:32,
  Cl:35.5, K:39, Ca:40, Fe:56, Cu:64, Zn:65,
};
const schoolFormulas = new Set([
  'H2O','CO2','NaCl','CaCO3','MgO','KCl','O2','N2','C6H12O6','C12H22O11',
  'CaO','NaHCO3','Na2CO3','Na2SO4','CaSO4','MgSO4','Mg(OH)2','Ca(OH)2',
  'Al(OH)3','CaCl2','MgCl2','Al2O3','Fe2O3','FeO','SiO2','CuO','ZnO','Ca3(PO4)2',
]);
function formulaMass(raw: string): { formula:string; mass:number; summands:string; reference:string } | null {
  const formula=raw.replace(/[₀-₉]/gu,c=>String(subscript.indexOf(c)));
  if (!schoolFormulas.has(formula)) return null;
  const counts=new Map<string,number>();
  const accumulate=(fragment:string,multiplier:number): boolean=>{
    const token=/([A-Z][a-z]?)([1-9][0-9]?)?/gy;
    let position=0;
    while(position<fragment.length){
      token.lastIndex=position;
      const part=token.exec(fragment);
      if(!part||!Object.hasOwn(schoolAtomicMasses,part[1]))return false;
      const count=Number(part[2]||1)*multiplier;
      counts.set(part[1],(counts.get(part[1])??0)+count);
      position=token.lastIndex;
    }
    return true;
  };
  const group=/\(([A-Za-z0-9]+)\)([1-9][0-9]?)/g;
  let pos=0;
  for(const match of formula.matchAll(group)){
    if(!accumulate(formula.slice(pos,match.index),1)||!accumulate(match[1],Number(match[2])))return null;
    pos=match.index+match[0].length;
  }
  if(!accumulate(formula.slice(pos),1)||!counts.size)return null;
  const entries=[...counts];
  return {formula,mass:entries.reduce((sum,[element,count])=>sum+count*schoolAtomicMasses[element],0),
    summands:entries.map(([e,n])=>`${n}·${numberText(schoolAtomicMasses[e])}`).join(' + '),
    reference:entries.map(([e])=>`Aᵣ(${e}) = ${numberText(schoolAtomicMasses[e])}`).join('; ')};
}
function solveFormulaMass(prompt:string): TutorSolution|null {
  const molar=prompt.match(/^(?:найди|найдите|вычисли|вычислите|определи|определите) молярную массу (?:вещества )?([A-Za-z0-9₀-₉()]+)$/iu);
  const massForAmount=prompt.match(/^(?:найди|найдите|вычисли|вычислите|определи|определите) массу (.+?) ([A-Za-z0-9₀-₉()]+)$/iu);
  if(!molar&&!massForAmount)return null;
  const substance=formulaMass(molar?.[1]??massForAmount![2]);
  if(!substance)return null;
  const {formula,mass:referenceMass,summands,reference}=substance;
  const steps=[{text:reference,why:'Используем округлённые относительные атомные массы из школьной таблицы. Индексы и скобки в формуле задают число атомов каждого элемента.'},
    {text:`M(${formula}) = ${summands} ≈ ${numberText(referenceMass)} г/моль`,why:'Складываем произведения относительной атомной массы на число атомов каждого элемента.'}];
  if(molar)return {subject:'Химия',title:'Молярная масса',steps,answer:`M(${formula}) ≈ ${numberText(referenceMass)} г/моль`};
  const n=reading(massForAmount![1],amount);
  if(!n)return null;
  const result=n.value*referenceMass;
  if(!Number.isFinite(result)||result>1e12||(result!==0&&result<1e-12))return null;
  steps.push({text:`m = n · M = ${numberText(n.value)} моль · ${numberText(referenceMass)} г/моль ≈ ${numberText(result)} г`,why:'Количество вещества в молях умножаем на вычисленную молярную массу.'});
  return {subject:'Химия',title:'Масса вещества по формуле',steps,answer:`m ≈ ${numberText(result)} г`};
}
const gasVolume=q('объём газа','V',['объём газа'],'л',{'л':1,'дм³':1,'м³':1000,'мл':.001});
function solveNormalGas(prompt:string): TutorSolution|null {
  // In the customary Russian school convention, н.у. means 0 °C, 101.325 kPa,
  // not ambient conditions or the alternative 100 kPa convention.
  const conditions='(?:н\\.\\s*у\\.?|нормальных условиях|0 ?°[CС] и 101[,.]325 кПа)';
  const subject='(?:газа|азота|кислорода|углекислого газа|гелия|аргона)';
  const patterns:[RegExp,boolean][]=[
    [new RegExp(`^(?:Какой объ[её]м (?:занимает|занимают|займ[её]т|займут)|Найди(?:те)? объ[её]м) (.+?) ${subject} при ${conditions}$`,'iu'),true],
    [new RegExp(`^(?:Найди(?:те)? количество вещества ${subject} объ[её]мом|Каково количество вещества ${subject} объ[её]мом) (.+?) при ${conditions}$`,'iu'),false],
  ];
  for(const [pattern,multiply] of patterns){
    const match=prompt.match(pattern);if(!match)continue;
    const given=reading(match[1],multiply?amount:gasVolume);
    if(!given)return null;
    const result=multiply?22.4*given.value:given.value/22.4;
    if(!Number.isFinite(result)||result>1e12||(result!==0&&result<1e-12))return null;
    const symbol=multiply?'V':'n',unit=multiply?'л':'моль';
    const steps=[{text:'Vₘ ≈ 22,4 л/моль (0 °C, 101,325 кПа)',why:'При указанных нормальных условиях используем округлённый молярный объём идеального газа. Для реальных газов это приближение.'},
      {text:`${symbol} = ${multiply?'n · Vₘ':'V / Vₘ'} ≈ ${numberText(given.value)} ${multiply?'моль · 22,4 л/моль':'л / (22,4 л/моль)'} ≈ ${numberText(result)} ${unit}`,why:'Подставляем количество вещества в молях или объём в литрах и выполняем действие.'}];
    return {subject:'Химия',title:'Молярный объём газа при нормальных условиях',steps,answer:`${symbol} ≈ ${numberText(result)} ${unit}`};
  }
  return null;
}

const gravity=q('ускорение свободного падения','g',['g'],'м/с²',{'м/с²':1,'Н/кг':1},true);
const specificHeat=q('удельная теплоёмкость','c',[],'Дж/(кг·°C)',{
  'Дж/(кг·°C)':1,'Дж/(кг·°С)':1,'Дж/(кг·К)':1,'кДж/(кг·°C)':1000,'кДж/(кг·°С)':1000,'кДж/(кг·К)':1000,
},true);
const temperatureChange=q('изменение температуры','ΔT',[],'°C',{'°C':1,'°С':1,'К':1});
const displacedVolume=q('объём вытесненной жидкости','V',[],'м³',volume.units);
const initialSpeed=q('начальная скорость','v₀',[],'м/с',speed.units);
const depth=q('глубина','h',[],'м',distance.units);
const height=q('высота','h',[],'м',distance.units);
const answerBound=(v:number)=>Number.isFinite(v)&&v>=0&&v<=1e12&&(v===0||v>=1e-12);
type Calculation = {pattern:RegExp; title:string; variables:Quantity[]; expression:string; law:string; output:string; unit:string; calculate:(...values:number[])=>number};
// Closed sentence forms: the assumptions in each formula (fully submerged,
// hydrostatic gauge pressure, constant co-directed acceleration) are in the text.
const extendedPhysics: Calculation[] = [
  {pattern:/^Нагревают (.+?) воды \(удельная тепло[её]мкость c = (.+?)\) на (.+?)\. Найди количество теплоты$/iu,
    title:'Количество теплоты при нагревании',variables:[mass,specificHeat,temperatureChange],expression:'Q = mcΔT',law:'Для нагревания без фазового перехода при заданной удельной теплоёмкости умножаем массу на теплоёмкость и изменение температуры. Это школьная формула для сообщённого воде тепла, без учёта потерь.',output:'Q',unit:'Дж',calculate:(m,c,dt)=>m*c*dt},
  {pattern:/^Найди количество теплоты при нагревании без фазового перехода: масса (.+?); удельная тепло[её]мкость (.+?); изменение температуры (.+?)$/iu,
    title:'Количество теплоты при нагревании',variables:[mass,specificHeat,temperatureChange],expression:'Q = mcΔT',law:'В отсутствие фазового перехода определяем теплоту через массу, заданную удельную теплоёмкость и повышение температуры.',output:'Q',unit:'Дж',calculate:(m,c,dt)=>m*c*dt},
  {pattern:/^Найди количество выделившейся теплоты при охлаждении без фазового перехода: масса (.+?); удельная тепло[её]мкость (.+?); понижение температуры на (.+?)$/iu,
    title:'Количество теплоты при охлаждении',variables:[mass,specificHeat,temperatureChange],expression:'Q = mc|ΔT|',law:'Вычисляем положительный модуль теплоты, отданной телом при понижении температуры; фазовый переход исключён условием.',output:'Q',unit:'Дж',calculate:(m,c,dt)=>m*c*dt},
  {pattern:/^Тело полностью погружено в (?:воду|жидкость) \(ρ = (.+?)\), его объ[её]м (.+?)\. Прими g = (.+?)\. Найди выталкивающую силу$/iu,
    title:'Закон Архимеда',variables:[density,displacedVolume,gravity],expression:'Fₐ = ρVg',law:'При полном погружении вытесненный объём равен объёму тела. В жидкости заданной плотности выталкивающая сила равна весу вытесненной жидкости.',output:'Fₐ',unit:'Н',calculate:(rho,V,g)=>rho*V*g},
  {pattern:/^Найди силу Архимеда: плотность жидкости (.+?); объ[её]м вытесненной жидкости (.+?); g = (.+?)$/iu,
    title:'Закон Архимеда',variables:[density,displacedVolume,gravity],expression:'Fₐ = ρVg',law:'Выталкивающая сила равна весу вытесненной жидкости; используем указанный именно вытесненный объём и плотность.',output:'Fₐ',unit:'Н',calculate:(rho,V,g)=>rho*V*g},
  {pattern:/^Найди гидростатическое давление: плотность покоящейся однородной жидкости (.+?); глубина (.+?); g = (.+?)$/iu,
    title:'Гидростатическое давление',variables:[density,depth,gravity],expression:'p = ρhg',law:'В покоящейся однородной жидкости давление столба относительно свободной поверхности равно произведению плотности, глубины и ускорения свободного падения. Внешнее давление не прибавляем.',output:'p',unit:'Па',calculate:(rho,h,g)=>rho*h*g},
  {pattern:/^Каково гидростатическое давление (?:воды|жидкости) на глубине (.+?), если (?:е[её] )?плотность (.+?), g = (.+?)$/iu,
    title:'Гидростатическое давление',variables:[depth,density,gravity],expression:'p = hρg',law:'Гидростатическое давление столба жидкости определяется глубиной, плотностью жидкости и ускорением свободного падения. Ищем добавочное давление столба, не абсолютное.',output:'p',unit:'Па',calculate:(h,rho,g)=>h*rho*g},
  {pattern:/^Тело начинает движение из состояния покоя и движется прямолинейно с постоянным ускорением (.+?) в течение (.+?)\. Какой путь оно пройд[её]т$/iu,
    title:'Равноускоренное движение из покоя',variables:[acceleration,time],expression:'s = at²/2',law:'Из условия начальная скорость нулевая. При движении из покоя с постоянным ускорением путь равен произведению ускорения и квадрата времени, делённому на два.',output:'s',unit:'м',calculate:(a,t)=>a*t*t/2},
  {pattern:/^Найди конечную скорость при прямолинейном равноускоренном движении: начальная скорость (.+?); ускорение по направлению движения (.+?); время (.+?)$/iu,
    title:'Конечная скорость',variables:[initialSpeed,acceleration,time],expression:'v = v₀ + at',law:'Ускорение постоянно и направлено по начальной скорости; прибавляем изменение скорости at к начальной скорости.',output:'v',unit:'м/с',calculate:(v,a,t)=>v+a*t},
  {pattern:/^Найди путь при прямолинейном равноускоренном движении: начальная скорость (.+?); ускорение по направлению движения (.+?); время (.+?)$/iu,
    title:'Путь при равноускоренном движении',variables:[initialSpeed,acceleration,time],expression:'s = v₀t + at²/2',law:'Начальная скорость и постоянное ускорение сонаправлены; разворота нет, поэтому путь равен перемещению по направлению движения.',output:'s',unit:'м',calculate:(v,a,t)=>v*t+a*t*t/2},
  {pattern:/^Тело массой (.+?) движется со скоростью (.+?)\. Найди его кинетическую энергию$/iu,
    title:'Кинетическая энергия',variables:[mass,speed],expression:'Eₖ = mv²/2',law:'Кинетическая энергия тела в классической нерелятивистской механике пропорциональна массе и квадрату скорости. Используем только обычные школьные скорости.',output:'Eₖ',unit:'Дж',calculate:(m,v)=>v<=10000?m*v*v/2:NaN},
  {pattern:/^Тело массой (.+?) подняли на высоту (.+?)\. Прими g = (.+?)\. Найди его потенциальную энергию относительно выбранного нулевого уровня$/iu,
    title:'Потенциальная энергия',variables:[mass,height,gravity],expression:'Eₚ = mhg',law:'В приближении постоянного g около поверхности Земли энергия относительно выбранного нулевого уровня равна произведению массы, высоты и g.',output:'Eₚ',unit:'Дж',calculate:(m,h,g)=>m*h*g},
];
function solveExtendedPhysics(prompt:string):TutorSolution|null {
  for(const entry of extendedPhysics){
    const match=prompt.match(entry.pattern);
    if(!match)continue;
    const inputs=entry.variables.map((spec,i)=>reading(match[i+1],spec));
    if(inputs.some(r=>r===null))return null;
    const values=inputs.map(r=>r!.value);
    const answer=entry.calculate(...values);
    if(!answerBound(answer))return null;
    let substitution=entry.expression.split(' = ')[1];
    for (const [i,spec] of entry.variables.entries()) substitution=substitution.replaceAll(spec.symbol,`(${numberText(values[i])})`);
    const steps=[{text:entry.expression,why:entry.law}, ...entry.variables.map((spec,i)=>({text:`${spec.symbol} ${approximate(values[i])} ${numberText(values[i])} ${spec.unit}`,why:`В подстановке используем ${spec.name} в согласованных единицах.`})),
      {text:`${entry.output} = ${substitution} ${approximate(answer)} ${numberText(answer)} ${entry.unit}`,why:'Подставляем указанные величины в формулу и выполняем арифметические действия.'}];
    return {subject:'Физика',title:entry.title,steps,answer:`${entry.output} ${approximate(answer)} ${numberText(answer)} ${entry.unit}`};
  }
  return null;
}

function solveSubstanceAmount(prompt:string):TutorSolution|null {
  const match=prompt.match(/^(?:Найди|Вычисли|Определи)(?:те)? количество вещества ([A-Za-z0-9₀-₉()]+) массой (.+?)$/iu);
  if(!match)return null;
  const substance=formulaMass(match[1]),m=reading(match[2],chemMass);
  if(!substance||!m)return null;
  const n=m.value/substance.mass;
  if(!answerBound(n))return null;
  return {subject:'Химия',title:'Количество вещества по формуле',steps:[
    {text:substance.reference,why:'Используем округлённые школьные относительные атомные массы элементов.'},
    {text:`M(${substance.formula}) = ${substance.summands} ≈ ${numberText(substance.mass)} г/моль`,why:'Складываем произведения атомных масс на числа атомов.'},
    {text:`n = m / M ≈ ${numberText(m.value)} / ${numberText(substance.mass)} ≈ ${numberText(n)} моль`,why:'Разделим массу вещества в граммах на молярную массу в граммах на моль.'},
  ],answer:`n ≈ ${numberText(n)} моль`};
}
const solutionVolume=q('объём раствора','V',[],'л',gasVolume.units,true);
function solveConcentration(prompt:string):TutorSolution|null {
  const labelled=prompt.match(/^Найди(?:те)? молярную концентрацию раствора (NaCl|KCl|C6H12O6|C₆H₁₂O₆|C12H22O11|C₁₂H₂₂O₁₁): количество раствор[её]нного вещества (.+?); объ[её]м раствора (.+?)$/u);
  const sentence=prompt.match(/^В (.+?) раствора содержится (.+?) (поваренной соли|хлорида натрия|хлорида калия|глюкозы|сахарозы)\. Найди(?:те)? молярную концентрацию (соли|раствор[её]нного вещества|глюкозы|сахарозы|хлорида натрия|хлорида калия)$/iu);
  if(!labelled&&!sentence)return null;
  if(sentence){
    const source=sentence[3].toLowerCase(), target=sentence[4].toLowerCase().replace(/ё/g,'е');
    const sourceCompound=source==='поваренной соли'?'хлорида натрия':source;
    if(target!=='растворенного вещества' && target!==sourceCompound && !(target==='соли' && ['хлорида натрия','хлорида калия'].includes(sourceCompound)))return null;
  }
  const n=reading(labelled?labelled[2]:sentence![2],amount),V=reading(labelled?labelled[3]:sentence![1],solutionVolume);
  if(!n||!V)return null;
  const c=n.value/V.value;
  if(!answerBound(c))return null;
  return {subject:'Химия',title:'Молярная концентрация',steps:[
    {text:'c = n / V',why:'Молярная концентрация равна количеству растворённого вещества на единицу объёма именно готового раствора, не растворителя.'},
    {text:`n = ${numberText(n.value)} моль; V = ${numberText(V.value)} л`,why:'Выражаем количество вещества в молях, а объём готового раствора в литрах.'},
    {text:`c = ${numberText(n.value)} / ${numberText(V.value)} ${approximate(c)} ${numberText(c)} моль/л`,why:'Выполняем деление на ненулевой объём раствора.'},
  ],answer:`c ${approximate(c)} ${numberText(c)} моль/л`};
}
function solveParticleCount(prompt:string):TutorSolution|null {
  const match=prompt.match(/^Сколько структурных частиц содержится в (.+?) вещества\? Используй N(?:ₐ|_A) = (6[,.]02(?:2(?:14076)?)?)\s*[·×]\s*10²³ моль⁻¹$/u);
  if(!match)return null;
  const n=reading(match[1],amount);
  if(!n)return null;
  const givenConstant=Number(match[2].replace(',','.'));
  const factor=givenConstant*n.value;
  if(!Number.isFinite(factor)||factor>1e10||(factor!==0&&factor<1e-10))return null;
  return {subject:'Химия',title:'Число структурных частиц',steps:[
    {text:'N = nNₐ',why:'По определению количества вещества число структурных частиц равно количеству вещества, умноженному на постоянную Авогадро.'},
    {text:`Nₐ = ${numberText(givenConstant)}·10²³ моль⁻¹; n = ${numberText(n.value)} моль`,why:'Используем именно указанное в условии значение постоянной, количество в молях.'},
    {text:`N ≈ ${numberText(factor)}·10²³ частиц`,why:'Умножаем числовые коэффициенты; множитель 10²³ сохраняется. Ответ дан в школьном приближении.'},
  ],answer:`N ≈ ${numberText(factor)}·10²³ частиц`};
}

export function solveScienceTutor(prompt: string): TutorSolution | null {
  if (typeof prompt !== 'string' || prompt.length > 320 || /[\r\n\x00-\x1f]/u.test(prompt)) return null;
  const normalized = prompt.trim().replace(/^(?:реши|решите)\s*:\s*/iu,'').replace(/[.?]$/u,'').trim();
  return solveRelation(rewriteWordProblem(normalized)) ?? solveExtendedPhysics(normalized) ?? solveSaltFraction(normalized) ?? solveFormulaMass(normalized) ?? solveSubstanceAmount(normalized) ?? solveConcentration(normalized) ?? solveParticleCount(normalized) ?? solveNormalGas(normalized) ?? solveEquation(normalized);
}
