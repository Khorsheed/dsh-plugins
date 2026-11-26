# Agent Note: Remove idle Whalesong layout measurement

Status: implemented

## Problem

The Whalesong sidebar overlay measured its DOM anchor every second and immediately after mutation bursts. On a large iPad conversation, one such timer read caused about 152 ms of synchronous layout work after history rendering. The measurement ran even when the page and anchor were unchanged, adding avoidable stalls to an already busy main thread.

## Decision

The overlay no longer starts an interval. Mutation records schedule one measurement in the next animation frame, with a zero-delay fallback where animation frames are unavailable. Window resize keeps its explicit synchronous re-anchor, and the public `sync()` test/owner path remains available.

Overlay mutations do not schedule another measurement. Position and visibility writes are skipped when unchanged, and disposal cancels a pending frame or timeout as well as the observer and resize listener. The existing wordmark/fish anchors and missing-anchor fallback remain unchanged.

## Alternatives considered

**Poll less frequently.** A slower timer still forces layout on an idle page and remains late when the sidebar actually moves. Event-driven frame scheduling removes idle work without making the fallback less reliable.

**Observe only element size.** A sidebar can move the logo without resizing it. DOM mutations and window resize remain necessary for position changes.

**Remove the overlay on Mobile.** That would hide the performance cost by deleting a user-facing feature rather than fixing its unnecessary work.

## Consequences

There is no once-per-second layout read and no immediate measurement inside mutation delivery. DOM-driven re-anchoring can wait one frame; direct resize and explicit sync behavior is unchanged. This removes the plugin-owned timer hotspot from the recording but does not address the Host's quote measurement or transcript scrolling costs.

## Testing

All 96 Whalesong tests pass. The overlay regression covers absence of an interval, one-frame mutation coalescing, no measurement before the scheduled frame, no self-triggered follow-up, anchor replacement and existing resize/fallback/disposal behavior.
