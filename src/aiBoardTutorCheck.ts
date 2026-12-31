import type { TutorSolution } from './aiBoardTutorTypes';

// Compare only a bounded exact numeric grammar, a solution's own normalized
// text, or an exact checked single word. Nothing from a hidden task key.
const digits='[+−-]?\\d{1,15}(?:[.,]\\d{1,12})?(?:\\s*/\\s*[+−-]?\\d{1,15})?';
const numberPattern=new RegExp(`^(${digits})$`,'u');
function rational(s:string):[bigint,bigint]|null {
  const normalized=s.trim().replace(/−/g,'-').replace(/,/g,'.');
  if(!numberPattern.test(normalized))return null;
  const [whole,denominator]=normalized.split('/').map(x=>x.trim());
  const negative=whole.startsWith('-'), unsigned=whole.replace(/^[+-]/,'');
  const [integer,fraction='']=unsigned.split('.');
  let n=BigInt(integer+fraction)*(negative?-1n:1n),d=10n**BigInt(fraction.length);
  if(denominator!==undefined){const divisor=BigInt(denominator);if(divisor===0n)return null;d*=divisor;}
  if(d<0n){n=-n;d=-d;}return [n,d];
}
const same=(a:[bigint,bigint],b:[bigint,bigint])=>a[0]*b[1]===b[0]*a[1];
const clean=(s:string)=>s.trim().replace(/\s+/gu,' ').replace(/[.!?]$/u,'').trim();
function numericMath(value:string){return rational(value.trim().replace(/^[xх]\s*=\s*/iu,''));}
function unitValue(value:string){
  const match=value.trim().match(new RegExp(`^(?:([A-Za-zА-Яа-яЁёρ₀-₉]+(?:\\([A-Za-z0-9()]+\\))?)\\s*[=≈]\\s*)?(${digits})\\s*([A-Za-zА-Яа-яЁё%²³°/·-]{1,24})$`,'u'));
  if(!match)return null;const number=rational(match[2]);return number?{symbol:match[1],number,unit:match[3]}:null;
}
export function checkTutorAnswer(solution:TutorSolution,candidate:string):'correct'|'different'|'uncertain' {
  const expected=clean(solution.answer), actual=clean(candidate);
  if(!expected||!actual||actual.length>300)return 'uncertain';
  if(expected===actual)return 'correct';
  if(solution.subject==='Математика'){
    const a=numericMath(expected),b=numericMath(actual);if(a&&b)return same(a,b)?'correct':'different';
  }
  if(solution.subject==='Физика'||solution.subject==='Химия'||solution.subject==='Математика'){
    const a=unitValue(expected),b=unitValue(actual);
    // Unit substitutions are not automatically equivalent; rounded values may
    // have alternate valid accuracy. Never label them wrong on this basis.
    if(a&&b&&a.unit===b.unit&&(!b.symbol||b.symbol===a.symbol)){if(same(a.number,b.number))return 'correct';if(!expected.includes('≈'))return 'different';}
  }
  if(solution.subject==='Русский язык'&&/^[а-яё]+$/iu.test(expected)&&/^[а-яё]+$/iu.test(actual))return expected.toLocaleLowerCase('ru-RU')===actual.toLocaleLowerCase('ru-RU')?'correct':'different';
  return 'uncertain';
}

/** No numbers or conditions from the computed answer: hints never expose it. */
export function tutorHint(solution:TutorSolution, stage:number):string {
  const title=solution.title.toLocaleLowerCase('ru-RU');
  const second=stage>1;
  if(/квадратн/.test(title))return second?'Вычисли дискриминант; его знак определит количество действительных корней.':'Перенеси все слагаемые в одну часть и определи коэффициенты при квадрате, первой степени и свободный член.';
  if(/линейн.*уравнен/.test(title))return second?'Раздели обе части на ненулевой коэффициент при неизвестной. Проверь подстановкой.':'Перенеси слагаемые с неизвестной в одну часть, остальные — в другую. Следи за знаками.';
  if(/процент/.test(title))return second?'Вырази процент десятичной дробью или обыкновенной дробью, затем используй отношение части и целого.':'Один процент — одна сотая. Определи, какая величина целая и какая часть от неё.';
  if(/вычислен|дроб/.test(title)&&solution.subject==='Математика')return second?'При сложении дробей приведи их к общему знаменателю. Проверяй порядок действий.':'Сначала скобки и степени, затем умножение и деление, потом сложение и вычитание.';
  if(solution.subject==='Физика')return second?'Вырази искомую величину из подходящей формулы, затем подставь данные и проверь размерность.':'Выпиши данные и искомую величину. Проверь, в каких единицах измеряются величины и при каких условиях применяется закон.';
  if(solution.subject==='Химия')return second?'Проверь согласованность единиц; для химического уравнения — число атомов каждого элемента по обе стороны.':'Запиши заданные формулы и величины. Определи, требуется ли расчёт состава, количества вещества или коэффициентов.';
  if(solution.subject==='Русский язык')return second?'Попробуй применить правило к каждому слову или выражению и объяснить свой выбор.':'Посмотри, к какой части речи относится слово и в каком контексте оно употреблено.';
  return second?'Проверь найденное выражение подстановкой и единицы измерения.':'Выпиши условие, искомую величину и подходящее правило или формулу.';
}
