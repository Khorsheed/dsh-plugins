# Multi-host Room experiment

Run `pnpm test:member` after `pnpm test:conversation` for one additional real Kimi request through the original child composer. Alice/Bob may continue the shared member; Viewer sees a read-only explanation. Four additional browser groups verify participant sends, foreign-child denial and the native permission settings catalog. Settings mutations and model changes remain ungranted. This extends the earlier history-only acceptance described below.

An isolated, unpublished experiment for one browser rendering a local Room and a cloud Room with separate typed clients. The cloud is a second loopback DSH process, not a public deployment.

Run with Node 24 and the repository's pnpm:

```sh
pnpm install
pnpm run build
cd packages/room/dev/multi-host-probe
pnpm run build
pnpm start
# In another terminal in the same directory:
pnpm test
```

`DSH_HARNESS` selects the already-built upstream checkout. The runner uses ports 3196 and 3197 and creates isolated profiles, credentials, projects and session storage under ignored `lib/runs/`. It saves experiment-only browser login URLs in `lib/runtime.json` with mode 0600. Neither production HOME nor port 3080 is used. Stop the runner with Ctrl+C. The verification deliberately stops its own local host process; restart the runner to repeat it.

The experiment mounts the existing Room and game packages, public Connection/Registry/Gateway client exports, and generated Room/game Remote descriptors. Three separate Cordis roots serve local Alice, cloud Alice, and cloud Bob. Both hosts deliberately use the same SessionId. No page-global transport is replaced and no remote page is embedded.

The game design pane is the existing `GameTab`, imported from this repository's source because it is not a public component export. Its API object is deliberately bound to one connection. Only read operations and design-document writes needed for the experiment are enabled; other actions return explicit failures. The tiny discussion view is a probe of real Room journal writes, not a replacement for the native conversation timeline.

The loopback-only carrier authenticates generated test credentials and dispatches game/Room RPC through a non-owner Peer and the real Gateway policy. It is not a production authentication service. The host-only discussion adapter derives authors from those credentials. Ordinary discussions supply no Agent targets; the opt-in execution probe admits only its one configured member. The game service's existing subscription is bridged by an experimental NDJSON feed. Official Session streaming, reconnect generations and native conversation service composition are not proved by that feed.

`verify.mts` drives the actual game design editor in separate Chromium contexts, checks peer updates and host isolation, a delayed save during pane switching, credential separation, denied management endpoints, and cloud access after the local host exits. It also exercises a direct cloud page at phone width. Results are saved in ignored `lib/results.json`.

The default run calls no model or external CLI. Simultaneous writes by different Agents, cold restart reconciliation, real network/TLS/OAuth, plugin-version negotiation, native timeline reuse and full multi-host plugin composition remain outside this experiment. Existing game localStorage keys are not host-qualified; the experiment does not claim otherwise.

Verified on 2026-11-14 against the locally built host `0.2.2-rc.3-38a6a5c`: all eight browser acceptance groups passed, including actual UI saving and sending after the local host stops. The repository build and Room's 741 tests also passed. The two independent hosts are a topology test; no actual cloud network was tested. The notification adapter must match its route exactly: treating every URL ending in `/changes` as a stream also intercepts `game/changes` and exhausts browser connections. The acceptance explicitly exercises that unary method.

This evidence supports keeping Room and the game component while building a small host-scoped connection composition. It does not justify shipping the lab authentication/feed, nor establish that the official Liveshare page already supplies a full multiplayer workflow.

## Real-Agent acceptance

Explicitly opt in to model usage:

```sh
pnpm start:agent
# Or use the existing Kimi integration:
PROBE_AGENT_PROVIDER=kimi pnpm start:agent
# In another terminal:
pnpm test:agent
```

This uses the selected provider's existing `endpoint-auth.json` and `models.json` under `$HOME/.dsh/local-agent/<provider>` (override the source directory with `PROBE_AGENT_HOME`). The runner copies them into its isolated scoped home, follows the existing model order, and deletes the copied credential when stopped. It does not change the source configuration or use the desktop app's subscription login. Stop a previous runner before starting another; each acceptance needs a fresh fixture.

