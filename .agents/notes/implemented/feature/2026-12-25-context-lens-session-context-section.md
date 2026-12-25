# Agent Note: put live context occupancy in the session panel

Status: implemented

English | [中文](2026-12-25-context-lens-session-context-section.zh.md)

## Problem

Users need to see the current session's context occupancy beside the conversation. Context Lens already inspects individual model requests, but opening it is a separate diagnostic workflow, and its session-header button is easy to miss. A second current-context view inside Context Lens would repeat the same composition and message-reading UI while introducing a different snapshot meaning.

## Decision

Context Lens contributes one `conversation.session.panel.section` card after Environment. It reads the official `contextPressure` projection for next-request occupancy and route capacity, and `contextBreakdown` for the three live composition buckets: system prompt, tool definitions and messages. The occupied bar uses provider-anchored occupancy; the estimated buckets determine only its color proportions and the approximate row figures. The card appears only after both usage and capacity are known.

"View details" calls the existing `openLatest(sessionId)` path and opens the current Context Lens at the latest turn's main-scope request. The Lens keeps its request/timing views, `CapturedRequest` semantics and Remote protocol. The session-panel overlay closes after navigation. The old session-header Lens utility is retired, while each answer's per-turn action remains.

"Compact context" appears only when the session's command catalog contains `/compact`. Execution goes through that official command, including its structured error result. Missing projections, panel slots or command capabilities remove only the affected card or action.

The `ui-conversation` dependency leaves with the retired header utility. The optional `ui-session-panel` capability replaces it; hosts before 0.3.0-rc.2 omit the card without affecting the other entries.

## Alternatives considered

**A third current-context main view beside Requests and Timing.** Rejected: current context and request composition share most of their UI, so this creates two overlapping destinations.

**A current snapshot inside the existing request view, with shared message details.** Rejected after prototyping: it mixes next-request occupancy with historical usage, cache and response diagnostics, and makes turn/request navigation harder to explain.

**Keep the session-header Lens button.** Rejected: the session panel's View details action owns the same session-level destination with more useful surrounding information. The per-turn button remains because it addresses a different request.

**Maintain a separate live projection with six or more role-level categories.** Rejected: replacement and compaction would require per-node category bookkeeping. The official three-bucket projection already supplies the needed incremental live overview; fine-grained message categories stay in the existing request detail.

## Consequences

The new surface is deliberately small: live occupancy and three composition rows in the session panel, existing request diagnostics in Context Lens. Three estimated categories are not presented as a provider-exact total. Older hosts lose only the optional card. Request capture remains read-only; compaction happens only after an explicit user action through the official command.

## Testing

The clean package build and 409 tests pass, with two environment-dependent tests skipped. Plugin independence, panel rules, repository hygiene and note-format checks pass. A real 0.3.0-rc.5 host verifies the live card, header-entry removal, existing latest-request and per-turn navigation, successful compaction with live figures, and the 390px overlay-to-Lens path. See [the acceptance record](../../../../docs/acceptance/2026-12-25-context-lens-session-context.md).

The full gate reaches the repository-wide test phase and then stops on the pre-existing `canvas-novel/tests/preset-scope.spec.ts` use of `fileURLToPath` without an import. The same defect is present on main; this change leaves that package and its tests untouched.
