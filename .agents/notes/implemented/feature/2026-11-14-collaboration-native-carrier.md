# Agent Note: Carry native target workspaces through one installed entry

Status: implemented

## Problem

Saving a target-issued credential alone does not deliver the promised same-window workflow. Navigating directly to a target loses the entry selector; replacing the workspace browser would duplicate native operations. A shared browser origin also mixes host-local drafts and navigation state.

## Decision

The entry serves the selected target's original document, modules, native HTTP endpoints and native multiplexed WebSocket through a [dedicated loopback listener](../bug-fix/2026-12-25-collaboration-view-listener.md). The target needs no collaboration installation. The original New Session, workspace tree, search, menus, settings, conversation and Room integrations remain their native implementations. A public transport override maps native assets and fetches onto the mounted carrier. The entry extension is added to both the initial module graph and every target HMR graph; composing only initial HTML fails because HMR removes entries absent from its authoritative snapshot.

Each target opens at a distinct `machine-<id>.localhost` origin on that listener’s ephemeral port. Full-document navigation in the same tab isolates native browser storage without replacing storage APIs. This implementation admits only loopback HTTP entries and root-mounted native targets; public TLS/domain routing and Relay remain a later gate. A cloud host can become an entry only after that routing gate is implemented, not merely by installing this local acceptance build.

The entry's native owner-only open route issues a one-use, origin-bound, 60-second handoff. The isolated origin exchanges it for an HttpOnly, SameSite=Strict, path-scoped eight-hour admission and removes the handoff from the URL before loading the app. Target owner cookies remain in the entry credential provider. Each forwarded request resolves that stored grant again. Only the registered target origin is reachable; browser credentials, upstream cookies and redirects are not forwarded to the browser. Foreign Origin requests and unauthenticated views are rejected. Active HTTP streams and WebSockets are closed on disconnect/removal or the earlier admission/grant expiry. Revocation does not cancel an Agent task already accepted by the target and never automatically resends it.

Returning across sites first loads a credential-free entry document, then navigates to the native owner-protected open route. This preserves native Strict-cookie semantics without weakening the cookie. A remote view can select destinations and return to management; its admission does not authorize the entry's registry or credential APIs. Entry restart invalidates ephemeral browser admissions; reopening from the authenticated entry restores access using its persisted target grant.

## Alternatives considered

**Install the selector on every target.** This defeats the approved single managed entry and duplicates configuration. Target Room/local-agent packages still provide their own capabilities, independently of collaboration.

**Repaint the workspace browser or embed a remote page.** This adds UI parity work and does not by itself solve native storage isolation. Keep the original top-level document and public service seams.

**Share one origin with separate URL prefixes.** Native storage keys are not host-qualified. Separate origins provide a browser-enforced boundary; a path is not that boundary.

**Implement a second RPC/stream protocol.** The native HTTP and WebSocket carrier already handles conversation state. The plugin forwards it instead of reproducing session execution or response reconciliation.

## Verification

Package tests cover origin binding, one-use handoffs, expiry, revocation, graph preservation/HMR composition and safe bootstrap encoding alongside registry and authentication cases. Browser checks exercise same-window switching, native ordinary Session creation, draft persistence/isolation and return navigation. Real-model checks require actual files on the selected target, absence of those files on the entry, refresh and follow-up editing. Existing Room tools promote that Session; a real Kimi member writes the target project and continues through the original child composer after refresh.

Control checks cover selected-target credential writes, native model/preset/permission settings, owner-cookie separation, anonymous/foreign-origin denial, refusal of entry administration from a view, active WebSocket closure on disconnect and fresh admission after reauthorization. Acceptance uses two isolated persistent native hosts with normal Room/local-agent packages, not synthetic participants or a target-side collaboration probe. The scripts intentionally click native navigation: the earlier demonstration's `#session` URL handling is not a host contract.

## Consequences

The local browser delivery supports the first hands-on gate in the [development plan](../../proposed/architecture/2026-11-14-shared-project-native-journey.md#delivery-and-user-acceptance). It is owner management of one's own development machines. Independent human participation, trusted authorship and project-scoped member permissions are a separate delivery; a target-owner grant is not a Room invitation. Public Relay, path-mounted targets and Desktop are unverified. No upstream source changes, production deployment or publication are included.

Native bootstrap/transport and HMR are compatibility-sensitive seams, tested against host `38a6a5c965a` / `0.2.2-rc.3`. An unsupported bootstrap fails visibly. Entry bundle changes need a page refresh unless a target graph update arrives. The known discussion-only Room blank/reuse gap remains; normal parent turns followed by existing Room promotion are the accepted path. Native attachments and uncertain submissions retain the selector's navigation guard; arbitrary attachment persistence and browser history recovery remain outside this gate.

A public HTTPS target and a local entry derive different module revisions from filesystem timestamps even for the same release. When the target already provides the collaboration client, its native row and batch handle that page. The entry supplies its bundle only for a target without the client. The same rule applies to HMR graphs.
