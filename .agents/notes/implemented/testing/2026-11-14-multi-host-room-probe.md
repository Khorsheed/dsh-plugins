# Agent Note: Isolated multi-host Room feasibility probe

Status: implemented

## Problem

The collaboration client risks duplicating the native frontend while tracking a fast-moving host. We need evidence that one frontend can read and write separate hosts through native typed clients and reuse an existing plugin component before choosing a larger architecture.

## Decision

Keep an unpublished experiment under `packages/room/dev/multi-host-probe`. Its default run starts two isolated loopback hosts on ports 3196 and 3197 with the same SessionId, three independent Connection/Registry/Gateway client roots, and separate authenticated non-owner test Peers. The original GameTab receives a connection-bound API object. A small discussion view exercises the existing Room journal through the [host-authorized discussion input](../architecture/2026-11-09-room-authorized-discussion-input.md).

No shared global transport is retargeted. The adapter uses an explicit method allowlist, fixed host/actor identity, server-derived authors and host-specific credentials. A lab-only NDJSON feed forwards game changes and discussion revisions. Runtime data and credentials stay under ignored `lib/`; the runner stops only its own child processes. This is not installed into the production profile and changes no upstream host source.

An explicit `start:agent` mode mounts the existing local-agent core and selected Codex/Kimi provider in the cloud fixture. It copies the configured endpoint credential and ordered model list into the isolated scoped home and removes the copied credential on shutdown. Alice and Bob may target only Builder; a Viewer identity cannot enqueue execution. The existing Room engine owns the queue and child-session continuation. A small monitor reads real execution edges, tool metadata and replies; it introduces neither a scheduler nor synthetic model outputs.

## Alternatives considered

Embedding a remote page would not test native component reuse or host-scoped service identity. Rebuilding the complete collaboration client would spend effort before establishing the central seam. Using a mock game store would not prove that existing game writes and subscriptions work with the real Gateway.

## Consequences

The experiment is not a shipped collaboration package. It imports the internal GameTab source because no public component export exists. Its credentials and change feed are experiment adapters, not production membership or native Session streaming. Several GameTab actions deliberately fail as outside the probe. Game localStorage keys remain project-only; equal project IDs across hosts still need a namespace design.

The default run calls no model. The opt-in run tests two humans sharing one Agent and project; it does not establish safety for multiple Agents writing simultaneously. Cold recovery, TLS/OAuth, plugin-version negotiation and the complete native timeline remain separate acceptance gates. A passing probe supports a small host-scoped client composition, not a claim that arbitrary native plugins are multi-host safe.

## Testing

The repository build and Room's 63 files / 741 tests pass on the local rc.3 host baseline. `pnpm test` inside the experiment drives actual Chromium contexts and records each verified assertion in ignored `lib/results.json`; a failed run must not be reported as a successful browser acceptance. The test intentionally stops its local host, so reruns require a fresh runner.

The browser acceptance passed all eight groups against `0.2.2-rc.3-38a6a5c`: equal SessionIds across isolated hosts, two human authors, original GameTab cloud saving and peer refresh, delayed writes retaining their connection across actor-pane remount, wrong-host/management denial, no remote-page embedding, UI sending after local-host loss plus phone-width cloud access, and zero page exceptions. This verifies game design writes and human discussion only. A probe bug matched `game/changes` as a perpetual notification stream and exhausted browser connections; exact route matching fixed it, and the acceptance now explicitly checks the unary changes call.

`test:agent` separately checks real queued edits, live visibility in two browser contexts, fixed authorship, retry deduplication and the immutable fixture test. Independent Node and Chromium checks verify final game behavior. The first Codex attempt reached its configured endpoint but returned `usage_limit_exceeded` with zero model calls; do not count that as successful Codex editing. After incorporating the latest local main, Room's 63 files / 743 tests pass.

The real-Agent acceptance passed with `kimi-code/k3-256k`: two completed executions share one child session; both viewers observe 18 tool call/result events while work is running; the final game retains Alice's color and Bob's scoring behavior. Node and Chromium independently verify behavior, the check script hash is unchanged, and retry adds no execution. Serialization is proved by durable `local-agent/execution` edges (`start/end/start/end`) correlated to the two dispatch sequences. Room's UI start/elapsed projections have different admission/settle boundaries and produced a false overlap alarm when added; they are not the serialization oracle.

## Native history probe

The opt-in `--native` mode composes the official Connection, Gateway, generated Session Remote and `SessionEventStream` per host/actor. An authenticated lab carrier delegates to public `typertGateway.wireStream.open`, preserves structured Remote failures and supports cancellation/backpressure. It carries the host's actual `$events` generation and `session/follow` frames. The default notification pump is disabled in this mode, and displayed messages derive from the official history window. The client adds no replay algorithm. Each scope retains its own draft across pane remount within the page.

