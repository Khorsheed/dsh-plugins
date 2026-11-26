# Agent Note: Reconcile the current Session after mobile foreground recovery

Status: implemented

## Problem

Mobile could show a completed Web turn as still running, or a running Web turn as idle. Reconnecting the shared socket restored the carrier but not necessarily the current Session's list state or an already-terminated follow stream. A retained `running` value therefore looked authoritative even while the client was disconnected.

## Decision

Foreground, connection-generation, navigation and presentation signals feed one coalesced recovery coordinator while Mobile layout is active and a Connection generation is ready. A healthy brief interruption need not force a physical reconnect, but it still reconciles state. A request arriving during an earlier read schedules one follow-up pass, and a failed pass can be retried.

Each pass refreshes the official Session list, whose Host baseline corrects `running` in both directions. If the main-view Session has `openState === 'error'`, Mobile acquires and awaits an official `mobileRecovery` reference, then releases it; this retries the shared `Session.open()` and its follow plus Assistant baseline. Healthy open Sessions remain with the official Remote journal's automatic replacement and gap repair. No prompt is replayed and no second event channel is introduced.

While the Connection is not ready, a retained running row in the library reads “等待同步” / “Sync pending” rather than “进行中” / “Working”.

## Alternatives considered

**Reload the whole page on every foreground signal.** This hides the state problem but discards useful client state, repeats startup work and can disrupt active interaction. Recovery now uses the official object layer.

**Poll Session state or create a mobile-only running channel.** Polling adds latency and a second authority. The existing list baseline and follow stream already own these facts.

**Expose a new upstream `resync` API immediately.** The current public retain/open path already retries an errored follow, so no Host change is required for this fix. A separate upstream proposal is justified only if a distinct still-open but unrecoverable case is demonstrated.

## Consequences

Web-originated starts and finishes converge after Mobile returns to the foreground and the Connection becomes ready. Terminated current follows can reopen without a full reload. iOS still provides no background real-time connection guarantee; recovery begins only when the client is active and connected, and a persistent business/open failure remains visible rather than being disguised as success.

Package build and tests pass with 190 passing and two skipped tests. Coverage includes errored-follow reopening, healthy/no-current no-ops, request coalescing, retry after failure, healthy foreground reconciliation without a forced reconnect, and stale running labels.

## Related

The earlier [foreground connection recovery note](2026-09-13-mobile-foreground-connection-recovery.md) still owns physical reconnect timing and the five-second suspension rule. The existing one-click Quick Tunnel and its operational documentation are unchanged.
