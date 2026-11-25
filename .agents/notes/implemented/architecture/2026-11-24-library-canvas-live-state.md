# Agent Note: Baseline-first live state for Library and Canvas

Status: implemented

## Problem

The library quiz read the current Sitting and the assessment's Attempt history every three seconds, and the shared Canvas board read the complete board every 1.5 seconds. Most reads found no change, while payload and host work grew with history or board size. A shared real-time mechanism was needed, but making local-agent's aggregated member feed the first template would mix snapshot recovery with multi-member subscription semantics.

## Decision

Library and Canvas independently use baseline-first Remote streams. Each stream emits only change metadata. Library sends a SHA-256 fingerprint of the current Sitting and the latest Attempt's id and timestamp, so same-millisecond reviews cannot be missed. Canvas sends the bound canvas id and its filesystem version, including binding, archive and deletion changes. Full Sitting or Attempt history is read only when its version changes; the full shared board is read only when its identity or version changes.

Both browser halves use the host's `$stream` supervisor for physical carrier replacement and accept each new baseline. A raw iterable remains available when the supervisor is absent. A terminal stream failure or normal end starts the existing timed read; a healthy stream stops that timer. The wrappers import Gateway types only, so no second Gateway runtime or error class enters a client bundle. No upstream host change, plugin-to-plugin runtime edge, shared event bus or minimum-host increase is required. Canvas defines its supervised `followSharedBoard` as an own data property with `Object.defineProperty`, so activation never assigns through an inherited Remote Proxy `set` trap.

The two small wrappers deliberately remain package-local while these first protocols prove their behavior. Library uses its existing successful-mutation `onChange` notification; Canvas notifies after versioned writes and binding changes. A shared source-plane helper can be extracted after another consumer demonstrates a real need rather than forcing local-agent's aggregated model onto these snapshots.

## Alternatives considered

**Keep full polling.** Rejected because its cost is independent of actual changes and grows with Attempt history and board size. Timed reads remain only as the compatibility path.

**Start with local-agent.** Rejected because its per-member baselines, transient output, configuration and directory feeds require a different recovery discussion. Library and SharedBoard are single-object, versioned examples with direct acceptance criteria.

**Use a custom `$on` event or a new shared transport.** Rejected because plugin events still require the upstream allowlist, while Remote streams already work on the current host. No second WebSocket or session protocol is introduced.

**Import the Gateway carrier error into each bundle.** Rejected because the client purity gate correctly forbids duplicating that runtime identity. Physical failures are retried by the host supervisor; ordinary stream termination falls back to polling instead.

**Assign the Canvas follow override through `Object.assign(Object.create(remote), …)`.** Rejected after real-device activation exposed the inherited Proxy `set` trap: a falsish trap result throws in an ES module and stops the complete Canvas entry, including ordinary sessions. Explicit property definition preserves method inheritance without that assignment path.

## Consequences

A healthy stream removes the recurring business RPCs rather than merely shortening their interval. Reads and payload now follow real changes, and a reconnect has an explicit authoritative baseline. The implementation does not claim that all temporary process state survives a host restart; the baseline is the recovery point.

Polling has not been deleted, so older hosts, passive clients and terminal failures retain the previous behavior. Normal operation and polling do not run simultaneously. Attempt history is still read on an actual attempt change, not on every timer tick.

## Testing

- Library: build and 277 tests green, including Sitting/review/settlement frames, selective entity reads, no timer during streaming, failure fallback and a real `RemoteStream` physical reconnect.
- Canvas: build and 585 tests green, including bind/edit/rebind frames, version-only board reads, failure fallback and shared-board writes. Real `apply()` activation covers both ordinary and member compositions with a Remote Proxy whose `set` trap returns false; shared-board read/write/fallback cases run through the same refusing Proxy.
- The earlier full-worktree baseline build exceeded five minutes during an unrelated package; the changed packages subsequently built successfully with their scoped Remote generation. Real browser multi-client latency and production QPS remain to be measured during deployment acceptance.
