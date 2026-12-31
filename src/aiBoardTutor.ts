import type { Item } from './boardModel';
import type { BoardAssistantCommand } from './aiBoardAssistant';
import { isCurriculumCreationRequest } from './aiBoardDraftFlow';
import { getGradeTaskInstruction } from './aiCurriculumGenerator';
import type { TutorSolution } from './aiBoardTutorTypes';
import { solveMathTutor } from './aiBoardTutorMath';
import { solveScienceTutor } from './aiBoardTutorScience';
import { solveRussianTutor } from './aiBoardTutorRussian';
import { checkTutorAnswer, tutorHint } from './aiBoardTutorCheck';
import { solveTutorFact } from './aiBoardTutorFacts';

export type TutorSource = {id:string; text:string; index?:number};
export type TutorDialogue = {solution:TutorSolution; source?:TutorSource; activeStep?:number; hintCount?:number; withheld?:boolean};
export type TutorReply = {text:string; next:TutorDialogue|null};
const unsupported = 'Пока не умею надёжно решать задачу такого вида. Напишите одно уравнение или конкретное числовое условие с единицами; по русскому языку назовите правило. Не буду придумывать ответ.';
const supportedSources = new Set<Item['kind']>(['text','sticky','formula']);
const normalize=(prompt:string)=>prompt.trim().replace(/^пожалуйста[,\s]+/iu,'').trim();
function solve(prompt:string):TutorSolution|null {
  // More than one match is indeterminate: never silently choose a subject.
  const matches=[solveMathTutor(prompt),solveScienceTutor(prompt),solveRussianTutor(prompt),solveTutorFact(prompt)].filter((answer):answer is TutorSolution=>answer!==null);
  return matches.length===1 ? matches[0] : null;
}
function sourceFor(items:Item[], selected:readonly string[], index?:number):TutorSource|null {
  if(selected.length!==1)return null;
  const item=items.find(item=>item.id===selected[0]&&!item.hidden);
  if(!item)return null;
  if(index!==undefined){
    const text=item.kind==='checklist'?item.checklistItems?.[index-1]:undefined;
    // Do not lift an embedded key into a separate assistant response. Teachers
    // may explicitly choose to share it on the board; that isn't permission
    // to treat it as the condition or a computed answer.
    if(typeof text!=='string'||!text.trim()||text.length>1500||/(?:^|\n)\s*(?:правильный\s+)?ответ\s*:/iu.test(text))return null;
    return {id:item.id,text:text.trim(),index};
  }
  if(!supportedSources.has(item.kind)||typeof item.text!=='string'||!item.text.trim()||item.text.length>1500)return null;
  return {id:item.id,text:item.text.trim()};
}
function solveSource(source:TutorSource):TutorSolution|null {
  const lines=source.text.split(/\r?\n/);
  const last=lines.at(-1)??'';
  const grade=Number(last.match(/^Для (\d{1,2}) класса: /u)?.[1]);
  const generatedGuidance=source.index!==undefined&&lines.length>1&&grade>=1&&grade<=11&&
    (['easy','medium','hard'] as const).some(level=>getGradeTaskInstruction(grade,level)===last);
  let condition=generatedGuidance?lines.slice(0,-1).join('\n').trim():source.text;
  // The arithmetic drill generator renders a blank after the equals sign.
  // Only a fully numeric expression may be interpreted as a question here.
  if(/^[\d.,+−–\-*/:×·÷^²³()\s]+=$/u.test(condition)&&!condition.includes('\n'))condition=condition.slice(0,-1).trim();
  const result=solve(condition)??solve(`Реши: ${condition}`)??solve(`Объясни: ${condition}`);
  if(!result||!generatedGuidance)return result;
  return {...result,title:`${result.title} (решение основного условия; ${grade} класс)`};
}
function sourceCurrent(source:TutorSource,items:Item[],selected:readonly string[]){
  const current=sourceFor(items,selected,source.index);
  return current?.id===source.id&&current.text===source.text;
}
function formatted(solution:TutorSolution, source?:TutorSource){
  return `${solution.subject} · ${solution.title}${source?`\nВыделенный материал: «${source.text}»${source.index?` (задание ${source.index})`:""}`:''}\n\n${solution.steps.map((step,index)=>`${index+1}. ${step.text}\n   ${step.why}`).join('\n')}\n\nОтвет: ${solution.answer}\n\nМожно спросить «поясни шаг 1»${solution.steps.length>1?' или «поясни шаг 2»':''}.`;
}
const educationalStart = /^(?:реши(?:те|ть)?|вычисли(?:те|ть)?|посчитай(?:те)?|сколько(?:\s+будет)?|объясни(?:те|ть)?|поясни(?:те)?|разбери(?:те)?|что такое|что значит|чем отлича(?:ется|ются)|како(?:й|е|го|ая|в|ва|вы)|как (?:правильно|решить|вычислить|найти|пишется|проверить|расставить)|нужна помощь (?:решить|с решением)|помоги(?:те)? (?:решить|вычислить|разобрать(?:ся)?|понять)|почему|вставь(?:те)? (?:пропущенную )?букву|проверь написание|расставь(?:те)? (?:знаки|коэффициенты)|уравняй(?:те)?|определи(?:те)?)(?=$|[\s:,.!?])/iu;
const academicFind=/^(?:найди(?:те|ть)?|определи(?:те)?)\s+(?:кор(?:ень|ни)|(?:значение|решение)\s+уравнения|x\b|[хХ](?=\s|=)|площадь|периметр|объ[её]м|гипотенузу|силу тока|напряжение|сопротивление|скорость|расстояние|плотность|массу|молярную массу|количество вещества|грамматическ[а-яё]* основ[а-яё]*)/iu;
const explicitBoard=/\b(?:board)\b|(?:^|\s)(?:на (?:этой )?доске|на доску|объект[а-яё]*|выдели|выделить)(?=$|[\s:,.!?])/iu;

