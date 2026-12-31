import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";
import { additionalAiRequestAcceptanceCases } from "./ai-request-acceptance-data.mjs";

// Board role changes may retain the editor component. Explicitly guard the
// rendered panel by its owning scope and clear private state before paint.
const boardAppSource = await readFile("src/BoardApp.tsx", "utf8");
assert.match(boardAppSource, /useLayoutEffect\(\(\)=>\{[\s\S]*?aiRenderedScope\.current=aiScope;[\s\S]*?setBoardAssistantMessages\(\[\]\)[\s\S]*?setBoardAiTopic\(""\)[\s\S]*?\},\[aiScope\]\);/);
assert.ok(boardAppSource.includes("showBoardAi&&boardAiOpen&&aiRenderedScope.current===aiScope"), "Stale privileged panel must not be rendered during role transitions");

const server = await createServer({ configFile: "./vite.config.ts", server: { middlewareMode: true }, appType: "custom" });
try {
  const { prepareBoardAiDraft, boardItemsForAiDraft, validateBoardAiDraft, isCurriculumCreationRequest, assistantContextItems } = await server.ssrLoadModule("/src/aiBoardDraftFlow.ts");
  const { findBoardItems, summarizeBoard } = await server.ssrLoadModule("/src/aiBoardAssistant.ts");
  const { parseDocument } = await server.ssrLoadModule("/src/boardModel.ts");
  const classifier = await server.ssrLoadModule("/src/aiSubjectIntentClassifier.ts");
  const modelJson = await readFile("public/models/aiSubjectIntentModel.json", "utf8");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(modelJson, { status: 200, headers: { "Content-Type": "application/json" } });
  try { await classifier.loadCurriculumSubjectModel(); } finally { globalThis.fetch = originalFetch; }
  let count = 0;
  const id = () => `test-draft-${++count}`;
  const center = { x: 500, y: 300 };
  const cases = [
    ["Составь 3 задачи по математике на теорему Пифагора для 8 класса", "assignment", "Математика", 3, 8],
    ["Подготовь 4 задания по физике на закон Ома", "assignment", "Физика", 4, null],
    ["Сделай тест из 3 вопросов по химии на молярную массу для 8 класса", "quiz", "Химия", 3, 8],
    ["Сделай 3 карточки по русскому языку на причастный оборот для 7 класса", "flashcards", "Русский язык", 3, 7],
  ];
  for (const [prompt, tool, subject, expectedCount, grade] of cases) {
    assert.equal(isCurriculumCreationRequest(prompt), true);
    const draft = prepareBoardAiDraft(prompt, "", 6, "medium", "assignment");
    assert.equal(draft.subject, subject);
    assert.equal(draft.request.tool, tool);
    assert.equal(draft.request.grade, grade);
    assert.equal(draft.items.length, expectedCount);
    assert.equal(draft.answers.length, expectedCount);
    assert.equal(draft.includeAnswers, false);
    assert.equal(draft.items.some(item => item.includes("\nОтвет:")), false, "No answer lines in initial question preview");
    const edited = { ...draft, items: draft.items.map((item, index) => index === 0 ? "Исправленный вопрос\nОтвет: часть условия" : item), answers: draft.answers.map((answer, index) => index === 0 ? "Ключ_учителя_987654" : answer) };
    const items = boardItemsForAiDraft(edited, center, id);
    const saved = parseDocument(JSON.stringify({version:1,title:"Проверка",view:{x:0,y:0,zoom:1},items}));
    if (tool === "flashcards") {
      assert.equal(saved.items.length, expectedCount);
      assert.ok(saved.items.every(item => item.kind === "flashcard" && !item.flashcardFlipped));
      assert.equal(saved.items[0].text, edited.items[0]);
      assert.equal(saved.items[0].flashcardBack, edited.answers[0]);
    } else {
      assert.equal(saved.items[0].kind, "checklist", "Open written tests are not fake multiple-choice quizzes");
      assert.deepEqual(saved.items[0].checklistItems, edited.items);
      assert.equal(JSON.stringify(saved.items).includes(edited.answers[0]), false);
      const shared = boardItemsForAiDraft({ ...edited, includeAnswers: true }, center, id);
      assert.equal(shared[0].checklistItems[0], `${edited.items[0]}\nОтвет: ${edited.answers[0]}`);
    }
    assert.throws(() => validateBoardAiDraft({...draft, items: draft.items.slice(1)}), /полный материал/);
    assert.throws(() => validateBoardAiDraft({...draft, items: draft.items.map((item,index)=>index?item:" ")}), /Заполните/);
  }
  for (const prompt of ["Не создавай задания по физике", "Что такое тест по математике?", "Я хочу понять, что такое задание", "Хочу понять, что такое задание", "Мне нужно узнать, как решить задачу", "Покажи историю заданий", "Отмени последнее действие"]) {
    assert.equal(isCurriculumCreationRequest(prompt), false, prompt);
  }
  assert.throws(()=>prepareBoardAiDraft("Придумай задачи про силу, с числами", "", 6, "medium", "assignment"), /предмет/);
  for(const tool of ["quiz","flashcards"]){
    const draft=prepareBoardAiDraft("системы уравнений","Математика",3,"medium",tool);
    assert.equal(draft.request.tool,tool,"A word in a bare topic must not override a form-selected format");
    assert.equal(draft.items.length,3);
  }
  const shorthand=prepareBoardAiDraft("3 карточки по химии на молярную массу","",6,"medium","assignment");
  assert.equal(shorthand.request.tool,"flashcards");assert.equal(shorthand.items.length,3);
  for(const [subject,prompt,_topic,count,grade,tool,level] of additionalAiRequestAcceptanceCases){
    assert.equal(isCurriculumCreationRequest(prompt),true,`Prior accepted natural request must reach the draft flow: ${prompt}`);
    const draft=prepareBoardAiDraft(prompt,"",6,"medium","assignment");
    assert.deepEqual([draft.subject,draft.request.count,draft.request.grade,draft.request.tool,draft.request.level],[subject,count,grade,tool,level],prompt);
  }
  const corpus=JSON.parse(await readFile("ai-training/subject_topics.json","utf8"));
  let corpusCases=0;
  for(const subject of ["Математика","Физика","Химия","Русский язык"]){
    for(const topic of corpus[subject])for(const tool of ["assignment","quiz","flashcards"]){
      const draft=prepareBoardAiDraft(topic,subject,3,"medium",tool);
      assert.equal(draft.request.tool,tool,`${subject} / ${topic}`);
      assert.equal(draft.items.length,3);
      const items=boardItemsForAiDraft(draft,center,id);
      const saved=parseDocument(JSON.stringify({version:1,title:"Проверка",view:{x:0,y:0,zoom:1},items}));
      assert.equal(tool==="flashcards" ? saved.items.filter(item=>item.kind==="flashcard").length : saved.items[0].checklistItems.length,3);
      corpusCases++;
    }
  }
  assert.equal(corpusCases,3207,"The four priority subject catalogues must all reach the chosen board format");
  const object = (kind,id,fields={})=>({id,kind,x:0,y:0,width:100,height:100,text:"Открытый вопрос",...fields});
  const board = [
    object("flashcard","a",{flashcardBack:"СЕКРЕТНАЯ_СТОРОНА_7312",flashcardFlipped:false}),
    object("quiz","b",{quizOptions:["вариант 1","вариант 2"],quizCorrect:0,quizExplanation:"СЕКРЕТНЫЙ_КЛЮЧ_92",quizRevealed:false}),
    object("frame","c",{notes:"ЛИЧНАЯ_ЗАМЕТКА_2468"}),
    object("text","d",{hidden:true,text:"СКРЫТЫЙ_ОБЪЕКТ_8642"}),
    object("flashcard","e",{x:500,flashcardBack:"ОТКРЫТАЯ_СТОРОНА_5643",flashcardFlipped:true}),
    object("text","f",{x:1000,text:"ЗАКРЫТОЕ_ШТОРКОЙ_3497"}),
    object("cover","g",{x:1000,coverOpacity:1,coverOpen:false,text:"Шторка"}),
  ];
  const student = assistantContextItems(board, true);
  for (const secret of ["7312","92","2468","8642","3497"]) {
    assert.equal(summarizeBoard(student).includes(secret),false);
    assert.equal(findBoardItems(student, secret).length,0);
  }
  assert.equal(findBoardItems(student,"5643").length,1);
  assert.equal(findBoardItems(assistantContextItems(board,false),"7312").length,1);
  assert.equal(board[0].flashcardBack,"СЕКРЕТНАЯ_СТОРОНА_7312","Role projection never mutates board objects");
  console.log("AI board draft: four priority subjects, explicit formats, edits, exact question count, model round trip, private keys, role-safe search, explicit intent and 3207 corpus/format cases verified.");
} finally { await server.close(); }
