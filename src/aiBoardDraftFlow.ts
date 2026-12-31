import type { Item, Point } from "./boardModel";
import { generateCurriculumAiFromRequest, parseCurriculumRequest, type CurriculumAiLevel, type CurriculumAiTool, type ParsedCurriculumRequest } from "./aiCurriculumGenerator";
import { measureAiChecklist } from "./aiBoardTransfer";

/** A local, editable proposal. No board object exists until the instructor inserts it. */
export type BoardAiPreparedDraft = {
  request: ParsedCurriculumRequest;
  title: string;
  subject: string;
  items: string[];
  answers: string[];
  includeAnswers: boolean;
};

export function isCurriculumCreationRequest(prompt: string): boolean {
  const normalized = prompt.trim().replace(/^для\s+(?:урока\s+в\s+)?(?:\d{1,2}(?:-го)?|перв[а-яё]*|втор[а-яё]*|треть[а-яё]*|четв[её]рт[а-яё]*|пят[а-яё]*|шест[а-яё]*|седьм[а-яё]*|восьм[а-яё]*|девят[а-яё]*|десят[а-яё]*|одиннадцат[а-яё]*)\s+класс[а-яё]*[\s,–—-]+/iu, "");
  const head = normalized.match(/^(?:пожалуйста[,\s]+)?(?:(?:мне\s+)?(?:нужн[а-яё]*|хочу|можно)|(?:создай|составь|подготовь|подготовить|сгенерируй|сгенерировать|сделай|дай|придумай|напиши|подбери|сформируй))\s+([\s\S]+)$/iu)?.[1];
  if (!head) {
    // A counted shorthand is an explicit request; a bare theme such as
    // «задачи на движение» is not and must retain the user's chosen format.
    return /^(?:\d{1,2}|од(?:ин|на|но|ну)|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять|одиннадцать|двенадцать|тринадцать|четырнадцать|пятнадцать|несколько|пару)(?:\s+[а-яё-]+){0,2}\s+(?:задач|задани|упражнен|тест|карточ|вопрос|пример)[а-яё]*(?:\s|$|[,.:])/iu.test(normalized);
  }
  // Recognize an explicit material request, not merely a phrase mentioning one.
  const material = /(?:^|\s)(?:задач|задани|упражнен|тест|карточ|проверочн|контрольн|самостоятельн|викторин|пример|вопрос|диалог|тем)[а-яё]*/iu.exec(head.slice(0, 100));
  if (!material) return false;
  const before = head.slice(0, material.index);
  return !/(?:^|\s)(?:не|понять|узнать|разобрать(?:ся)?|решить|вычислить|что|как|зачем|когда|почему|объясни(?:ть)?|расскажи(?:ть)?|покажи(?:ть)?|найти)(?:\s|$|[,.!?])/iu.test(before);
}

export function prepareBoardAiDraft(prompt: string, subject: string, count: number, level: CurriculumAiLevel, tool: CurriculumAiTool): BoardAiPreparedDraft {
  const parsed = parseCurriculumRequest(prompt, subject, count, level, tool);
  const request: ParsedCurriculumRequest = isCurriculumCreationRequest(prompt) ? parsed : {
    ...parsed, tool, level, count: Math.max(1, Math.min(15, Math.round(count) || 5)),
    hasTool: false, hasLevel: false, hasCount: false,
  };
  const generated = generateCurriculumAiFromRequest(request);
  // The local curriculum generator produces written questions and separate keys;
  // flashcard questions and backs must not be re-parsed after a teacher edits them.
  const items = request.tool === "flashcards"
    ? generated.items.map(item => item.match(/(?:^|\n)Вопрос:\s*([\s\S]*?)(?=\nОтвет:|$)/i)?.[1]?.trim() ?? "")
    : generated.items.map((item, index) => {
      const numbered = item.replace(/^\s*\d+[.)]\s+/, "");
      // Remove only an explicit final answer line equal to this response's key.
      // Other uses of “Ответ:” in a question are legitimate teaching data.
      const lines = numbered.split(/\r?\n/);
      const last = lines.at(-1)?.match(/^\s*(?:Правильный\s+)?Ответ:\s*(.+)$/i)?.[1]?.trim();
      const answer = generated.answers[index]?.replace(/^\s*\d+[.)]\s+/, "").trim();
      return (last && last === answer ? lines.slice(0, -1).join("\n") : numbered).trim();
    });
  const answers = request.tool === "flashcards"
    ? generated.items.map(item => item.match(/\nОтвет:\s*([\s\S]*)$/i)?.[1]?.trim() ?? "")
    : generated.answers.map(item => item.replace(/^\s*\d+[.)]\s+/, "").trim());
  const draft: BoardAiPreparedDraft = { request, title: generated.title, subject: generated.subject, items, answers, includeAnswers: false };
  if(answers.some(answer=>!answer.trim()))throw new Error("Не удалось подготовить полный ключ проверки. Уточните тему и повторите запрос.");
  validateBoardAiDraft(draft);
  return draft;
}

