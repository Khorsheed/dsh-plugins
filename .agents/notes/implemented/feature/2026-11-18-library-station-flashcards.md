# Agent Note: Library station flashcards

Status: implemented

## Problem

Requesting memory cards was treated as evidence of difficulty. One gloss could only carry one schedule. Opening a station card lost its scope. The project and station then grew separate list layouts, the scheduled-review entry was hard to discover, and automatically assembled question types could produce poor answers for concepts and formulas.

## Decision

The cards tool accepts shared question templates and entry fields, or a single front and back. Within a project each entry key identifies one set of fields. The first question stores those fields. Each question retains its own stable ID and schedule. Corrections use a returned ID. The project lock covers the whole batch.

A question can reference multiple textbook/station pairs. Records is the third station tab. Its list and review queue use the same IDs as project review. Legacy sentence and photo links remain discoverable.

Project and station records share `CardRow` and `CardReviewBar`; only station-specific photo and authoring details differ. Cards have a persistent favorite flag, source counts, and cumulative `reviews` / `recalled` statistics. Flashcard reviews and assessed verdicts both advance those statistics; old cards read them as zero. The main filters are learner states — all, favorite, due, weak (weakness at least 2), and mastered. Source filters remain available to the service and old navigation addresses degrade to the all-cards view.

Scheduled review and custom practice use plain front/back flashcards only. Custom practice chooses scope, 10 / 20 / 50 cards, and shuffle / favorite-first / recent / weak order. Project practice can follow the list filter or use all unmastered cards; station practice is fixed to that station. Practice never calls `reviewCard` and never moves the schedule. Due review still applies the Leitner intervals and records answer statistics.

A review card can prime the coach from either side. Before the flip only its front is included and the prompt asks for guidance rather than the answer; after the flip both sides are included. The action binds the card's project/book and only fills the conversation input, leaving the review queue and schedule untouched.

Mastered cards stay visible in the catalog but leave the due queue, custom practice, and direct `reviewCard` writes. After flipping a card, either review mode can mark it mastered through `editCard`: this is a status action, not a rating, so it does not move the Leitner box or due date, increment answer statistics, or extend the round's streak. The round summary lists mastered cards separately. Restoring a card makes it active again. Favorites never affect mastery or scheduling.

Records lists station questions inline. Opening an answer preserves its schedule. Add cards offers conversation and photo input, and source photos load when opened. Project switching is part of the project tool. The prompt names the current station and the coach reads its points on demand.

## Alternatives considered

**A second tool, UI, or queue.** Both surfaces use the same components, library, and review schedule.

**A copy per station.** A reviewed question would remain due in another station.

**Keep automatically generated choice, cloze, spelling, and explanation modes.** Distractors and prompts assembled from unrelated cards are not reliably useful, especially for formulas and concepts. Flipcards work for every card without inventing answers. Chapter quizzes remain the model-authored assessed path.

**Derive historical totals from the current streak.** A streak cannot show total reviews or total recalls, so the mastery record carries explicit counters with zero defaults for old data.

## Consequences

Project-level cards can precede a learning path. Explicit creation records zero weakness. Reading point details can take an extra call. Missing template fields skip the affected questions. Historical accuracy starts empty rather than being inferred from old schedules. Custom practice is capped at 50 cards per round, and revisiting a mastered card requires an explicit restore.
