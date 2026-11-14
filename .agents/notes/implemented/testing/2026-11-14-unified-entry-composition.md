# Agent Note: One entry composes multiple native host pages

Status: implemented

## Problem

The [single-installation audit](2026-11-14-local-only-collaboration-seams.md) proves remote service access but not a retained selector on the target's native page. The user wants whichever host installs collaboration to manage several targets, with one configuration and a name for the entry itself. Ordinary Session creation must remain independent of optional Room promotion.

## Decision

Add isolated `start:entry` and `start:entry-cloud` experiments under `packages/room/dev/multi-host-probe`. Each starts three hosts; only the designated entry installs collaboration. Entry ports are 3996 and 4097 respectively. Every target gets a separate loopback browser origin on the entry port. Switching reloads the document and preserves native origin-scoped drafts; it is not an in-place transport switch or an iframe.

The entry serves the target's native page through its scoped fixture Peer. Before the official bootstrap resolves, it appends its own collaboration client entry and batch to the target graph when absent. The entry's public bundle service serves that one extension; all remaining resources, access snapshots, streams and RPCs come from the target. No upstream source, production profile or native workspace component is changed. The experiment owns this HTML bootstrap boundary and must reject an unsupported boundary instead of claiming a general native switching contract.

One entry-side `entry-names.json` stores names by configured host identity, using serialized atomic writes. The current entry defaults to “此宿主” and supports rename in the same native Plugins detail page. The collaboration adapter gains optional asynchronous `rename`; successful names remain adapter-owned, without copying them into browser preferences. Failed saves retain the old name, and unloaded adapters cannot overwrite replacements. Target membership and admission are still provisioned fixtures, not a finished connection-management or authorization service.

Room promotion remains exclusively the existing Room tools' responsibility. The carrier forwards `session/create` unchanged. In a fresh workspace the native button creates an ordinary Session, and another click reuses that ordinary blank. Discussion-only Rooms still have `blank: true` and may be reused by the native button. This is a separately reproduced host/Room compatibility gap, not automatic promotion by collaboration.

## Alternatives considered

**Require collaboration on every destination.** This fails the user's single-entry configuration requirement.

**Rewrite all creation requests whose reuse candidate is a Room.** Rejected after inspecting native navigation: restoring an existing blank Session also uses `session/create`. Removing its candidate in a generic carrier can create an unwanted replacement when reopening a Room. The experiment does not retain this workaround or mutate Room logs to fabricate nonblank history.

**Hot-swap the installed connection or rebuild the list.** Neither is needed to test entry composition, and the preceding audit found no public target-switch operation. Keeping full document navigation preserves native component ownership and avoids draft-key collisions.

## Verification

Both local-entry and cloud-entry Chromium runs verify installation topology, rejection of unauthenticated metadata reads and cross-origin writes, entry rename, centrally visible names on both targets, native history/workspace actions/settings, same-ID draft isolation, the known Room-reuse gap, and ordinary Session creation/reuse. The browser has one application tab, no iframe and no uncaught exception. Connection-store tests cover successful adapter rename, failed persistence and late completion after unload. Room build and its 743 tests pass. No model call is performed by this new composition experiment; earlier real-Agent results belong to the separate retained conversation fixture.

## Consequences

The one-entry topology is technically demonstrated on host `38a6a5c965a` (`0.2.2-rc.3`), with unchanged native UI, but this is still architecture validation. The installable package alone does not yet provide this carrier or registry. It adds a typed rename capability for adapters; ordinary manually saved addresses remain per-browser preferences.

The bootstrap splice has maintenance cost. Cross-version graphs, live graph replacement/HMR, remote assets and redirects beyond the fixture, real Relay login/refresh/revocation, principal isolation, arbitrary target enrollment, and Desktop are not validated. Fixture admission is not transferable production authentication. New Session must stop selecting a Room as a reusable blank without breaking Room reopening; this belongs in the upstream-change path, not a local host fork. Production 3080 remains untouched and its reported creation issue is not claimed fixed.