export function validateBoardAiDraft(draft: BoardAiPreparedDraft): void {
  if (!draft.title.trim() || draft.items.length !== draft.request.count || draft.answers.length !== draft.items.length || draft.items.length < 1 || draft.items.length > 15) {
    throw new Error("Не удалось подготовить полный материал. Проверьте тему и повторите запрос.");
  }
  if (draft.items.some(item => !item.trim()) || ((draft.includeAnswers || draft.request.tool === "flashcards") && draft.answers.some(answer => !answer.trim()))) {
    throw new Error("Заполните все вопросы и ответы перед добавлением материала.");
  }
  for (const [index, item] of draft.items.entries()) {
    const answer = draft.answers[index];
    if (draft.request.tool === "flashcards" ? item.length > 5000 || answer.length > 5000
      : (draft.includeAnswers ? `${item}\nОтвет: ${answer}` : item).length > 2000) {
      throw new Error(`Вопрос ${index + 1} слишком длинный для доски. Сократите текст.`);
    }
  }
}

/** Structured insertion, preserving all confirmed questions, not parsing edits as commands. */
export function boardItemsForAiDraft(draft: BoardAiPreparedDraft, center: Point, createId: () => string): Item[] {
  validateBoardAiDraft(draft);
  if (draft.request.tool === "flashcards") {
    const width = 360;
    // Use the tallest of all card faces so the grid never overlaps.
    const longestFace = Math.max(...[...draft.items, ...draft.answers].map(text => text.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 30)), 0)));
    const height = Math.max(230, Math.min(1200, 110 + longestFace * 24));
    const gap = 24, columns = Math.min(3, draft.items.length), rows = Math.ceil(draft.items.length / columns);
    return draft.items.map((text, index) => ({
      id: createId(), kind: "flashcard", x: center.x - (columns * width + (columns - 1) * gap) / 2 + (index % columns) * (width + gap),
      y: center.y - (rows * height + (rows - 1) * gap) / 2 + Math.floor(index / columns) * (height + gap),
      width, height, text: text.trim(), flashcardBack: draft.answers[index].trim(), flashcardFlipped: false,
      fontSize: 17, color: "#5355c9",
    }));
  }
  const checklistItems = draft.items.map((item, index) => draft.includeAnswers ? `${item.trim()}\nОтвет: ${draft.answers[index].trim()}` : item.trim());
  const size = measureAiChecklist(draft.title, checklistItems, 16);
  return [{ id: createId(), kind: "checklist", x: center.x - size.width / 2, y: center.y - size.height / 2,
    ...size, text: draft.title, checklistItems, checklistDone: checklistItems.map(() => false), fontSize: 16, color: "#5355c9" }];
}

/** Do not expose teacher-only/reveal-gated fields via student assistant search or summary.
 * This is a UI disclosure boundary, not a substitute for server-side secrecy. */
export function assistantContextItems(items: Item[], student: boolean): Item[] {
  const visible = items.filter(item => !item.hidden);
  if (!student) return visible;
  // A closed shroud visually masks other objects. Conservatively omit any
  // intersecting object behind a higher opaque cover; the rotated enclosing
  // boxes may over-omit partially visible content but never reveal it by AI.
  const bounds = (item: Item) => {
    const angle = (item.rotation ?? 0) * Math.PI / 180;
    const w = Math.abs(Math.cos(angle))*item.width + Math.abs(Math.sin(angle))*item.height;
    const h = Math.abs(Math.sin(angle))*item.width + Math.abs(Math.cos(angle))*item.height;
    return { x: item.x + (item.width-w)/2, y: item.y + (item.height-h)/2, w, h };
  };
  const closed = visible.flatMap((item,index)=>item.kind==="cover"&&!item.coverOpen&&(item.coverOpacity??1)>=1?[{index,area:bounds(item)}]:[]);
  return visible.filter((item,index)=>{
    const area=bounds(item);
    return !closed.some(cover=>cover.index>index&&cover.area.x<area.x+area.w&&cover.area.x+cover.area.w>area.x&&cover.area.y<area.y+area.h&&cover.area.y+cover.area.h>area.y);
  }).map(item => ({
    id: item.id, kind: item.kind, x: item.x, y: item.y, width: item.width, height: item.height,
    text: item.text, name: item.name, shapeType: item.shapeType, instrumentType: item.instrumentType,
    mediaTitle: item.mediaTitle, tableCells: item.tableCells, checklistItems: item.checklistItems,
    checklistDone: item.checklistDone, quizOptions: item.quizOptions, chartEntries: item.chartEntries,
    ...(item.flashcardFlipped ? { flashcardBack: item.flashcardBack } : {}),
    ...(item.quizRevealed ? { quizExplanation: item.quizExplanation } : {}),
  }));
}
