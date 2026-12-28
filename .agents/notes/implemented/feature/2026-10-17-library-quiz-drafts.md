# Agent Note: Library — quiz sittings persist locally (the quiz-draft store)

Status: implemented

## Problem

A paper answered halfway was lost on exit: the QuizView held the sitting in component state, so backing out to the station, closing the sidebar, or a reload zeroed it. The learner asked for the progress to survive.

## Decision

A browser-local database (`client/quiz-drafts.ts`) stores the paper timestamp and handover flag separately from question records. The editor draws immediately and batches changed handwriting records after a pause or when leaving the paper. A write transaction updates the metadata and the changed questions together. The station reads the status record without loading ink. The paper restores the local draft before allowing edits or opening a settled result. A sitting handed to the coach retains the local draft and its handover flag until a graded attempt lands.

The client uses native IndexedDB. Opening a legacy paper copies its cached answers and drafts from `localStorage` and removes the old entry after commit. When IndexedDB is unavailable the legacy store remains available. If a write fails, the editor retains the ink in memory, labels the local save failure, and includes the unpersisted questions in the next save. Unsubmitted edits stay in the browser profile for that site. An explicit question submission saves the answer to the host for other devices, and graded attempts settle the whole paper.

When the page becomes hidden or exits, a small set of outstanding question records can be written to `localStorage` before IndexedDB finishes. WebKit may cancel a transaction during a direct reload after pen-up. This exit copy is read on reopening and removed after recovery. During ordinary pen strokes only the asynchronous save path runs.

The client retries an unsuccessful IndexedDB open or read once before using the legacy store. A transient failure during reopening can otherwise make a migrated draft appear empty for the whole visit.

## Alternatives considered

- **Persist the sitting host-side** (a draft entity beside attempts): rejected — an ungraded sitting is not library truth, and a Remote verb per keystroke buys nothing the learner can feel.
- **sessionStorage instead of localStorage**: rejected — the reported loss was exactly "I left and came back"; a draft that dies with the tab does not answer it.
- **Hold drafts in the pane store (dsh-client-store)**: rejected — the pane store is in-memory; a reload is one of the loss paths being fixed.
- **Continue rewriting one localStorage snapshot**: serializing a full paper on the UI thread grows with each answered question. Storing questions separately limits each save to the records it changes.

## Consequences

- Re-opening a paper shows the previous answers with their on-the-spot verdicts (the choice/fill judgment is part of the saved state); a handed-over paper also restores its locked 已交给教练判 state.
- The station's 章节考 tab shows a handed-over draft as 已交卷，待判分 until an attempt at or after the draft's timestamp lands. It never invents a graded attempt or a score from this local state.
- Opening a finalized paper shows its latest saved result, including on a browser without a local draft. The history row’s explicit 重做这套 action identifies the previous attempt and opens an editable paper. A newer active sitting or local draft resumes where the learner left it.
- Refreshing the same site in the same browser profile can restore the unsubmitted handwriting. Other devices see only answers submitted to the host.

## Testing

`tests/quiz-pending.client.spec.tsx` covers handwriting during deferred writes, draft restoration, write failure and retry, the station's awaiting-grading card, and a newer attempt superseding local handover.

An open paper outlived its IndexedDB connection on iPad. Each transaction now obtains the current handle and retries a transient failure once with a new connection. A per-paper queue prevents a reopened write from overtaking another edit or reviving a discarded paper. Failed question rows stay dirty and use the exit backup when local storage allows. Foregrounding schedules a retry after pen input settles. The draft tests cover closure with and without notification, write order, discard and backup recovery.