Alice asks Builder to change the canvas player's color; Bob submits scoring behavior while Alice's request is running. The requests enter the real Room dispatch engine and existing local-agent provider. The probe adds no execution queue. Both browser contexts display live state, actual tool-event metadata, and final replies from the Room/child journals. A Viewer credential and a foreign Agent target must be denied before admission. The test checks two serialized executions in one child session, authorship and retry deduplication, an unchanged local project and check script, and the final game behavior in both Node and Chromium.

Results go to ignored `lib/agent-results.json`; failures retain `lib/agent-failure.json`. The execution monitor is deliberately small and uses the lab notification adapter; it is not the full native conversation timeline. A default Codex run reached the real provider but its configured endpoint returned `usage_limit_exceeded` with zero model calls. That is a provider-availability failure, not evidence of successful Codex editing.

The real-Agent acceptance passed on 2026-11-14 with the existing Kimi provider (`kimi-code/k3-256k`): two completed turns in one child session, 18 actual tool call/result events visible to both humans while running, and successful independent game checks. The durable core ledger was `start → end → start → end`, with both starts linked to their human dispatches. Room display start times and elapsed durations use different projection/admission boundaries; adding those fields can falsely suggest overlap, so acceptance uses the explicit ledger edges. Replay did not add a third execution. No production host, provider configuration or upstream code was changed.

## Native Session stream acceptance

```sh
pnpm start:native
# In another terminal:
pnpm test:native
```

This mode mounts the official generated Session Remote and `SessionEventStream` in each independent client Context, alongside the official Connection generation loop and Gateway. The lab carrier forwards `$events` and `session/follow` through the host's public `typertGateway.wireStream.open` using the admitted non-owner Peer. It serializes values and structured failures; it does not manufacture journal frames or implement history repair. No model is called. The default lab notification feed is disabled in this mode, and displayed discussion messages come from the official Session event window.

`verify-native.mts` checks initial snapshots, live appends, Chromium offline plus explicitly destroyed authenticated HTTP response streams, another participant's messages during that interruption, generation recovery, exact author/message reconciliation, duplicate-free records, host isolation and a refused stream for an ungranted Session. Drafts survive pane remount within the page and stay scoped to their host/actor; browser-refresh persistence is not claimed. It saves evidence in ignored `lib/native-results.json`.

This still uses loopback test identities and an experimental HTTP stream carrier, not the production Relay or its WebSocket multiplexing. It verifies the native data and recovery layers, not a fully composed native conversation page. Authentication refresh, revocation, server restart, uncertain submission acknowledgements, full history pagination and continuous assistant-token recovery need their own acceptance. Product journey and composition boundaries are recorded in the [shared project proposal](../../../../.agents/notes/proposed/architecture/2026-11-14-shared-project-native-journey.md).

Chromium offline alone left already-open HTTP response bodies receiving events in an initial run. The acceptance therefore drops the authenticated Bob actor's actual lab stream responses, asserts that no new message arrives while offline, and requires a new `session/follow` open after recovery. A connection badge or generation counter alone is insufficient evidence of history repair.

Verified on 2026-11-14: all five native-stream acceptance groups passed. Bob's connection generation advanced from 1 to 2, `session/follow` opened twice, the recovered window published a fresh `replace`, and the exact three expected messages retained Alice/Alice/Bob authorship with unique sequence numbers. No offline delivery, local-session pollution or browser exceptions occurred. The foreign Session request returned `remote-access/denied` with HTTP 403. Room's 743 tests and scoped Room/game builds passed; the first full-workspace build was interrupted while waiting on the shared generation lock, so this run does not claim a completed full-workspace build.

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


## Native workspace selector follow-up

The user's next review favors switching the current host instead of stacking both catalogs: a long local list hid the cloud group, and replacing even the workspace region required reimplementing native menus, folding and search. The opt-in `start:selector` / `test:selector` retains the native `sidebar.workspaces` registration entirely. A `sidebar.session.action` HOC adds a small host/principal selector above the unchanged New Session children; `sidebar.footer.action` provides a fallback when that row is unavailable and a clearly labeled experiment explanation. No upstream source, private component extraction, DOM relocation or storage monkey-patch is used. Earlier catalog modes remain runnable comparisons.

