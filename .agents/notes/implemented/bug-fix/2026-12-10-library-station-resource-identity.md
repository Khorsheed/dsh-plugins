# Agent Note: Scope station mastery to its textbook

Status: implemented

## Problem

Roadmap node ids are only unique within one textbook. Two textbooks in the same project can both have an `s18`, but mastery selected original papers by `nodeId` alone. A failed differential-equations quiz on the calculus textbook's `s18` therefore appeared as two open misses on the linear-algebra textbook's `s18`. Project totals, retake creation, chapter-paper selection, and point-change attribution shared variations of the same ambiguity.

## Decision

A station assessment is identified by its `(resourceId, nodeId)` pair. `stationMastery` requires the roadmap's primary resource id explicitly, including `undefined` for a genuine project-path station, and selects original papers by both fields. Retakes still read the whole project ledger, but a verdict counts only through an `origin` paper belonging to that pair.

Every client and service caller passes the roadmap resource. The chapter quiz lists papers for the same pair. A new station quiz persists the resolved roadmap resource when the caller supplied only a unique node; an ambiguous node-only write is refused instead of guessing a textbook. A new paper supersedes only papers on the same textbook and station. Project-wide retakes collect distinct station pairs before calculating and ledgering point changes, so equal node ids on two books do not collapse into one.

Existing attempts are not rewritten. A historical retake with an erroneous scope cannot move a station unless its question origins actually belong there.

## Alternatives considered

**Filter only the route badge.** This would hide the reported symptom while leaving project totals, retake creation, paper replacement, and coach-facing mastery wrong. The shared attribution path is fixed instead.

**Make node ids globally unique.** Existing ids are already persisted in routes, assessments, and events. Rewriting them would add a migration without removing the need for resource-aware queries, so the composite identity stays explicit.

## Consequences

Textbooks can keep simple repeating node ids without sharing questions or mastery. Scope-free project-path stations remain supported by passing an explicit undefined resource. A node paper without a resource is distinct from a textbook-bound paper rather than being guessed into every matching node id.

## Testing

Regression coverage uses two textbooks with the same station id, foreign failed papers, retakes scoped to the wrong textbook, project-wide retakes, and same-id point-change events. The production incident data is replayed read-only to verify that linear algebra has no open misses while calculus retains its two.
