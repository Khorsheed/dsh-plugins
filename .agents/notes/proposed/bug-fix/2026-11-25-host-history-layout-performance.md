# Agent Note: Reduce Host history layout stalls

Status: proposed

## Problem

An iPad Safari recording of a long conversation showed a 930 ms history-message task and a following 152 ms timer task. JavaScript sampling attributed about 525 ms to Host quote-preview measurement and 147 ms to transcript bottom-follow measurement. The resulting main-thread stalls made the page genuinely unresponsive; Mobile connection notices cannot fix this Host rendering cost.

## Proposal

Submit the [upstream performance report](../../../../docs/upstream-proposals/2026-11-25-history-layout-performance.md) for `QuotePreview` and `ui-chat` scroll restoration. Move non-critical quote truncation measurement out of synchronous layout effects, schedule it after DOM writes, and avoid unchanged state updates. Review bulk-history scrolling so intermediate mutations do not repeatedly force geometry reads and final alignment.

Keep the existing truncation popover, reading-position intent, reduced-motion behavior and reconnect semantics. Evaluate the change with another real WebKit timeline on the same kind of long history, not only desktop Chromium or unit tests.

## Alternatives considered

**Patch Host behavior from the Mobile plugin.** Global monkey patches would create a fragile private API dependency and violate the Host ownership boundary. The change belongs upstream.

**Increase the native loading timeout.** That only permits a slower page and does not unblock the main thread.

**Only virtualize the whole conversation.** Windowing may be valuable later, but it is a larger behavioral change and is not required to evaluate these two measured synchronous-layout hotspots first.

## Acceptance criteria

The upstream change preserves quote and scroll behavior while reducing the recorded long tasks on real iPad Safari. No plugin-side monkey patch or timeout increase is used. The report retains the unlocated `scrollIntoView` sample as follow-up evidence rather than assigning it an unverified owner.

## Risks

Deferred truncation measurement can briefly present an outdated overflow state if not settled promptly. Scroll changes can move a reader who is intentionally above the floor if follow intent is not preserved. Both require behavioral and real-device coverage.
