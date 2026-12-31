import { useId, useState } from "react";
import type { ParsedCurriculumRequest } from "./aiCurriculumGenerator";
import "./BoardAiDraftPreview.css";

type Draft = {
  request: ParsedCurriculumRequest;
  title: string;
  subject: string;
  items: string[];
  answers: string[];
  includeAnswers: boolean;
};

type Props = {
  draft: Draft;
  onEditItem: (index: number, value: string) => void;
  onEditAnswer: (index: number, value: string) => void;
  onToggleAnswers: (value: boolean) => void;
  onInsert: () => void;
  onDiscard: () => void;
  disabled?: boolean;
  error?: string;
};

const toolNames = { assignment: "Задание", quiz: "Проверочная работа · открытые вопросы", flashcards: "Карточки" };
const levelNames = { easy: "Базовый", medium: "Средний", hard: "Углублённый" };

/** A draft is editable but does not touch the board until the explicit insert action. */
export default function BoardAiDraftPreview({ draft, onEditItem, onEditAnswer, onToggleAnswers, onInsert, onDiscard, disabled, error }: Props) {
  const [copyStatus, setCopyStatus] = useState("");
  const titleId = useId();
  const noteId = useId();
  const cards = draft.request.tool === "flashcards";
  const hasAnswers = draft.answers.length > 0;
  const needsAnswers = cards || draft.includeAnswers;
  const incomplete = !draft.items.length || draft.items.some(item => !item.trim()) ||
    (needsAnswers && (draft.answers.length !== draft.items.length || draft.answers.some(answer => !answer.trim())));
  const copyKey = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText([draft.title, ...draft.answers.map((answer, index) => `${index + 1}. ${answer}`)].join("\n"));
      setCopyStatus("Ключ скопирован");
    } catch {
      setCopyStatus("Не удалось скопировать. Выделите нужный ответ и скопируйте вручную.");
    }
  };
  return <section className="board-ai-draft" aria-labelledby={titleId} aria-busy={Boolean(disabled)}>
    <div className="board-ai-draft-heading">
      <span className="board-ai-draft-status">Черновик · ещё не на доске</span>
      <h3 id={titleId}>{draft.title || "Учебный материал"}</h3>
      <ul className="board-ai-draft-meta" aria-label="Параметры материала">
        <li>{toolNames[draft.request.tool]}</li>
        <li>{draft.subject}</li>
        {draft.request.grade && <li>{draft.request.grade} класс</li>}
        <li>{levelNames[draft.request.level]}</li>
        <li>{draft.items.length} {cards ? "карточек" : "пунктов"}</li>
      </ul>
      <p>Проверьте формулировки и ответы. Можно исправить их прямо здесь, прежде чем вставить материал.</p>
    </div>
    <ol className="board-ai-draft-items">
      {draft.items.map((item, index) => <li key={index} className="board-ai-draft-item">
        <label>
          <span>{cards ? "Лицевая сторона" : "Вопрос / задание"} {index + 1}</span>
          <textarea value={item} onChange={event => onEditItem(index, event.target.value)}
            aria-invalid={!item.trim()} disabled={disabled} rows={2}/>
        </label>
        {cards && <label>
          <span>Обратная сторона {index + 1}</span>
          <textarea value={draft.answers[index] ?? ""} onChange={event => onEditAnswer(index, event.target.value)}
            aria-invalid={!draft.answers[index]?.trim()} disabled={disabled} rows={2}/>
        </label>}
      </li>)}
    </ol>
    {!cards && hasAnswers && <details className="board-ai-draft-key">
      <summary>Ключ для преподавателя · {draft.answers.length} ответов</summary>
      <p>Ответы доступны здесь для проверки. По умолчанию ключ не добавляется на общую доску.</p>
      <button type="button" className="board-ai-draft-copy" disabled={disabled} onClick={() => void copyKey()}>Копировать ключ</button>
      {copyStatus && <p className="board-ai-draft-note" role="status">{copyStatus}</p>}
      <ol className="board-ai-draft-items">
        {draft.answers.map((answer, index) => <li key={index} className="board-ai-draft-item">
          <label><span>Ответ {index + 1}</span>
            <textarea value={answer} onChange={event => onEditAnswer(index, event.target.value)}
              disabled={disabled} rows={2} aria-invalid={draft.includeAnswers && !answer.trim()}/>
          </label>
        </li>)}
      </ol>
    </details>}
    {!cards && hasAnswers && <label className="board-ai-draft-answer-toggle">
      <input type="checkbox" checked={draft.includeAnswers} disabled={disabled} onChange={event => onToggleAnswers(event.target.checked)} aria-describedby={noteId}/>
      <span>Добавить ответы на общую доску вместе с заданиями</span>
    </label>}
    <p className={draft.includeAnswers && !cards ? "board-ai-draft-warning" : "board-ai-draft-note"} id={noteId}>
      {cards ? "Ответы будут находиться на обратной стороне карточек." :
        draft.includeAnswers ? "Внимание: ответы увидят и ученики, имеющие доступ к доске." :
          "На доске появятся только вопросы и задания, без ключа."}
    </p>
    {incomplete && <p className="board-ai-draft-warning" role="status">Заполните пустые поля перед добавлением.</p>}
    {error && <p className="board-ai-draft-warning" role="alert">{error}</p>}
    <footer className="board-ai-draft-actions">
      <button type="button" className="secondary" onClick={onDiscard} disabled={disabled}>Отменить черновик</button>
      <button type="button" className="primary" onClick={onInsert} disabled={disabled || incomplete}
        aria-describedby={noteId}>{disabled ? "Подождите…" : "Добавить на доску"}</button>
    </footer>
  </section>;
}
