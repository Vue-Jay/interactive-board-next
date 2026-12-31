import type { TutorSolution } from './aiBoardTutorTypes';

type Fraction = { n: bigint; d: bigint };
type Poly = [Fraction, Fraction, Fraction];
const limit = 10n ** 36n;
const gcd = (a: bigint, b: bigint): bigint => b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b);
function frac(n: bigint, d = 1n): Fraction {
  if (d === 0n) throw Error('zero denominator');
  const g = gcd(n, d);
  n /= g; d /= g;
  if (d < 0n) { n = -n; d = -d; }
  if (n > limit || n < -limit || d > limit) throw Error('bound');
  return { n, d };
}
function number(s: string): Fraction {
  if (!/^\d{1,12}(?:[.,]\d{1,12})?$/.test(s)) throw Error('number');
  const [whole, part = ''] = s.replace(',', '.').split('.');
  return frac(BigInt(whole + part), 10n ** BigInt(part.length));
}
const add = (a: Fraction, b: Fraction) => frac(a.n*b.d+b.n*a.d, a.d*b.d);
const neg = (a: Fraction) => frac(-a.n,a.d);
const sub = (a: Fraction,b: Fraction) => add(a,neg(b));
const mul = (a: Fraction,b: Fraction) => frac(a.n*b.n,a.d*b.d);
const div = (a: Fraction,b: Fraction) => frac(a.n*b.d,a.d*b.n);
const fmt = (a: Fraction) => a.d===1n ? String(a.n) : a.n+'/'+a.d;
const zero = frac(0n);
const one = frac(1n);
const cn = (c: Fraction): Poly => [c,zero,zero];
const plus = (a: Poly,b: Poly): Poly => [add(a[0],b[0]),add(a[1],b[1]),add(a[2],b[2])];
const minus = (a: Poly,b: Poly): Poly => plus(a, [neg(b[0]),neg(b[1]),neg(b[2])]);
function times(a: Poly,b: Poly): Poly {
  if ((a[2].n!==0n && (b[1].n!==0n||b[2].n!==0n)) || (b[2].n!==0n && a[1].n!==0n)) throw Error('degree');
  return [mul(a[0],b[0]), add(mul(a[1],b[0]),mul(a[0],b[1])), add(add(mul(a[2],b[0]),mul(a[1],b[1])),mul(a[0],b[2]))];
}
const constant = (p: Poly) => p[1].n===0n && p[2].n===0n;
const pdiv = (a: Poly,b: Poly): Poly => {
  if (!constant(b)) throw Error('variable denominator');
  return [div(a[0],b[0]),div(a[1],b[0]),div(a[2],b[0])];
};
function parse(source: string, variables: boolean, trace?: TutorSolution['steps']): Poly {
  const tokens = source.match(/\d+(?:[.,]\d+)?|[xх()+\-*/^]/g) || [];
  if (!tokens.length || tokens.length>100 || tokens.join('')!==source.replace(/\s+/g,'')) throw Error('tokens');
  // Do not silently interpret adjacent digits separated by spaces as one number.
  if (/\d\s+\d/.test(source)) throw Error('adjacent numbers');
  let i=0;
  let fuel=100;
  const peek=()=>tokens[i];
  function record(a:Poly,op:string,b:Poly,r:Poly) {
    if(!trace||trace.length>=12) return;
    const [left]=a,[right]=b,[result]=r;
    let why='Выполняем действие по порядку.';
    if(op==='+'||op==='-') {
      const common=left.d/gcd(left.d,right.d)*right.d;
      if(common!==1n) why='Общий знаменатель '+common+': ('+(left.n*(common/left.d))+(op==='+'?' + ':' − ')+(right.n*(common/right.d))+') / '+common+'. Сокращаем результат.';
      else why=op==='+'?'Складываем числа.':'Вычитаем второе число из первого.';
    } else if(op==='*') why='Умножаем числители и знаменатели, сокращаем дробь.';
    else if(op==='/') why='Деление на ненулевую дробь заменяем умножением на обратную.';
    else if(op==='^') why='Возводим основание в указанную целую степень.';
    trace.push(step('('+fmt(left)+') '+op+' ('+fmt(right)+') = '+fmt(result),why));
  }
  const take=()=>{ if (--fuel<0 || i>=tokens.length) throw Error('end'); return tokens[i++]; };
  function atom(): Poly {
    const t=take();
    if (t==='(') { const result=expression(); if(take()!==')') throw Error('paren'); return result; }
    if ((t==='x'||t==='х') && variables) return [zero,one,zero];
    return cn(number(t));
  }
  function power(): Poly {
    const p=atom();
    if(peek()!=='^') return p;
    take();
    const exp=take();
    if(!/^[0-9]$/.test(exp)||(!constant(p)&&Number(exp)>2)) throw Error('power');
    if(exp==='0'&&(!constant(p)||p[0].n===0n)) throw Error('0^0');
    let r=cn(one);
    for(let k=0;k<Number(exp);k++) r=times(r,p);
    record(p,'^',cn(number(exp)),r);
    return r;
  }
  function unary(): Poly {
    if(peek()==='+') { take(); return unary(); }
    if(peek()==='-') { take(); return minus(cn(zero),unary()); }
    return power();
  }
  function term(): Poly {
    let a=unary();
    while(peek()==='*'||peek()==='/') {
      const op=take(); const b=unary(); const result=op==='*'?times(a,b):pdiv(a,b); record(a,op,b,result); a=result;
    }
    return a;
  }
  function expression(): Poly {
    let a=term();
    while(peek()==='+'||peek()==='-') {
      const op=take(); const b=term(); const result=op==='+'?plus(a,b):minus(a,b); record(a,op,b,result); a=result;
    }
    return a;
  }
  const p=expression();
  if(i!==tokens.length) throw Error('remaining');
  return p;
}
function normalize(s:string):string {
  return s.replace(/[−–]/g,'-').replace(/[×·]/g,'*').replace(/[÷:]/g,'/').replace(/²/g,'^2').replace(/³/g,'^3')
    .replace(/(\d)\s*([xх(])/g,'$1*$2');
}
const step = (text:string,why:string) => ({text,why});
function solution(title:string, steps:TutorSolution['steps'], answer:string): TutorSolution {
  return {subject:'Математика',title,steps,answer};
}
function root(n:bigint):bigint {
  if(n<0n) throw Error('negative');
  if(n<2n) return n;
  let a=n,b=(a+1n)/2n;
  while(b<a){ a=b; b=(a+n/a)/2n; }
  return a;
}
function polynomialText(p:Poly):string {
  const terms:string[]=[];
  for(let i=2;i>=0;i--){
    const value=p[i]; if(value.n===0n) continue;
    const abs=frac(value.n<0n?-value.n:value.n,value.d);
    const coefficient=i===0||abs.n!==abs.d?fmt(abs):'';
    const term=(i>0&&coefficient&&abs.d!==1n?'('+coefficient+')':coefficient)+(i===2?'x²':i===1?'x':'');
    terms.push((value.n<0n?(terms.length?' − ':'−'):terms.length?' + ':'')+term);
  }
  return terms.join('')||'0';
}
function equation(input:string):TutorSolution {
  const sides=input.split('=');
  if(sides.length!==2 || !/[xх]/.test(input)) throw Error('equation');
  const left=parse(sides[0],true),right=parse(sides[1],true),[c,b,a]=minus(left,right);
  const expanded=step(polynomialText(left)+' = '+polynomialText(right),'Раскрываем скобки и приводим подобные слагаемые отдельно в каждой части.');
  const canonical='('+fmt(a)+')x² + ('+fmt(b)+')x + ('+fmt(c)+') = 0';
  if(a.n===0n) {
    const first=step('('+fmt(b)+')x + ('+fmt(c)+') = 0','Переносим правую часть влево и приводим подобные слагаемые.');
    if(b.n===0n) return solution('Линейное уравнение',[expanded,first,step(fmt(c)+' = 0','Слагаемые с x уничтожились; проверяем оставшееся равенство.')],c.n===0n?'Любое действительное x':'Нет решений');
    const rhs=neg(c); const x=div(rhs,b);
    return solution('Линейное уравнение',[expanded,first,step('('+fmt(b)+')x = '+fmt(rhs),'Переносим свободное слагаемое вправо, меняя знак.'),step('x = ('+fmt(rhs)+') / ('+fmt(b)+') = '+fmt(x),'Делим обе части на ненулевой коэффициент при x.')],'x = '+fmt(x));
  }
  const d=sub(mul(b,b),mul(frac(4n),mul(a,c)));
  const steps=[expanded,step(canonical,'Приводим уравнение к виду ax² + bx + c = 0.'),step('D = ('+fmt(b)+')² − 4 · ('+fmt(a)+') · ('+fmt(c)+') = '+fmt(d),'Вычисляем дискриминант D = b² − 4ac.')];
  if(d.n<0n) return solution('Квадратное уравнение',[...steps,step('D < 0','В действительных числах квадрат неотрицателен, поэтому действительных корней нет.')],'Нет действительных корней');
  const n=root(d.n), denom=root(d.d), twoA=mul(frac(2n),a), minusB=neg(b);
  if(n*n!==d.n||denom*denom!==d.d) {
    const answer='x₁,₂ = ('+fmt(minusB)+' ± √('+fmt(d)+')) / ('+fmt(twoA)+')';
    return solution('Квадратное уравнение',[...steps,step(answer,'Дискриминант положителен; оставляем два точных действительных корня в виде радикала.')],answer);
  }
  const sqrt=frac(n,denom);
  const x1=div(sub(minusB,sqrt),twoA),x2=div(add(minusB,sqrt),twoA);
  const answer=d.n===0n?'x = '+fmt(x1):'x₁ = '+fmt(x1)+'; x₂ = '+fmt(x2);
  return solution('Квадратное уравнение',[...steps,step('√D = '+fmt(sqrt),'Извлекаем неотрицательный квадратный корень.'),step(answer,'Подставляем в формулу x = (−b ± √D) / (2a).')],answer);
}
function signedNumber(s:string):Fraction { return s.startsWith('-')?neg(number(s.slice(1))):number(s); }

function geometry(s:string):TutorSolution|null {
  const request='(?:найди(?:те)?|вычисли(?:те)?|определи(?:те)?)\\s+';
  const measure='(\\d{1,12}(?:[.,]\\d{1,12})?)\\s*(мм|см|дм|км|м)?';
  const pair=measure+'\\s+(?:и|на)\\s+'+measure;
  const sep='\\s*(?:,\\s*|;\\s*|\\.\\s*|\\s+и\\s+)';
  const m2=(m:RegExpMatchArray,start:number,shared=false):[Fraction,Fraction,string]=>{
    const a=number(m[start]),b=number(m[start+2]),u1=m[start+1],u2=m[start+3];
    // «3 и 4 см» supplies a shared unit; mixed (or misplaced) units are not guessed.
    if(a.n<=0n||b.n<=0n||u1!==u2&&(!shared||Boolean(u1))) throw Error('geometry: lengths');
    return [a,b,u2||''];
  };
  const m1=(m:RegExpMatchArray,start:number):[Fraction,string]=>{
    const a=number(m[start]); if(a.n<=0n) throw Error('geometry: length');
    return [a,m[start+1]||''];
  };
  const unit=(u:string,square=false)=>u?' '+u+(square?'²':''):'';
  const val=(v:Fraction,u:string,square=false)=>fmt(v)+unit(u,square);
  const rectangle=(kind:string,a:Fraction,b:Fraction,u:string)=>{
    const area=kind==='площадь',ans=val(area?mul(a,b):mul(frac(2n),add(a,b)),u,area);
    return solution(area?'Площадь прямоугольника':'Периметр прямоугольника',[
      step('a = '+val(a,u)+', b = '+val(b,u),'Даны две смежные стороны прямоугольника.'),
      step(area?'S = a · b':'P = 2(a + b)',area?'Площадь равна произведению смежных сторон.':'Противоположные стороны равны, складываем все четыре стороны.'),
      step((area?'S = ('+fmt(a)+') · ('+fmt(b)+')':'P = 2 · ('+fmt(a)+' + '+fmt(b)+')')+' = '+ans,'Подставляем длины сторон в формулу.')
    ],ans);
  };
  let m=s.match(new RegExp('^'+request+'(площадь|периметр) прямоугольника\\s+со сторонами\\s+'+pair+'$'));
  if(m) return rectangle(m[1],...m2(m,2,true));
  m=s.match(new RegExp('^'+request+'(площадь|периметр) прямоугольника,?\\s+если длина(?: равна)?\\s+'+measure+sep+'ширина(?: равна)?\\s+'+measure+'$'));
  if(m) return rectangle(m[1],...m2(m,2));
  m=s.match(new RegExp('^длина прямоугольника(?: равна)?\\s+'+measure+sep+'ширина(?: равна)?\\s+'+measure+'\\.\\s*'+request+'(площадь|периметр)(?: прямоугольника)?$'));
  if(m) return rectangle(m[5],...m2(m,1));
  m=s.match(new RegExp('^'+request+'(площадь|периметр) квадрата,?\\s+(?:со стороной|если сторона(?: равна)?)\\s+'+measure+'$'));
  if(m){
    const [a,u]=m1(m,2),area=m[1]==='площадь',ans=val(area?mul(a,a):mul(frac(4n),a),u,area);
    return solution(area?'Площадь квадрата':'Периметр квадрата',[
      step(area?'S = a²':'P = 4a',area?'У квадрата длина и ширина равны.':'Все четыре стороны квадрата равны.'),
      step((area?'S = ('+fmt(a)+')²':'P = 4 · ('+fmt(a)+')')+' = '+ans,'Подставляем длину стороны.')
    ],ans);
  }
  m=s.match(new RegExp('^'+request+'площадь треугольника,?\\s+(?:если\\s+)?основание(?: равно)?\\s+'+measure+sep+'(?:а\\s+)?высота(?: равна)?\\s+'+measure+'$'));
  if(m){
    const [a,h,u]=m2(m,1),ans=val(div(mul(a,h),frac(2n)),u,true);
    return solution('Площадь треугольника',[
      step('S = a · h / 2','Площадь треугольника равна половине произведения основания и высоты, проведённой к этому основанию.'),
      step('S = ('+fmt(a)+') · ('+fmt(h)+') / 2 = '+ans,'Подставляем основание и соответствующую высоту.')
    ],ans);
  }
  const pythagoras=(legs:boolean,a:Fraction,b:Fraction,u:string)=>{
    const a2=mul(a,a),b2=mul(b,b),sum=legs?add(a2,b2):sub(a2,b2);
    if(sum.n<=0n) throw Error('invalid right triangle');
    const n=root(sum.n),d=root(sum.d);
    const exact=n*n===sum.n&&d*d===sum.d?fmt(frac(n,d)):'√('+fmt(sum)+')';
    const ans=exact+unit(u);
    return solution('Теорема Пифагора',[
      step('c² = a² + b²','В прямоугольном треугольнике квадрат гипотенузы равен сумме квадратов катетов.'),
      step(legs?'c² = ('+fmt(a)+')² + ('+fmt(b)+')² = '+fmt(sum):'b² = c² − a² = ('+fmt(a)+')² − ('+fmt(b)+')² = '+fmt(sum),legs?'Подставляем длины двух катетов.':'Выражаем квадрат неизвестного катета через гипотенузу и известный катет.'),
      step((legs?'c':'b')+' = √('+fmt(sum)+') = '+ans,'Берём положительный квадратный корень, поскольку ищем длину.')
    ],ans);
  };
  m=s.match(new RegExp('^'+request+'гипотенузу(?: прямоугольного треугольника)?,?\\s+(?:если\\s+)?катеты(?: равны)?\\s+'+pair+'$'));
  if(m) return pythagoras(true,...m2(m,1,true));
  m=s.match(new RegExp('^катеты(?: прямоугольного треугольника)?(?: равны)?\\s+'+pair+'\\.\\s*'+request+'гипотенузу$'));
  if(m) return pythagoras(true,...m2(m,1,true));
  m=s.match(new RegExp('^'+request+'(?:второй )?катет(?: прямоугольного треугольника)?,?\\s+(?:если\\s+)?гипотенуза(?: равна)?\\s+'+measure+sep+'(?:а\\s+)?(?:первый |известный )?катет(?: равен)?\\s+'+measure+'$'));
  if(m) return pythagoras(false,...m2(m,1));
  m=s.match(new RegExp('^'+request+'(площадь круга|длину окружности)\\s+(?:радиусом|с радиусом)\\s+'+measure+'$'));
  if(m){
    const [r,u]=m1(m,2),area=m[1]==='площадь круга',coefficient=area?mul(r,r):mul(frac(2n),r);
    const ans=(coefficient.n===coefficient.d?'':coefficient.d===1n?fmt(coefficient):'('+fmt(coefficient)+')')+'π'+unit(u,area);
    return solution(area?'Площадь круга':'Длина окружности',[
      step(area?'S = πr²':'C = 2πr',area?'Площадь круга равна произведению π на квадрат радиуса.':'Длина окружности равна произведению 2π на радиус.'),
      step((area?'S = π · ('+fmt(r)+')²':'C = 2π · ('+fmt(r)+')')+' = '+ans,'Подставляем радиус; оставляем π для точного значения без округления.')
    ],ans);
  }
  return null;
}


/** A deliberately narrow linear-system grammar, without evaluating JavaScript
 * or trying to infer missing equations. All coefficient operations are exact. */
function linearSide(source:string):[Fraction,Fraction,Fraction] {
  if(/\d\s+\d/.test(source)) throw Error('adjacent numbers');
  const compact=source.replace(/\s+/g,'').replace(/х/g,'x').replace(/у/g,'y').replace(/[×·]/g,'*');
  const pattern=/([+-]?)(?:(\d{1,12}(?:[.,]\d{1,12})?(?:\/\d{1,12}(?:[.,]\d{1,12})?)?)(\*)?([xy])?|([xy]))/y;
  let i=0;
  const terms:[Fraction,Fraction,Fraction]=[zero,zero,zero];
  while(i<compact.length) {
    pattern.lastIndex=i;
    const m=pattern.exec(compact);
    if(!m||i>0&&!m[1]) throw Error('linear system term');
    const variable=m[4]||m[5];
    if(m[3]&&!variable||variable&&m[2]?.includes('/')&&!m[3]) throw Error('ambiguous linear coefficient');
    const [n,d]=m[2]?.split('/')||['1'];
    let coefficient=d?div(number(n),number(d)):number(n);
    if(m[1]==='-')coefficient=neg(coefficient);
    const index=variable==='x'?1:variable==='y'?2:0;
    terms[index]=add(terms[index],coefficient);
    i=pattern.lastIndex;
  }
  if(!i) throw Error('empty side');
  return terms;
}
function system(s:string):TutorSolution|null {
  const match=s.match(/^(?:реши(?:те)? (?:систему(?: уравнений)?|систему линейных уравнений)|решение системы(?: уравнений)?)\s*:?\s+([^;{}\n]+)[;\n]\s*([^;{}\n]+)$/);
  if(!match)return null;
  const row=(text:string):[Fraction,Fraction,Fraction]=>{
    const sides=text.split('=');
    if(sides.length!==2)throw Error('system equality');
    const l=linearSide(sides[0]),r=linearSide(sides[1]);
    return [sub(l[1],r[1]),sub(l[2],r[2]),sub(r[0],l[0])];
  };
  if(!/[xх]/.test(match[1]+match[2])||!/[yу]/.test(match[1]+match[2]))throw Error('two variables expected');
  const [a,b,c]=row(match[1]),[d,e,f]=row(match[2]);
  const det=sub(mul(a,e),mul(b,d)),dx=sub(mul(c,e),mul(b,f)),dy=sub(mul(a,f),mul(c,d));
  const canonical=(u:Fraction,v:Fraction,w:Fraction)=>'('+fmt(u)+')x + ('+fmt(v)+')y = '+fmt(w);
  const steps=[step(canonical(a,b,c)+'; '+canonical(d,e,f),'Приводим два уравнения к виду ax + by = c и dx + ey = f.'),
    step('Δ = ('+fmt(a)+') · ('+fmt(e)+') − ('+fmt(b)+') · ('+fmt(d)+') = '+fmt(det),'Находим определитель системы: Δ = ae − bd.'),
    step('Δx = ce − bf = '+fmt(dx)+'; Δy = af − cd = '+fmt(dy),'Заменяем соответствующий столбец коэффициентов столбцом свободных членов.')];
  if(det.n===0n){
    const impossible=(a.n===0n&&b.n===0n&&c.n!==0n)||(d.n===0n&&e.n===0n&&f.n!==0n)||dx.n!==0n||dy.n!==0n;
    const answer=impossible?'Нет решений':'Бесконечно много решений';
    return solution('Система линейных уравнений',[...steps,step(answer,impossible?'Получили противоречие: либо нулевое равенство с ненулевой правой частью, либо несовместимые уравнения.':'Определитель равен нулю, а уравнения совместны и не определяют единственную пару (x, y).')],answer);
  }
  const x=div(dx,det),y=div(dy,det),answer='x = '+fmt(x)+'; y = '+fmt(y);
  return solution('Система линейных уравнений',[...steps,step(answer,'Делим определители Δx и Δy на ненулевой Δ (правило Крамера).'),step(fmt(add(mul(a,x),mul(b,y)))+' = '+fmt(c)+'; '+fmt(add(mul(d,x),mul(e,y)))+' = '+fmt(f),'Подставляем найденные значения в обе приведённые строки системы: оба равенства выполняются.')],answer);
}
function proportion(s:string):TutorSolution|null {
  const numberPattern='(?:-?\\d{1,12}(?:[.,]\\d{1,12})?|[xх])';
  const m=s.match(new RegExp('^(?:реши(?:те)? пропорцию|найди(?:те)? неизвестный член пропорции)\\s*:?\\s+('+numberPattern+')\\s*[:/]\\s*('+numberPattern+')\\s*=\\s*('+numberPattern+')\\s*[:/]\\s*('+numberPattern+')$'));
  if(!m)return null;
  const terms=m.slice(1).map(v=>/^[xх]$/.test(v)?null:signedNumber(v));
  const index=terms.findIndex(v=>v===null);
  if(index<0||terms.filter(v=>v===null).length!==1||terms.some(v=>v!==null&&v.n===0n))return null;
  const pairs=[3,2,1,0];
  const known=terms[pairs[index]]!;
  const opposite=index===0||index===3?[terms[1]!,terms[2]!]:[terms[0]!,terms[3]!];
  const product=mul(...opposite as [Fraction,Fraction]),x=div(product,known);
  return solution('Пропорция',[step(m[1]+' · '+m[4]+' = '+m[2]+' · '+m[3],'В верной пропорции произведение крайних членов равно произведению средних. Знаменатели должны быть ненулевыми.'),step('('+fmt(known)+')x = '+fmt(product),'Вычисляем произведение известных членов.'),step('x = ('+fmt(product)+') / ('+fmt(known)+') = '+fmt(x),'Делим на ненулевой множитель при неизвестном; найденное значение ненулевое.')],'x = '+fmt(x));
}
function wordProblem(s:string):TutorSolution|null {
  const num='(\\d{1,12}(?:[.,]\\d{1,12})?)';
  const integer='(\\d{1,12})';
  const rub='(?:руб(?:\\.|лей|ля|ль)?|₽)';
  const item='(?:тетрад(?:ь|и|ей)|карандаш(?:а|ей)?|руч(?:ка|ки|ек)|книг(?:а|и)?|яблок(?:о|а)?)';
  const valueOf=(m:RegExpMatchArray,i:number)=>number(m[i]);
  let m=s.match(new RegExp('^(?:найди(?:те)?|вычисли(?:те)?|сколько составляет)\\s+'+integer+'\\s*/\\s*'+integer+'\\s+от\\s+'+num+'$'));
  if(m){
    const fraction=frac(BigInt(m[1]),BigInt(m[2])),whole=valueOf(m,3),part=mul(fraction,whole);
    return solution('Дробь от числа',[step('Доля = '+fmt(fraction),'Обыкновенная дробь показывает, сколько равных долей берём из целого.'),step(fmt(whole)+' · ('+fmt(fraction)+') = '+fmt(part),'Чтобы найти дробь от числа, умножаем целое на дробь.')],fmt(part));
  }
  m=s.match(new RegExp('^найди(?:те)? число,?\\s+'+num+'\\s*% которого (?:равны|составляют)\\s+'+num+'$'));
  if(m){
    const ratio=div(valueOf(m,1),frac(100n)),part=valueOf(m,2);
    if(ratio.n===0n)return null;
    const result=div(part,ratio);
    return solution('Число по его проценту',[step(m[1]+'% = '+fmt(ratio),'Переводим проценты в обыкновенную дробь.'),step('x · ('+fmt(ratio)+') = '+fmt(part),'Обозначаем исходное число через x.'),step('x = '+fmt(part)+' / ('+fmt(ratio)+') = '+fmt(result),'Делим известную часть на её долю.')],fmt(result));
  }
  m=s.match(new RegExp('^в классе\\s+'+integer+'\\s+учеников[,.]\\s*'+integer+'\\s*/\\s*'+integer+'\\s+из них\\s+(девочки|мальчики)[.]\\s*сколько\\s+(девочек|мальчиков)(?:\\s+в классе)?$'));
  if(m){
    if((m[4]==='девочки')!==(m[5]==='девочек'))return null;
    const whole=valueOf(m,1),portion=frac(BigInt(m[2]),BigInt(m[3])),part=mul(whole,portion);
    if(portion.n>portion.d||whole.n<=0n||part.d!==1n)return null;
    return solution('Доля от количества',[step('Всего '+fmt(whole)+' учеников; доля — '+fmt(portion),'Известны целое и доля нужной группы.'),step(fmt(whole)+' · ('+fmt(portion)+') = '+fmt(part),'Умножаем общее количество на долю. Количество людей должно быть целым.')],fmt(part));
  }
  m=s.match(new RegExp('^(?:купили|покупатель купил)\\s+'+integer+'\\s+'+item+'\\s+по\\s+'+num+'\\s*'+rub+'(?:\\s+(?:за штуку|каждая|каждый))?\\.\\s*сколько заплатили$'));
  if(m){
    const count=valueOf(m,1),price=valueOf(m,2),total=mul(count,price);
    if(count.n<=0n||mul(price,frac(100n)).d!==1n)return null;
    return solution('Стоимость покупки',[step('Стоимость = количество · цена за единицу','Все купленные предметы стоят одинаково.'),step(fmt(count)+' · ('+fmt(price)+') = '+fmt(total)+' руб.','Умножаем количество предметов на цену одного.')],fmt(total)+' руб.');
  }
  m=s.match(new RegExp('^(?:товар стоил|цена товара)\\s+'+num+'\\s*'+rub+'\\.\\s*(?:скидка|на товар сделали скидку)\\s+'+num+'\\s*%\\.\\s*сколько стоит товар(?:\\s+(?:теперь|со скидкой))?$'));
  if(m){
    const price=valueOf(m,1),ratio=div(valueOf(m,2),frac(100n));
    if(ratio.n>ratio.d||mul(price,frac(100n)).d!==1n)return null;
    const discount=mul(price,ratio),result=sub(price,discount);
    if(mul(result,frac(100n)).d!==1n)return null;
    return solution('Цена со скидкой',[step('Скидка = '+fmt(price)+' · ('+fmt(ratio)+') = '+fmt(discount)+' руб.','Процент скидки — доля первоначальной цены.'),step(fmt(price)+' − '+fmt(discount)+' = '+fmt(result)+' руб.','Вычитаем скидку из первоначальной цены.')],fmt(result)+' руб.');
  }
  // Two simultaneous participants are mathematical word problems; one-body kinematics
  // is deliberately handled by the science module.
  m=s.match(new RegExp('^из двух городов навстречу друг другу одновременно выехали два автомобиля со скоростями\\s+'+num+'\\s*км/ч\\s+и\\s+'+num+'\\s*км/ч\\.\\s*расстояние между городами\\s+'+num+'\\s*км\\.\\s*через сколько часов они встретятся$'));
  if(m){
    const v1=valueOf(m,1),v2=valueOf(m,2),distance=valueOf(m,3),relative=add(v1,v2);
    if(v1.n<=0n||v2.n<=0n||distance.n<=0n)return null;
    const time=div(distance,relative);
    return solution('Встречное движение',[step('v₁ + v₂ = '+fmt(v1)+' + '+fmt(v2)+' = '+fmt(relative)+' км/ч','Движутся одновременно навстречу друг другу; расстояние между ними уменьшается с суммой скоростей.'),step('t = s / (v₁ + v₂) = '+fmt(distance)+' / ('+fmt(relative)+') = '+fmt(time)+' ч','Делим первоначальное расстояние на скорость сближения.')],fmt(time)+' ч');
  }
  return null;
}

/** Deliberately finite exact solver. Unsupported or ambiguous prompts fall through, never guessed. */
export function solveMathTutor(prompt:string):TutorSolution|null {
  if(prompt.length>300 || /\r/.test(prompt)) return null;
  try {
    let s=prompt.trim().toLowerCase().replace(/[−–]/g,'-').replace(/[?.!]$/,'').trim();
    const sys=system(s); if(sys) return sys;
    if(/\n/.test(s)) return null;
    const prop=proportion(s); if(prop) return prop;
    const word=wordProblem(s); if(word) return word;
    const geometric=geometry(s); if(geometric) return geometric;
    // Strictly anchored whole requests; no command or unit may be ignored.
    const num='(-?\\d+(?:[.,]\\d+)?)';
    let m=s.match(new RegExp('^(?:найди(?:те)?|вычисли(?:те)?|сколько(?: будет)?)\\s+'+num+'\\s*%\\s+от\\s+'+num+'$'));
    if(m){
      const p=signedNumber(m[1]),base=signedNumber(m[2]), ratio=div(p,frac(100n)),result=mul(ratio,base);
      return solution('Процент от числа',[step(fmt(p)+'% = '+fmt(ratio),'Один процент — одна сотая, поэтому делим число процентов на 100.'),step(fmt(base)+' · ('+fmt(ratio)+') = '+fmt(result),'Умножаем исходное число на полученную долю.')],fmt(result));
    }
    m=s.match(new RegExp('^сколько процентов составляет\\s+'+num+'\\s+от\\s+'+num+'$'));
    if(m){
      const part=signedNumber(m[1]),base=signedNumber(m[2]),ratio=div(part,base),percent=mul(ratio,frac(100n));
      return solution('Процентное отношение',[step(fmt(part)+' / '+fmt(base)+' = '+fmt(ratio),'Делим часть на целое.'),step(fmt(ratio)+' · 100% = '+fmt(percent)+'%','Переводим долю в проценты.')],fmt(percent)+'%');
    }
    m=s.match(new RegExp('^(увеличь|увеличьте|уменьши|уменьшите)\\s+'+num+'\\s+на\\s+'+num+'\\s*%$'));
    if(m){
      const base=signedNumber(m[2]),percent=signedNumber(m[3]);
      if(base.n<0n||percent.n<0n) return null;
      const change=mul(base,div(percent,frac(100n))),up=m[1].startsWith('увелич'),result=up?add(base,change):sub(base,change);
      return solution('Изменение числа на процент',[step(fmt(base)+' · '+fmt(percent)+' / 100 = '+fmt(change),'Вычисляем, на сколько изменяется исходное число.'),step(fmt(base)+(up?' + ':' − ')+fmt(change)+' = '+fmt(result),up?'Прибавляем изменение.':'Вычитаем изменение.')],fmt(result));
    }
    m=s.match(/^сократи(?:те)?\s+дробь\s+(-?\d{1,12})\s*\/\s*(\d{1,12})$/);
    if(m){
      const n=BigInt(m[1]),d=BigInt(m[2]),r=frac(n,d),g=gcd(n,d);
      return solution('Сокращение дроби',[step('НОД('+String(n<0n?-n:n)+', '+d+') = '+g,'Находим наибольший общий делитель числителя и знаменателя.'),step('('+n+' / '+g+') / ('+d+' / '+g+') = '+fmt(r),'Делим числитель и знаменатель на одно и то же ненулевое число.')],fmt(r));
    }
    // Only permit implicit multiplication in an equation when it cannot conflict with a fraction denominator.
    const expectsEquation=/^(?:реши(?:те)?|найди(?:те)?)\s+(?:уравнение|корни уравнения|x|х)(?:\s|:|,|$)/u.test(s);
    s=s.replace(/^найди(?:те)?\s+(?:x|х),\s*если\s+/, '').replace(/^найди(?:те)?\s+корни\s+уравнения\s*:?\s+/, '');
    s=s.replace(/^(?:(?:реши(?:те)?|найди(?:те)?)\s+(?:уравнение|x|х)|реши(?:те)?|вычисли(?:те)?|посчитай(?:те)?|сколько будет|найди(?:те)? значение(?: выражения)?)\s*:?\s+/,'');
    if(!/^[\d.,xх+\-*/:×·÷^²³()\s=]+$/.test(s) || /[/:÷]\s*\d+(?:[.,]\d+)?\s*[xх(]/.test(s)) return null;
    // A colon followed by an ungrouped slash fraction has two classroom readings.
    if(/[:÷]\s*[+-]?\s*\d+(?:[.,]\d+)?\s*\//.test(s)) return null;
    const normalized=normalize(s);
    if(normalized.includes('=')) return equation(normalized);
    if(expectsEquation||!/[+\-*/^]/.test(normalized)) return null;
    const trace:TutorSolution['steps']=[];
    const p=parse(normalized,false,trace);
    return solution('Вычисление выражения',[step(normalized,'Сначала вычисляем скобки и степени, затем умножение и деление слева направо, потом сложение и вычитание.'),...trace,step('Результат = '+fmt(p[0]),'Записываем точное значение выражения.')],fmt(p[0]));
  } catch { return null; }
}
