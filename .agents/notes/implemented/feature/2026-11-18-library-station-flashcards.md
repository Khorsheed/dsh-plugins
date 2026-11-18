# Agent Note: Library station flashcards

Status: implemented

## Problem

Requesting memory cards was treated as evidence of difficulty. One gloss could only carry one schedule. Opening a station card lost its scope.

## Decision

The cards tool accepts shared question templates and entry fields, or a single front and back. Within a project each entry key identifies one set of fields. The first question stores those fields. Each question retains its own stable ID and schedule. Corrections use a returned ID. The project lock covers the whole batch.

A question can reference multiple textbook/station pairs. Records is the third station tab. Its list and review queue use the same IDs as project review. Legacy sentence and photo links remain discoverable.

Records lists station questions inline. Opening an answer preserves its schedule. Add cards offers conversation and photo input, and source photos load when opened.

Project switching is part of the project tool. The prompt names the current station and the coach reads its points on demand.

## Alternatives considered

**A second tool and queue.** Both workflows use the same library and review schedule.

**A copy per station.** A reviewed question would remain due in another station.

## Consequences

Project-level cards can precede a learning path. Explicit creation records zero weakness. Reading point details can take an extra call. Missing template fields skip the affected questions.
