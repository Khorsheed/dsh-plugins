# Agent Note: Library — quiz sittings persist locally (the quiz-draft store)

Status: implemented

## Problem

A paper answered halfway was lost on exit: the QuizView held the sitting in component state, so backing out to the station, closing the sidebar, or a reload zeroed it. The learner asked for the progress to survive.

## Decision

A small client-local store (`client/quiz-drafts.ts`): each paper's in-progress sitting (`answers` judged on the spot + open-answer `drafts`) writes to `localStorage` under `dsh-library:quiz-draft:<quiz id>` on every answer and keystroke, restores on mount, and clears when the sitting lands (交卷 ledgered). A sitting handed to the coach (open answers primed into the conversation) deliberately KEEPS its draft and records `handedOver`, so leaving and reopening cannot turn it back into an editable, apparently unanswered paper.

Local by definition: a draft is never ledgered until 交卷, so no host write, no Remote verb, no migration. A superseded paper's draft is orphaned harmlessly (the new paper has its own id); storage blocked (private mode) degrades to in-memory, never a failure.

## Alternatives considered

- **Persist the sitting host-side** (a draft entity beside attempts): rejected — an ungraded sitting is not library truth, and a Remote verb per keystroke buys nothing the learner can feel.
- **sessionStorage instead of localStorage**: rejected — the reported loss was exactly "I left and came back"; a draft that dies with the tab does not answer it.
- **Hold drafts in the pane store (dsh-client-store)**: rejected — the pane store is in-memory; a reload is one of the loss paths being fixed.

## Consequences

- Re-opening a paper shows the previous answers with their on-the-spot verdicts (the choice/fill judgment is part of the saved state); a handed-over paper also restores its locked 已交给教练判 state.
- The station's 章节考 tab shows a handed-over draft as 已交卷，待判分 until an attempt at or after the draft's timestamp lands. It never invents a graded attempt or a score from this local state.
- Opening a finalized paper shows its latest saved result, including on a browser without a local draft. The history row’s explicit 重做这套 action identifies the previous attempt and opens an editable paper. A newer active sitting or local draft resumes where the learner left it.
- Drafts are per browser profile (localStorage), not synced — acceptable for an in-progress sitting; the graded truth lives in attempts.

## Testing

142/142 green (host suite; the pane has no component tests by project convention). tsc and tsdown green.

Follow-up (2026-11-22): `tests/quiz-pending.client.spec.tsx` covers a real handover followed by unmount/remount, the station's awaiting-grading card, and a newer graded attempt superseding the local handover; 11/11 targeted tests pass.