`verify-native.mts` exercises two browser contexts, real network loss, writes by the connected participant, catch-up, exact authors, duplicate-free entries, identical Session IDs on separate hosts and a Gateway-denied ungranted Session. The lab tests do not establish full native timeline composition, Relay authentication/revocation, server restart, refresh-persistent drafts, uncertain-send reconciliation or assistant-token recovery. The separate [journey proposal](../../proposed/architecture/2026-11-14-shared-project-native-journey.md) defines those remaining gates.

Chromium's offline emulation initially left existing HTTP bodies delivering events. Acceptance now combines that offline state with server-side destruction of the authenticated Bob actor's actual lab streams; it requires no offline delivery and a new `session/follow` open. The earlier badge/generation-only check was insufficient and is not recorded as recovery evidence.

Verified on 2026-11-14: five native-stream groups pass, with Bob's `session/follow` opening twice and a second `replace` publication after real response destruction. The offline message is absent until reconnection; final messages are exactly the expected three with Alice/Alice/Bob authorship and unique sequence numbers. An ungranted Session is rejected with `remote-access/denied`/403. Browser exceptions are zero. Scoped Room/game builds and Room's 743 tests pass. The first full-workspace build was interrupted while waiting on the shared generation lock; this run does not claim a completed full build.

The default eight browser acceptance groups also passed again after the native-stream changes.


## Independent native page probe

The opt-in `start:page` / `test:page` uses the original host web page, workspace browser, Room composer and registered game panel. A public footer link opens a separate top-level document; no workspace slot replacement, copied timeline or iframe is introduced. Public `webServer.readResource` renders the opening access snapshot for a non-owner Peer, `clientModules.fetchBundle` serves original plugin bundles, and the Gateway carries real calls and streams. Navigation waits for the native catalog before calling `uiWorkspace.openSession`; retaining a session before that baseline fails.

On 2026-11-14 all six page acceptance groups passed: actual footer-to-new-tab navigation; identical Session IDs with isolated local/cloud history; filtering a real ungranted Session from the native catalog; trusted participant appends appearing live in the original conversation; direct foreign-session stream denial (403); original registered game panel opening; and refresh recovery with the scoped lab cookie. The first group combines navigation and host isolation. Browser page exceptions were zero. Scoped Room build and 743 tests also passed.

This validates the page composition choice, not a finished member product. Room still displays owner-era invite/input controls and does not render the stored human provenance as a distinct author label. Some management plugins request forbidden APIs and receive denials; lab HMR/open-in-app routes are unsupported. Native member sending, full game editing through this page, production Relay authentication, revocation, project-resource isolation and draft recovery are not claimed. The replayable loopback fixture ticket and cookie must not ship as production authentication. Prior real-Agent and stream recovery tests remain separate evidence, not an end-to-end acceptance of this page mode.


## Same-window list takeover probe

Following user review, `start:switch` / `test:switch` explores a plugin-owned aggregate workspace list. It shadows `sidebar.workspaces` at priority -10 while retaining the original registration; disposing only the override restores the native browser. Each group reads the real authorized `session/list` result through the Gateway. This fixture has one allowed Session on each host, deliberately sharing the same Session ID; it is not a general workspace manager.

The initial local-owner-authenticated loopback relay served each destination's original page under `/native-switch/local/` or `/native-switch/cloud/`. That initial version aborted the old page carrier and navigated the current top-level document within the same origin. This is a full document reload, not two browser tabs, an iframe, or a hot swap inside one React tree. Aborting the page carrier before navigation resolved an observed navigation stall with old HTTP streams. The relay preserves raw bundle query strings: adding authentication via URLSearchParams had broken bare module-name queries, so lab authentication is carried in a server-side cookie header instead.

Five navigation/data acceptance groups passed on 2026-11-14: real aggregate catalogs, same-window/same-origin native cloud history without a new tab/frame, a cloud game write plus original game panel, unchanged local project after returning, and restoration of the original list. No browser page exceptions occurred. The probe build and Room's 743 tests passed.

**Draft isolation failed.** After typing `LOCAL_DRAFT_SAME_ID`, the cloud native input displayed that same draft. Native conversation persistence uses `dsh.conversation.<sessionId>` in origin-local storage, without a host/principal namespace. This historical negative result is preserved here. The origin-isolation follow-up below replaces that retained experience; it does not monkey-patch browser storage or claim production readiness. Message sending, attachments, interrupted writes, full sidebar feature parity and a real Desktop run are not accepted. Same-origin navigation fits the audited Desktop navigation policy, but that is source evidence, not Desktop runtime acceptance.

The user requested the instance remain available. The runner is detached, bound only to loopback ports 3196/3197, with its process information and credentials under ignored `lib/`. Stop only those recorded fixture processes. No production deployment or host-source changes are part of this probe.


## Browser origin isolation follow-up

The same-origin draft failure above remains the reason for changing the browser candidate. `start:switch` now serves three distinct loopback origins, one for each fixture `(host, principal)`: `local-alice.localhost:3196`, `cloud-alice.localhost:3196` and `cloud-bob.localhost:3196`. The original document, services and persistence run unchanged at the selected origin; clicking the aggregate list still navigates the same window. The address changes and the document reloads. This uses browser storage isolation, not a Storage monkey-patch or a copied draft serializer. Ordinary back/forward navigation is tested; a page restored from the back-forward cache reloads because its previous connection lifetime was aborted.

