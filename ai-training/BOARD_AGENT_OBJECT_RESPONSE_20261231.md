# Lektrus AI: explicit actions inside selected learning objects

Base `6adcaa7f323650eefb00270ec53de495b6d40033` is the frozen subject-entry product candidate. The earlier precision-selection correction remains separate. This package integrates the independently reviewed and corrected prototype (`dd0a95aa5806fa45856f410fea000bf66525e2d2`, originally `02eed68`) without changing TEST/main or starting CI.

## Supported user actions

Select exactly one visible, unlocked object, then issue a separate command. All actions refer to real native fields, never to inferred answers or generic `Item` patches.

- Checklist: «Отметь пункт 2», «Отметь второй пункт», «Сними галочку с пункта 2». One-based explicit visible row, resolved by stable native `checklistAddresses`; duplicate row text is not a duplicate identity.
- Quiz: «Выбери вариант 2», «Выбери третий вариант», «Выбери вариант B». Literal selected option, never determine a correct option from a key. Cyrillic В is ambiguous and not guessed. Teacher-only «Покажи ответ мини-теста» and «Сбрось ответ мини-теста» require confirmation if they change the board. Revealing writes only the native reveal flag, no protected answer text copied into the chat; reset does not rewrite definition.
- Flashcard: «Покажи обратную сторону карточки», «Покажи лицевую сторону карточки», «Отметь карточку как изученную», «Отметь карточку на повторение». The normal card display turns; no hidden backside text is copied into the receipt.
- Cover: «Открой шторку», «Закрой шторку», «Установи непрозрачность шторки 25%». Teacher-only, opening or reducing opacity requires confirmation, no implicit reveal of other content in chat.
- Mathematical coordinate plane: «Добавь точку (2; 3) на выделенной координатной плоскости», «Перемести точку P в (4; 5)» or «Перемести точку №1 в (4; 5)». Explicit stable point identity and mathematical coordinates, not board-world pixels. Decimal comma uses semicolon separation; comma followed by whitespace accepts unambiguous integer/dot-decimal pairs. Respect native 40-point limit, range and snap (do not round to unintended coordinates). No arbitrary graph/geometry linkage, constrained objects, hidden subject models or deletion of points.

## Protection and readback

The response operation uses the actual committed display layer plus live editor preview; current role, membership epoch, selected ID, durable target, rendered definition/answer state and opaque cover visibility are independently checked. A remote pose for the selected target or a shroud blocks until display state settles. The same native rendered-vs-durable `legacyStudyActionMatches` fence protects quiz/checklist/card semantics. All roles use the conservative opaque-cover projection. Teachers may reveal/reset only with an explicit confirmation; student/guest native allowed responses remain available, but not teacher disclosure or hidden key edits; viewers cannot mutate.

The private WeakMap holds original intent, expected result and complete baseline keyed to the exact ready object's identity; confirmation re-derives the transition from the current durable/rendered context and rejects altered readiness, receipt or role. No raw baseline, quiz/backside answer, model snapshot or fabricated server receipt is sent to chat. Prepared effects are never applied before acceptance; expired/changed selection/document/membership or other command invalidates confirmation. Cancel does not mutate. The existing central commit and independent exact model readback are the only write/result path; implicit normalization side effects are rejected before commit. No-op accurately reports no change.

Quiz factory no longer emits invalid `quizSelected:-1`: native unanswered state omits that field, verified through actual `parseDocument` and response execution.

The browser harness has additional separate synthetic teacher/student response fixtures: actual DOM quiz selected, checklist exact mark, card flipped, cover open, graph points persisted; confirmation cancel/execute, role denial, secret canary absent in assistant replies, reload with strict persisted equality. This harness is separate from previous subject QA overlay. No new browser or server confirmation is claimed until real Chromium sandbox verification.

Final combined local tests: 107 object-response scenarios, independent natural holdout 21/21 executed exactly; 31 subject workflows, 147 precision atomic scenarios, 200 previous mutations, 135 tutor solutions +119 refusals, 3207 corpus/format cases, curriculum request and board transfer all green. TypeScript/Vite production build 618 modules, exit 0. `git diff --check` and browser script syntax passed. Real browser response overlay remains separate and pending, no server or physical phone write test claimed.