The selector uses the existing per-host/principal origin carrier and full same-window document navigation. Selection is remembered within each origin and restored only after the authorized native catalog arrives; a missing saved Session falls back to the fixture Room. Native New Session targets the current host and its current/recent Workspace. Workspace-level New Session chooses that folder directly. Native folding, menus, search/filter and extension seats remain owned by the host. File/directory management is still ungranted in this fixture, so the native add-workspace button is absent by permission; directory browsing/creation and native OS actions are not accepted here. The read-only footer fallback is implemented but not covered by this acceptance run.

**Negative acceptance: discussion-only Rooms are not compatible with native blank semantics.** Gateway summaries show `blank: true` for all seeded discussion Rooms, including ones with real human `user/message` history. In host `38a6a5c965a`, `api/session-controller/src/list.ts` clears blank only on `turn/start`; `ui-workspace/src/client/tree.ts` hides unselected blanks and gives the selected blank the New Session label; `navigation.ts` chooses a reusable blank in the Workspace; `agent.ts` checks the Agent turn boundary before reusing it. Clicking the original top button from the CapCut Room selects another discussion Room; clicking again returns that same Room. From the ungrouped Room it instead opens the recent Workspace's native blank. This explains why a click can appear ineffective, without claiming every reported click has the same cause. No synthetic turn events or projection overrides were added to conceal it.

The required upstream contract must let a plugin declare that meaningful conversation has started independently of Agent execution, consistently across cold/live Session summaries, blank reuse and preset selection. Standalone configuration/title events must still leave a genuinely empty Session reusable. Acceptance must cover discussion before any Agent turn, persistence/restart, inactive Room visibility/title, and New Session creating/reusing only a genuinely empty Session. This is a prepared upstream requirement, not a submitted change or a local host patch. This limitation concerns parents with no native turn, not all Rooms: established Rooms with a parent turn retain the native title and row controls. The native selector remains a candidate pending broader acceptance; the earlier aggregate list remains a comparison experiment.

Nine Chromium groups pass, including an explicit known-gap assertion: original shell and three native Workspaces, fold persistence, native Workspace rename/menu, interactive native search/filter entry, real unsent-image navigation protection, host/principal draft and mutation isolation, reproduction of Room blank reuse, native creation in an empty Workspace and selection restoration, and wide/narrow browser smoke. No page exceptions occur. Search result parity, history-row management and broad narrow-layout acceptance are not claimed. Probe/scoped Room builds and all 743 Room tests pass. Evidence is in ignored `lib/selector-results.json` and `lib/selector-test.log`; the retained instance runs selector mode. Real Relay authorization and Desktop remain deferred.


## Native Room composer with a real local-agent

`start:conversation` combines the selector and Agent fixtures; `test:conversation` sends through the unchanged Room composer and `room/postMessage` Gateway route, reads the original Session stream and renders the existing Room run/reply components. It does not redirect native sends to the earlier discussion adapter or reuse the custom monitor as the UI oracle. The loopback policy grants Alice and Bob only explicit `@Builder` text in the primary cloud Room, refusing a second leading target, other Rooms, attachments and continuation controls. Viewer cannot enqueue execution. These are intentionally narrow execution-test grants, not a complete read-only/member policy.

The runner accepts `PROBE_AGENT_BIN` as an optional CLI directory and checks the executable/version before booting either host. Kimi must be at least 2.1 for the plugin's existing endpoint-key authentication contract. The first combined attempt lacked a discoverable CLI; selecting the old Python Kimi 1.46 then reached ACP but returned Authentication required without model calls. The installed Kimi 2.5.3 is the compatible runtime. These failures are environment/protocol evidence, not successful executions or reasons to change the host. Credentials remain only in the isolated scoped home/environment; no OAuth fallback, inline key or upstream modification is introduced.

The integration still exposes a substantive authorship gap: native `RoomService.postMessage` writes a generic user source. The authenticated Gateway trace distinguishes Alice/Bob, but the persisted human messages do not carry those trusted authors. The earlier host-only `postDiscussionMessage` test does carry authors; this native test deliberately does not use that adapter to hide the missing integration. Native controls also need participation-aware visibility and actionable denial messages. Bare-text coordinator routing/model setup, trusted human authorship, ordinary new-Session execution, attachments, revocation and real Relay deployment remain separate release work. The discussion-only blank/reuse defect remains open. Both backends still run on the same machine; this is not a remote cloud installation acceptance.

