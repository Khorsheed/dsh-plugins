# Agent Note: Codex compaction and usage fidelity

Status: implemented

English | [中文](2026-12-15-codex-compaction-and-usage-fidelity.zh.md)

## Problem

Codex 0.172 writes rich compaction records, but the live driver kept only a completion timestamp and marked usage unrecorded. Context Lens then showed 0.0s, no summary and no spend, and could relabel an automatic compaction as a manual `/compact`. Its special post-compaction checkpoint could also overwrite the previous context size with zero.

Usage accounting lost two real calls: automatic compaction and calls whose items had no transcript mapping. A production round's 228,998-token gap decomposed exactly into 179,169 for compaction and 49,829 for an `ImageView` call. The host subagent card's standard `tokenUsage` projection could not see either, while the room's CLI total still included them.

## Decision

Recover compaction facts from both the app-server stream and the rollout. `item/started` / `item/completed` supply actual intervals; the rollout's `token_usage_record`, `compacted` and `item_completed` supply usage, summary and final timing. A checkpoint whose billing buckets are all zero but whose `total_tokens` is positive is treated as the post-compaction context size, never as spend or as a zero pre-compaction reading.

Write automatic compactions as usage-host steps so the host's standard `tokenUsage` projection includes them. The `local-agent/compaction` fact carries an optional `mirror: { turn, step }` link. Execution readings exclude that linked step from ordinary call usage, while Context Lens folds only the compaction request. Manual compactions use the same rollout read-back without inventing a turn.

Map `imageView` to a real tool receipt. Any other call with usage but no mappable blocks still writes an empty-content usage-host message rather than dropping the call. Room usage shows ordinary calls and compaction calls separately and includes both in the CLI-total check. Context Lens preserves `source: auto/manual`, and a zero interval with no actual timing reads as unrecorded duration rather than 0.0s.

## Alternatives considered

**Mark compaction with `source.kind = 'cli-compaction'.** Rejected: the host's assistant source contract permits only `model`. The optional mirror link avoids any host schema change.

**Count usage only on `local-agent/compaction`.** Rejected: the host projection would still undercount the card. A standard usage-host message is already an accepted event shape, and the mirror link prevents double counting.

**Take the last token notification as compaction usage.** Rejected: it can be the special zero-billing checkpoint. The last valid usage record inside the compaction interval is required.

**Treat every unmapped item as invisible.** Rejected: visible tools such as `view_image` get a receipt, and unknown future items still retain their usage without inventing content.

## Consequences

Codex automatic compaction now exposes actual duration, usage, summary, before/after context sizes and its automatic source. The room no longer reports an unexplained gap for a recorded compaction, and the host card can account for usage-only calls without a plugin-specific projection.

The paused redesign of multi-execution Agent views is unchanged: no execution-note grouping or new participant surface was added.

## Testing

The Codex suite replays a 0.172-shaped automatic compaction: 80,983 ms, 176,218 uncached input tokens, 2,951 output tokens, a summary, before/after context sizes and a linked usage-host step. Other cases cover manual compaction, an unmapped item with usage, and `ImageView`.

The local-agent suite covers mirror-link exclusion; Context Lens covers one compaction request rather than two usage-bearing requests and keeps automatic sources. Room tests cover separate compaction display and reconciliation. All affected package suites and their scoped builds pass.
