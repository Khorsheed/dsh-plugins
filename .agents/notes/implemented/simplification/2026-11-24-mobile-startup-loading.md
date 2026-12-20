# Agent Note: Measure and bound mobile startup work

Status: implemented

## Problem

Mobile startup forced a current-session Room `getState` read every seven seconds even for ordinary sessions, rendered the entire session catalog, and began optional metadata reads during the initial library render. The client had no milestone timings separating host, network, and mobile work.

## Decision

The browser emits content-free `dsh-mobile:*` performance marks for apply start/end, first layout activation, session readiness, and the first visible library paint. Profiling degrades silently when the Performance API is unavailable.

Current-session Room reads use the existing cache on startup and explicit resume. A confirmed Room retains the seven-second refresh cadence and skips background reads. An ordinary session has no polling timer and is revalidated only after a session change or an explicit resume with a stale cache. Unknown transport failures remain distinct from `not-a-room` and retry with exponential backoff from seven seconds, capped at 30 seconds. Disposal cancels polling, retries, and late follow-up work.

The library filters, sorts, and groups the complete official snapshot but initially renders only 50 rows. Load More reveals 50 more rows. Search and workspace counts still cover the complete result, while query or grouping changes reset the render limit. Derived lists are memoized. Optional title and Room metadata enrichment starts after the first visible paint and continues through the existing IntersectionObserver and two-concurrency queue. The official session and workspace stores remain the only catalog caches.

While the official catalog is pending, the iOS shell requests up to 16 recent titles. The Host requires authenticated owner admission, excludes archives, children, side conversations and known blanks, and reads only cached title and recency projections. No messages, directory paths or credentials are returned. Preview rows use official workspace navigation and disappear on the first authoritative list, even if empty. The preview is never persisted. After 12 seconds the visible list can request one shared refresh and expose a manual retry. Tests cover admission, filtering, navigation and replacement.

## Alternatives considered

**Start with bundle splitting.** The QR dependency and stylesheet remain worthwhile later candidates, but they do not remove repeated Remote reads or excess session DOM. No loader or shared build change is made here.

**Remove Room refresh entirely.** Confirmed Rooms still need current roster state. Only ordinary-session polling is removed; transport recovery remains available.

**Add a virtual-list dependency or a mobile catalog cache.** Paging bounds the initial DOM without a new dependency, and retaining the official stores avoids a second cache invalidation policy.

**Rewrite DOM coordination in the same wave.** Existing stream filtering remains intact, and this wave has no comparative main-thread profile justifying that larger refactor. The detached title-row clone remains as a guard against hiding unknown plugin actions.

## Consequences

Ordinary sessions no longer issue a forced Room read every seven seconds. Real Room refresh timing is unchanged, while metadata can appear one paint later. The initial catalog DOM is bounded without limiting search scope.

Package build and tests pass with 184 passing and two skipped tests. In a real 0.2.2-rc.5 browser composition containing mobile and Room, a 91-session catalog rendered 50 rows initially, exposed all 91 after Load More, reset to 50 after a query, and found a session beyond the initial page. Opening a session retained the original main DOM node. With an ordinary current session, the counted `getState` resources stayed at nine throughout a 16-second observation window. Console and slot error counts were zero.

One local navigation produced all five marks, with library paint at approximately 523 ms; this is instrumentation evidence, not a median or a before/after timing claim. Physical-device, Quick Tunnel, repeated cold/warm A/B timing, DOM-coordination changes, QR splitting, and iOS watchdog changes remain unverified or deferred.

## Related

The earlier [stream refresh note](../bug-fix/2026-10-13-mobile-stream-refresh-cost.md) retains ownership of stream-mutation filtering and unchanged Room snapshot publication.

The native shell starts one owner-only preview read during plugin activation and hands it to the first pending sidebar. Only that instance holds the promise. Navigation disposal, an already-ready full feed or a 30-second expiry releases unused results. The preview uses no persistent cache. The official feed controls navigation and replaces the preview when ready.