The lab relay binds pages and mutations to the exact destination authority and fixture credential. Only the explicitly granted catalog request crosses that boundary. Catalogs settle independently, with a ten-second request deadline and a per-host failure message. The laboratory member switcher deliberately exposes all three disposable fixture identities; it is not account switching, delegation, revocation or production authorization. Admission links contain fixture tickets, which are removed from the address on boot; neither these links nor the relay are release authentication.

The native input's public state blocks list navigation with unsent attachments or an active submission; browser unload also requests confirmation for those states. Acceptance creates a real browser image draft and verifies the list switch stays on the current destination until it is removed. Attachments are runtime-owned objects and are not persisted or transferred. Submission interruption and the unload-confirmation path have not been accepted. A structured quote is inserted through the native public input face and restored alongside the text; this does not claim every reference source or command can restore.

On 2026-11-14, all 12 Chromium groups pass: the two catalogs; image-draft navigation guard; same-window native navigation without a tab/frame; same-ID text isolation; principal isolation plus refresh; cloud game write/panel; unchanged local project; structured quote restoration; usable back/forward navigation; wrong-destination and unauthenticated request denial; one failed catalog with the local host still usable and recovery after reload; and disposal restoring the native list. Page exceptions are zero. The probe build, scoped Room build and all 743 Room tests pass. The scoped build avoids the shared full-generation lock without deleting or bypassing another process's lock. Evidence stays in ignored `lib/switch-results.json` and `lib/switch-test.log`.

The user has no Relay endpoint available and explicitly requested completing the local two-host verification first. Real Relay login, logout/revocation, HTTPS/domain provisioning, arbitrary plugin asset compatibility, uncertain-write reconciliation, full workspace/search behavior and Desktop remain unaccepted. The two backends still run on one machine. The origin arrangement is a verified browser candidate, not a deployed cloud architecture or a finished collaboration package.


## Aggregate workspace catalog

The opt-in `start:catalog` / `test:catalog` extends the browser experiment with the hierarchy **host → Workspace → Session**. Each fixture has three visible real Workspaces (CapCut, Writing and an empty New Project), an ungrouped Room, and a hidden Workspace/Session. The cloud Bob grant can read Writing but cannot create Sessions there. These entities live only under the isolated run directory. The fixture enables the official in-memory Session search index on first search and seeds the current preview-notice acknowledgement in its own profile. Read-only settings/plugin-inventory grants make the original Plugin and Settings entries visible; no management-write permission is added.

Only `sidebar.workspaces` is shadowed. The original brand, New Session, Plugin entry, global navigation and Settings remain native, with their native permission behavior. The catalog uses a lab read endpoint that composes the real filtered `workspace/follow` baseline and `session/list` through the Gateway as the admitted Peer. It never presents the whole cloud machine as a Workspace. There is no exported additive host-group provider or public factory for the native workspace browser, so this small region is plugin-owned; no host component source is copied.

The implemented slice includes per-host Workspaces and ungrouped Sessions, persisted fold state, title and bounded message-content search, per-host failures and retry, same-host native Session navigation, destination-qualified new conversations, and active-host rename/pin/unpin/archive/restore. Cross-host mutations are refused by the relay; creation first navigates to its destination, then waits for native Session and Workspace catalogs before calling `uiWorkspace.openWorkspace`. A consumed navigation intent is replaced by the selected Session address and is not replayed on refresh. The native creation contract may reuse a blank in the selected Workspace; it does not guarantee a new entity on each click. The fixture invalidates access snapshots after native creation so newly granted Session bindings can reach the browser. Search cancellation ignores superseded responses; an unavailable content-search backend still leaves title filtering usable and shows the content-search failure.

The aggregate catalog refreshes on active-host catalog changes, focus and explicit refresh. It does not yet subscribe continuously to the inactive host. Folder selection, Workspace creation/rename/reordering, full native row extensions/context menus, native search shortcuts, fine-grained private/shared badges and narrow-browser interaction coverage remain open. The guarded cross-origin document navigation and lab credentials remain the earlier experiment; this is not a released collaboration package or completed Stage 2 parity. Formal Relay login and Desktop remain deferred by the user.

Eleven Chromium acceptance groups pass: three Workspaces per host plus hidden-resource filtering and ungrouped rows; native shell/New Session/Plugin/Settings retention; fold restoration; title/content search across both hosts; native Session routing and drafts; a Gateway-denied create in Bob's Writing Workspace; cloud rename without changing the equal local Session ID; pin/unpin/archive/restore; destination-qualified native blank creation/reuse without refresh replay; failed cloud catalog with a usable local group and refresh recovery; and restoration of the original Workspace browser. Evidence is in ignored `lib/catalog-results.json` and `lib/catalog-test.log`. Probe and scoped Room builds and all 743 Room tests pass. Earlier source/transport/Agent acceptances stay separate; these tests do not prove real cloud authentication or member message sending.