Run the conversation probe after building Room, Game, local-agent, local-agent-kimi and this private probe. Set `PROBE_AGENT_BIN` to the compatible CLI directory if it is absent from PATH; then `pnpm run start:conversation` and, separately, `pnpm run test:conversation`. The retained cloud Room accepts `@Builder <request>` from Alice/Bob. This fixture intentionally does not authorize the default DSH coordinator. Runtime credentials, CLI outputs and evidence stay under ignored `lib/`.

Seven Chromium acceptance groups pass with Kimi CLI 2.5.3 and observed model `kimi-code/k3-256k`: denied viewer/foreign Room/extra target; native submission and running UI on both pages; two serialized executions in the same persistent child; real replies on both original timelines after Bob reloads during execution; immutable Node check and browser gameplay; retry without duplicate dispatch plus explicit missing-authorship observation; and unchanged local files with cloud conversation restoration. There are 18 real tool call/result events and zero browser page exceptions. Probe/scoped Room builds and all 743 Room tests pass. Evidence is in ignored `lib/conversation-results.json`, `lib/conversation-test.log` and `lib/conversation-parent-state.json`.

The final parent Session summary is still `blank: true` after both child executions, and the native sidebar labels it New Session. This extends the earlier discussion-only finding: executing a Room member does not necessarily start a native turn in the parent Room. The upstream started/reuse contract must therefore cover member execution as well as human discussion. The retained cloud Room contains both successful runs and accepts further explicit `@Builder` messages from Alice/Bob; ordinary coordinator sends remain intentionally ungranted.


The child-history/preset follow-up expands the conversation acceptance to ten groups. The original Agent preset page now receives its explicit roster-read grant; recorded member children with a matching parent receive history-read grants, including refresh. Unrelated private history remains denied. That read-only step did not grant direct child execution or settings mutations; the member acceptance now grants participant sends. Native row controls are already present but suppressed for blank parents: three existing local Rooms had native parent turns before Room creation, whereas this fixture creates Room directly and only executes its child. This is a creation-path difference, not a cloud-only loss of native capabilities. The tested instance keeps both completed Agent runs.

## Installable connection settings

Run `pnpm start:connections` and `pnpm test:connections` from this probe directory after building `@khorsheed/dsh-collaboration`. This mode uses ports 3796/3797, `lib/connections-runtime.json` and a distinct admission cookie, so an existing 3196/3197 native-conversation instance can remain available. It does not reuse the old fixture selector.

The installable package contributes the native Plugins → Machine Connections summary/detail entry and a sidebar picker; the original workspace browser remains untouched. Seven browser groups cover configuration persistence, rejected credential URLs, truthful unverified state without an adapter, actual fixture catalog checks and network retry, attachment protection, text-draft isolation and narrow/wide layout. Evidence goes to ignored `lib/connections-results.json`. No model call is needed for this acceptance.

The optional lab adapter alone owns disposable identities. Opening a user-saved address without an adapter is ordinary navigation, not proof of authenticated collaboration. Production Relay authentication, principal lifecycle and revocation remain unverified. See the [implementation note](../../../../.agents/notes/implemented/feature/2026-11-14-collaboration-connections.md) for the boundary and current limitations.

## Single local installation audit

`pnpm start:local-only` starts a separate 3896/3897 fixture with collaboration installed only locally. `pnpm test:local-only` exercises the public Connection API from the local native page against the cloud's scoped lab Peer. Five browser groups verify cloud project writes with unchanged local data, the absence of automatic native UI rebinding, and loss/restoration of the local extension and preferences across ordinary remote navigation/back. Runtime and evidence use `lib/local-only-runtime.json` and `lib/local-only-results.json`. No model is called.

This validates a transport seam and documents the missing native switching contract; it is not an accepted implementation of unified local/cloud UI. See the [single-installation audit](../../../../.agents/notes/implemented/testing/2026-11-14-local-only-collaboration-seams.md).
