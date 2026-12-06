# Agent Note: Attention-aware agent navigation

Status: implemented

## Problem

Every live write destination could open its panel once the 20-second interaction window expired. That made routine imports, exports, reconciliation and configuration saves as disruptive as plans, quizzes and proposals that needed immediate user action. Long-running editing, playback and review tasks had the same timeout problem as quizzes. Canvas also collapsed the global session list on mount, surprising users and repeating after a reload. Adding a separate follow predicate to each plugin would make this behavior increasingly difficult to operate and review.

## Decision

Automatic navigation is opt-in at the shared destination layer. An explicit open or delivered result carries `follow: 'always'`; a result awaiting user action carries `card.awaiting: true`. Every other destination is informational and remains a conversation card with its ordinary write notification. `decideFollow` enforces this once, before the existing off-screen, role, width, interaction and per-turn guards, all of which still apply to either eligible kind. Package producers declare semantics; they do not implement their own filtering.

Current declarations preserve project/work opens, lessons and manuscripts, the first playable game version, and room desk opens. Plans, quizzes, retakes, proposals and asset drafts use `awaiting`. Routine publication after the first game version, imports, export queues, reconciliation, comments, duplicate snapshots and profile saves are informational. Reader remains cards-only and datasets retain their explicit review-card door.

The shared `holdInteraction()` helper renews the page-wide busy mark until stopped. It now backs the existing quiz and running-game guards, uncommitted game tuning and element/design inspection, canvas card drafts and manuscript edits, dirty novel chapter edits, video playback and pending-proposal review, and asset draft/account review. Task state determines the hold; a longer timeout is not needed.

Canvas no longer collapses the left session list or any other global navigation surface. Users retain their own layout controls. This supersedes the remaining one-shot collapse in [canvas M3.1](../feature/2026-09-17-canvas-m3-1.md), while preserving that note's rejection of forced fullscreen.

## Alternatives considered

**Keep following every destination and mark only the worst offenders.** That preserves an interrupt-by-default model and makes every future write tool a potential new interruption. Informational-by-default is the safer operational default.

**Add a `shouldFollow` function to each package.** This would encode the same policy inconsistently, repeat tests and make global review harder. The shared rule consumes only destination metadata and the common hold.

**Increase the 20-second timeout.** Any fixed duration still expires during a long task and changes behavior for panels that are merely idle, not busy. Lifecycle holds distinguish those states.

**Keep the one-shot session-list collapse.** One-click restoration does not make an unsolicited global layout change harmless, and the in-memory dedupe did not survive reloads. Manual layout control is predictable and costs no recurring code.

## Consequences

New write tools are informational unless they explicitly declare a delivered result or an awaiting user action. Older unmarked destinations degrade to cards rather than interrupting, while their addresses and explicit doors remain valid. A `follow: 'always'` declaration never bypasses the shared safety guards. Plugin maintenance shifts from custom navigation logic to reviewing a small destination declaration and, where needed, one lifecycle hold.

## Testing

The shared suite covers destination parsing, informational versus delivered/awaiting decisions, live follower behavior and hold renewal/stop. Package nav-line specs pin the inline host-side serializers, room desk specs pin explicit opens, and the existing canvas, novel, game, video, library and asset suites exercise the affected surfaces. The full workspace build and scoped pre-merge gate cover all touched packages and bundle consumers.
