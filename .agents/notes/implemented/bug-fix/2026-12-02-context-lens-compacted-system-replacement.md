# Agent Note: accept post-compaction system replacements in Context Lens

Status: implemented

English | [中文](2026-12-02-context-lens-compacted-system-replacement.zh.md)

## Problem

A long session could show only `2 / 2` and then fail with `Invalid context surface replacement at event 1533`. The log's official statistics still counted every turn. Event 1493 compacted away a range containing system message 469; event 1533 later replaced that same prompt. Context Lens required every replacement target to remain in its in-memory surface and rejected the whole log. Its switcher also preferred the loaded ordinal count over the log's `range.last`, making a loaded window look like the complete session.

## Decision

Keep strict range-order and missing-target validation for ordinary messages. For `system/message` only, reconcile a later replacement whose source was already removed by compaction: splice remaining endpoints when present, or append the new prompt when the entire target is gone. This preserves the current system content without pretending the missing source exists and without accepting invalid user-message replacements.

Use `range.last` before the loaded ordinal total as the switcher denominator. The numerator remains the selected turn, and unloaded ranges keep their existing load gestures.

## Alternatives considered

**Allow every missing replacement target.** Rejected by an existing regression test: invalid user-message ranges must still fail.

**Ignore the broken log or show only the latest two turns.** Rejected: it would hide valid history and violate the Context Lens decision not to reduce capabilities.

**Use the loaded total as the denominator.** Rejected: a window is not the whole log.

## Consequences

Valid long logs with official compaction and later prompt updates remain readable, with no reduction in inspection behavior. The switcher reports the selected turn against the actual last host turn rather than the captured window size. Invalid non-system replacements still raise the same error.

## Testing

A lane fixture reproduces the 1493/1533 sequence and proves the current prompt survives. A panel fixture with `range.last = 103` and `total = 2` asserts `2 / 103`. The complete user v4 log was also folded directly: 222 completed requests and 45 retained current messages, with no surface error. Existing invalid-range and composition suites remain in force.
