# Agent Note: preserve completed Codex web-search receipts

Status: implemented

English | [中文](2026-12-01-codex-web-search-receipts.zh.md)

## Problem

Codex 0.172 records WebSearch items with a query and a completed search action. Both the app-server adapter and the one-shot NDJSON fold discarded those fields. The shared mirror then interpreted the missing result text as an interrupted call, even though Codex had completed the search and the neighboring room invitation had succeeded.

## Decision

Map the primary query and search action into the normalized tool line on both transport paths. The exec stream obtains its query from the action; the app-server item also carries a top-level query. Preserve a provider-reported failure flag. The action is the receipt available to this integration, not a claim that Codex exposed raw search hits.

A call with neither query nor action still uses the existing interrupted-result placeholder. This fix does not change actual missing-result handling or Room dispatch.

## Alternatives considered

**Mark every WebSearch successful without a result.** Rejected because it would hide genuinely interrupted calls.

**Copy a successful-looking search answer into the result.** Rejected because the provider did not supply that answer; the recorded action is the honest receipt.

**Treat the red Room timeline as a host or invitation failure.** Rejected by the paired events: `room_invite` returned a successful result, while WebSearch had been mirrored incorrectly.

## Consequences

Completed searches show their query and recorded action instead of a false interruption. True missing results remain visible as errors. The shared mirror's contract stays unchanged.

## Testing

Adapter tests cover app-server `webSearch` and exec `web_search_call` fixtures with the real query/action structure. Existing mirror tests retain the interrupted case. The evidence came from the affected member's rollout, not from inferring a cause from the red UI label.
