# Agent Note: Keep new quizzes out of their own supersession chain

Status: implemented

## Problem

`putQuiz` persisted a new station paper before marking older papers as superseded. The replacement scan included the new paper itself, so every new station paper could record `supersededBy` equal to its own id. A self-replaced paper is absent from the live-paper filter even though it is the newest paper. Existing self-links also remained after the write path was corrected.

## Decision

The supersession scan skips the new paper's id and updates only older live papers on the same textbook station. Assessment normalization treats a self-reference as absent for quizzes, retakes, and practice rubrics; a genuine reference to a different replacement remains unchanged. Historical self-links therefore read as a current paper without a bulk data migration, and a subsequent read-modify-write persists the normalized shape.

## Alternatives considered

**Persist the new paper after the supersession scan.** This would prevent new self-links but would do nothing for existing records and would change more write ordering than necessary. Excluding the new id plus repairing the invalid shape on read covers both directions.

**Rewrite every affected production assessment.** A bulk migration is unnecessary because self-reference has no valid meaning. Normalization repairs reads without touching attempts or requiring a production data rewrite.

## Consequences

A newly created paper remains the current paper, while its predecessor points to it. Existing self-linked papers rejoin the live-paper set instead of relying on the latest-paper fallback. No question, answer, or attempt content changes.

## Testing

A service regression writes two consecutive papers through `putQuiz` and checks that the first points to the second while the second has no replacement. Store normalization coverage checks both an ignored self-link and a preserved link to a different replacement.
