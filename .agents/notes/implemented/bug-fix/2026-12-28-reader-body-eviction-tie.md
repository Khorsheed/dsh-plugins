# Agent Note: Preserve the later body when eviction timestamps tie

Status: implemented

## Problem

The Reader body budget sorted cached annotations by `fetchedAt` only. When two writes shared the same millisecond, stable sorting preserved their original insertion order, so the older body was retained and the newer body and its exact-fit translation map were evicted. A fast CI run exposed this as `getEntryTranslation(e1)` still answering the old map after the newer `e2` body arrived.

## Decision

Reverse insertion order before the newest-first sort. Equal timestamps now retain the later write, matching the budget's intent. The change affects selection only: the persisted schema, body bytes, and global sentence memory are unchanged. Evicting an old body still removes its entry-specific translation map.

## Alternatives considered

- **Sort by entry id**: rejected because lexical ids do not indicate recency.
- **Depend on timestamp increments**: rejected because millisecond timestamps legitimately collide during bursts and fast test runs.
- **Change the test to tolerate either body**: rejected because the budget explicitly promises newest-first retention, and the old behavior violates it.

## Consequences

Rapid successive writes preserve the correct article and its matching translation. Older bodies are still evicted with their maps, while the independent global translation memory remains available. The regression test uses identical timestamps so it no longer depends on machine speed.

## Testing

The Reader package's standard build and full test commands cover the new pure-store regression and the existing service-level eviction case. The branch also runs the repository's scoped merge gate, and the required GitHub `gates` job checks the merged change.
