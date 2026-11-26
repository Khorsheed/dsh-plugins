# Agent Note: Coalesce conversation history reads across reconnects

Status: implemented

## Problem

Cold history rendering mounted every Turn-tail card at once. The file-preview cache remembered only completed responses, so concurrent cards for one session issued identical `turnFiles` RPCs; an iPad Safari recording contained 19 such calls in 24 ms. Turn-summary cards also started a 1.5-second settle read regardless of an older read still pending or the Host connection being down, producing another request burst during a transport failure.

## Decision

The file-preview loader keeps one in-flight Promise per session beside its completed per-turn cache. Every concurrent card awaits that Promise and pins its requested empty turn after the shared response merges. A previously unseen turn requested after completion still starts a fresh read, preserving report growth.

The shared Turn-summary reader accepts the Host's structural connection-state source, probed by the game without a new package dependency. A card has at most one active read. Its settle timer and write notifications mark a required read instead of overlapping the active one. Disconnection cancels the settle timer; recovery coalesces pending and settle requests into the next read. A request already in flight may finish rather than being aborted and blindly replaced. Without a supplied connection source, the library retains its connected-read behavior.

## Alternatives considered

**Use `navigator.onLine`.** Browser network reachability does not describe the Host WebSocket generation. The public connection-state source represents the actual transport loss seen in the recording.

**Delete the settle read.** A game report can become complete shortly after the Turn-end event. The delayed read remains, but is serialized and suspended while disconnected.

**Add a batch Turn-report RPC or abort every old request.** A new Host wire contract is unnecessary for the observed duplicate-file reads and timer overlap. Existing per-Turn reports remain separate; the reader coalesces only work requested by the same card.

## Consequences

Nineteen concurrent cold `turnFiles` calls for one session collapse to one, while later unseen Turns can still refresh. Summary reads no longer overlap because of the settle timer, and offline periods do not create timer-driven retries. Recovery still refreshes each visible Turn summary, so this change reduces avoidable pressure but does not claim to repair Quick Tunnel or large-history rendering costs.

## Testing

The file-preview suite passes 234 tests, including concurrent cold reads and a later unseen Turn. The agent-nav suite passes 20 tests, including offline gating, recovery and non-overlapping settle reads. The game suite passes all 108 tests after connecting the structural Host state source.

## Related

The [foreground session recovery note](2026-11-24-mobile-foreground-session-recovery.md) owns session-list reconciliation after reconnection. This note owns the independent Turn-tail request lifecycle.