/** Read-only turn. The caller must pass the same role-filtered projection used
 * by board search; raw document data must never be supplied to this function.
 * Returning null leaves the existing command parser in charge. */
export function resolveBoardTutorTurn(rawPrompt:string,command:BoardAssistantCommand,items:Item[],selected:readonly string[],previous:TutorDialogue|null):TutorReply|null {
  const prompt=normalize(rawPrompt);
  if(!prompt||prompt.length>1500)return null;
  const simple=prompt.replace(/[.!?]+$/u,'').trim();
  const hintMode=/^(?:подскажи(?:те)?|дай(?:те)? подсказку(?: к)?|помоги(?:те)? начать)(?=$|[\s:,.!?])/iu.test(simple);
  const rawHint=hintMode?simple.replace(/^(?:подскажи(?:те)?(?:,? как решить)?|дай(?:те)? подсказку(?: к)?|помоги(?:те)? начать)\s*:?\s*/iu,''):simple;
  const tutorPrompt=hintMode?'Реши '+rawHint.replace(/^выделенному(?=$|\s)/iu,'выделенное').replace(/^выделенное уравнению$/iu,'выделенное уравнение'):simple;
  const hideAnswer=(solution:TutorSolution,source?:TutorSource):TutorReply=>({text:'Подсказка (без ответа): '+tutorHint(solution,1)+'\nПопробуйте решить и напишите «мой ответ: …».',next:{solution,source,withheld:true,hintCount:1}});
  const check=simple.match(/^(?:мой ответ|проверь(?:те)? (?:мой )?ответ)(?:\s*[:=]\s*|\s+)(.+)$/iu);
  const nextHint=/^(?:подскажи|дай подсказку|ещ[её] подсказку|подскажи дальше|подскажи следующий шаг|следующая подсказка)$/iu.test(simple);
  if(check||nextHint){
    if(nextHint&&!previous){const source=sourceFor(items,selected);const solved=source?solveSource(source):null;if(source&&solved)return hideAnswer(solved,source);}
    if(!previous||previous.source&&!sourceCurrent(previous.source,items,selected))return {text:'Нет актуального вычисленного решения. Выделите видимое задание и попросите подсказку, либо напишите условие.',next:null};
    if(nextHint){const count=Math.min(2,(previous.hintCount??0)+1);return {text:'Подсказка (без ответа): '+tutorHint(previous.solution,count),next:{...previous,hintCount:count}};}
    const status=checkTutorAnswer(previous.solution,check![1]);
    return {text:status==='correct'?'Верно! Ответ совпадает с проверенным решением.':status==='different'?'Ответ пока не совпадает. Перепроверь вычисления, знак и единицы; ответ я не раскрываю.':'Не могу надёжно сравнить этот формат ответа. Запишите точное число (или дробь) и единицы, если они нужны.',next:previous};
  }
  const selectedQuestion=tutorPrompt.match(/^(?:реши(?:те)?|объясни(?:те)?|разбери(?:те)?|прочитай(?:те)?|что написано в)\s+(?:эту задачу|это выражение|выделенн(?:ое(?: уравнение| выражение)?|ый текст|ую задачу|ой задаче|ом тексте|ую формулу)|выбранн(?:ое(?: уравнение| выражение)?|ую задачу|ую формулу|ом тексте))$/iu);
  const numbered=tutorPrompt.match(/^(?:реши(?:те)?|объясни(?:те)?|разбери(?:те)?)\s+(?:задачу|задание|вопрос)\s*(?:номер\s+|№\s*)?(\d{1,2})$/iu);
  const ordinal=tutorPrompt.match(/^(?:реши(?:те)?|объясни(?:те)?|разбери(?:те)?)\s+(первую|вторую|третью|четв[её]ртую|пятую|шестую|седьмую|восьмую|девятую|десятую)\s+задачу$/iu);
  const ordinals=['первую','вторую','третью','четвертую','пятую','шестую','седьмую','восьмую','девятую','десятую'];
  const neutral=tutorPrompt.match(/^(?:реши(?:те)?|объясни(?:те)?|разбери(?:те)?)\s+(первое|второе|третье|четв[её]ртое|пятое|шестое|седьмое|восьмое|девятое|десятое)\s+задание$/iu);
  const neutralOrdinals=['первое','второе','третье','четвертое','пятое','шестое','седьмое','восьмое','девятое','десятое'];
  const index=numbered?Number(numbered[1]):ordinal?ordinals.indexOf(ordinal[1].toLowerCase().replace(/ё/g,'е'))+1:neutral?neutralOrdinals.indexOf(neutral[1].toLowerCase().replace(/ё/g,'е'))+1:undefined;
  if(selectedQuestion||index!==undefined){
    const source=sourceFor(items,selected,index);
    if(index!==undefined&&!source)return {text:'Выделите один видимый список заданий и укажите номер существующего задания без встроенного ключа. Закрытые карточки, тесты и ответы не использую.',next:null};
    if(index===undefined&&selected.length===1&&items.some(item=>item.id===selected[0]&&item.kind==='checklist'))return {text:'В выбранном списке несколько заданий. Укажите номер: например, «реши задание 2».',next:null};
    if(!source)return {text:'Выделите один видимый текстовый объект или формулу с условием. Закрытые, скрытые, графические и неоднозначные материалы я не использую.',next:null};
    if(/^(?:прочитай|что написано)/iu.test(simple))return {text:`В выделенном объекте написано: «${source.text}».`,next:null};
    const solution=solveSource(source);
    return solution?(hintMode?hideAnswer(solution,source):{text:formatted(solution,source),next:{solution,source}}):{text:`В выделенном объекте: «${source.text}».\n${unsupported}`,next:null};
  }
  const stepQuestion=simple.match(/^(?:объясни(?:те)?|поясни(?:те)?|почему(?:\s+так)?(?:\s+в)?|разбери(?:те)?)\s+(?:шаг(?:е|а)?\s+)(\d{1,2})$/iu);
  const why=/^(?:почему|почему так|почему именно так|поясни|объясни|объясни проще|поясни проще|откуда это|откуда взялось это)$/iu.test(simple);
  const repeat=/^(?:повтори решение|повтори ответ|покажи решение ещё раз|покажи решение еще раз|покажи решение|покажи ответ|теперь покажи ответ|теперь реши)$/iu.test(simple);
  if(stepQuestion||why||repeat){
    if(!previous||previous.source&&!sourceCurrent(previous.source,items,selected))return {text:'Нет актуального учебного решения для уточнения. Напишите задачу заново или снова выделите видимый материал и попросите его решить.',next:null};
    if(repeat)return {text:formatted(previous.solution,previous.source),next:{...previous,withheld:false}};
    if(previous.withheld)return {text:"Ответ пока скрыт. "+tutorHint(previous.solution,2)+" Если нужен полный разбор, напишите «покажи решение».",next:previous};
    const stepNumber=stepQuestion?Number(stepQuestion[1]):previous.activeStep??(previous.solution.steps.length===1?1:0);
    if(!stepNumber||stepNumber>previous.solution.steps.length)return {text:`Уточните номер шага от 1 до ${previous.solution.steps.length}: например, «поясни шаг 1».`,next:previous};
    const step=previous.solution.steps[stepNumber-1];
    return {text:`Шаг ${stepNumber}. ${step.text}\n\nПочему: ${step.why}`,next:{...previous,activeStep:stepNumber}};
  }
  // Explicit board searches and mutations have their existing meanings. The
  // exception is an ambiguous natural-language academic 'напиши формулу X'
  // (not a literal `создай формулу: ...` command): clarify before editing.
  const ambiguousFormula=command.kind==='create-formula'&&/^(?:напиши|запиши)\s+формулу\s+[а-яё][а-яё\s-]*[.!?]?$/iu.test(prompt)&&!explicitBoard.test(prompt);
  const arithmeticResize=command.kind==='resize'&&/^(?:увеличь(?:те)?|уменьши(?:те)?|сделай(?:те)?)\s+(?:число\s+)?[+−-]?\d+(?:[.,]\d+)?(?=$|[\s.!?])/iu.test(prompt)&&!explicitBoard.test(prompt);
  if(command.kind!=='unknown'&&command.kind!=='find'&&!ambiguousFormula&&!arithmeticResize)return null;
  if(command.kind==='find'&&explicitBoard.test(prompt))return null;
  if(ambiguousFormula)return {text:'Уточните, нужно объяснить формулу или добавить её на доску. Чтобы вставить готовую формулу, напишите «создай формулу: …».',next:null};
  const solution=hintMode?(solve(rawHint)??solve(`Реши: ${rawHint}`)??solve(tutorPrompt)):solve(prompt);
  if(solution)return hintMode?hideAnswer(solution):{text:formatted(solution),next:{solution}};
  if(hintMode)return {text:unsupported,next:null};
  if(command.kind==='find'&&!academicFind.test(prompt))return null;
  if(arithmeticResize)return {text:'Уточните числовую задачу: например, «увеличь 100 на 20%». Если нужно изменить размер объекта доски, укажите его тип или название в кавычках. Пока ничего не меняю.',next:null};
  if(/^(?:вставь(?:те)? (?:пропущенную )?букву|проверь написание|как пишется)\s*[: ]+\s*[«"]?л_са[»"]?[.!?]?$/iu.test(prompt))return {text:'Здесь два возможных слова: леса (лес) и лиса (животное). Напишите предложение, чтобы определить нужную букву. Без контекста ответ неоднозначен.',next:null};
  if(arithmeticResize||educationalStart.test(prompt)||academicFind.test(prompt)||(command.kind==='unknown'&&!command.reason&&prompt.endsWith('?')&&!isCurriculumCreationRequest(prompt)))return {text:unsupported,next:null};
  return null;
}
