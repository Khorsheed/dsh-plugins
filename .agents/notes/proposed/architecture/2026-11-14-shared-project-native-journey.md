# Agent Note: Extend native session workflows for collaboration

Status: proposed

## Problem

The older collaboration branch accumulated an independent client and substantial baseline adaptation. People want to work on one game or video project with Agents, and open a remote host's sessions from a local client. Rebuilding execution, history and project state would multiply the sources of truth. A readable sharing page alone does not establish these workflows.

## Proposal

Start from current local main and selectively carry verified seams. Keep the old collaboration worktree intact as a reference. The `codex/collaboration-native-journey` branch carries only the trusted Room discussion entry and isolated probes from the preceding experiment; it does not merge the old collaboration implementation.

Reuse the existing Session/Room as the destination, whether or not it has an associated project. The user confirmed that collaboration should extend the local experience: joining does not require choosing a work artifact, project or domain, and does not impose a parallel preview. Keep the same conversation shell, composer, routing, history, draft, queue, result and plugin-panel behavior. Collaboration adds source identity, authenticated human participants, permissions and connection state.

The deferred combined-sidebar mockup groups saved destinations by host; this is not an already-supported additive plugin integration (see the sidebar audit below). Opening another entry changes the selected destination, never moves or mirrors its files. A destination is addressed by host identity, authenticated principal and Session identity, not Session ID alone. Each destination owns its connection, registry, session runtime, permissions and draft lifetime. A view must bind these before an asynchronous write starts and ignore stale reads after selection changes.

Host location and sharing are independent axes. Keep the existing sidebar and its workspace/session structure within each source group. A local session stays under this device after sharing and gains a shared marker; an accepted remote invitation adds one entry under its authenticated host. Private remote sessions also belong to that host. Deduplicate destinations by host, principal and Session identity, including when several invitations reach the same destination. Do not create a parallel collaboration list or move shared local sessions into a remote group. Sharing grants participation; it does not make a local host persistently reachable or move its execution to the cloud. Removing a saved remote entry must remain distinct from deleting the source session.

The proposed journeys are:

1. The owner shares an existing session and explicitly permits the required actions. A member follows the link, signs in through the existing sharing authority, sees the destination and granted capabilities, and opens that same session. An unbound session is immediately usable; neither sharing nor joining requires a project.
2. From a local client, the member opens the share link through a saved remote connection. The same host owns execution, files and history. Credentials must be scoped to that host and principal; public Relay login, CORS and native desktop handoff require separate acceptance.
3. Preserve the current Room's send semantics. In an ordinary Room, bare text routes to its coordinator and `@` selects a member; sharing does not silently change this. The experimental discussion mode is an explicit Room choice, not the default for remote sessions. Existing execution admission owns serial requests to one Agent. Running work, pending requests, failure and results appear in the existing Room/session surfaces.
4. Keep the existing Agent members view and manage human participants through the sharing entry. Human names do not imply online presence. Configuration and host-management controls require independent authority; a read-only participant sees no mutation controls.
5. On connection loss, retain the last confirmed history and the local draft, disable writes and show the affected destination. On reconnection, repull authorization and repair history before admitting another write. An uncertain submission retains its request identity for reconciliation; do not automatically generate and send a new request. Refresh persistence, revocation and uncertain acknowledgements are separate acceptance gates.
6. Existing project associations remain attached to the session. Open their original plugin panels on demand, using local layout behavior and saved preferences. If a session has no project, an authorized user can create or select one through the original plugin when needed. Project binding and resource access are separate capabilities from session participation. The owner scopes shared resources; the joining member does not have to pick an artifact. Denying project access must not remove the session's association or grant access to all host files.

### Current host seams

Audit target: upstream host `38a6a5c965a`, version `0.2.2-rc.3`.

**Sidebar audit: partial support, not a native multi-host catalog.** `ui-sidebar` declares the entire `sidebar.workspaces` region as a root-scoped `single` slot. `ui-workspace` installs one browser, captures the current Context's `sessions` and `workspaces`, and provides its Workspace snapshot as a root hook. Its row-leading/trailing/hover and action slots decorate existing rows; they do not register another host or supply another catalog. `SessionListState.byId` is keyed by Session ID, and `uiWorkspace.openSession` takes `SessionTarget` (Session ID or subagent address), without a host selector. `ui-conversation` likewise binds the Context's session service. The audited contracts have no additive source-group/provider registration for the mockup's combined list.

Public row decorations, Session-header action/utility lists, and `sidebar.footer.action`/`sidebar.panellist` can carry sharing indicators and connection entry points without replacing the browser. Their rendering support does not itself implement authorization or remote session access. Taking over `sidebar.workspaces`, composing a separate browser, or assembling multiple isolated client roots could stay outside the host checkout, but would make the plugin responsible for composition and compatibility; those are not equivalent to adding a section through an existing provider contract.

The user has ruled out upstream changes and rebuilding the list for this stage. The selected first version therefore preserves each host's complete native page and adds a connection entry through `sidebar.footer.action`. Opening a remote destination creates a separate top-level tab/document with its own authenticated transport; its original sidebar lists that host's authorized sessions. This explicitly defers the combined source-group mockup and same-document host switching. It requires neither an iframe nor a copied workspace browser. A saved connection is a destination shortcut, not a second session catalog.

The page probe uses public `webServer.readResource(request, peer)`, `clientModules.fetchBundle`, shared Gateway fetch and `wireStream.open` to serve the real shell, bundles and history under a non-owner lab Peer. It opens the target through public `uiWorkspace.openSession` after the native catalog arrives. Production must reuse the existing sharing authority; the loopback ticket/cookie carrier is an experiment, not a new login system. Room still needs permission-aware input/actions and trusted human provenance before this becomes a complete member journey. Project-resource authorization and production Relay admission remain independent gates.

- `packages/client/connection/src/client/index.ts`: public `installConnection` takes instance-local transport inputs. Connection generations are per Context.
- `packages/api/gateway/src/types.ts`: public `wireStream.open` retains the authenticated Peer. Its client Gateway owns generation recovery, and generated Remotes bind to that Gateway.
- `packages/api/session-controller/src/client/transport.ts`: public `SessionEventStream` owns baseline, live history and gap repair. Reuse it rather than maintaining a second journal replay implementation.
- `packages/experimental/liveshare/src/host/viewer-access-policy.ts`: sharing can grant conditional source-session writes; read access alone does not imply prompt, cancel, arbitrary plugin writes or child-session access.
- `packages/experimental/liveshare/src/client/viewer-context.ts` and `viewer-session-plugin.ts`: the current viewer has page-global share facts and one shared-session target. Mounting it repeatedly is not proof of multi-host native UI composition.
- `packages/client/ui-conversation/src/client/apply.ts`: complete conversation composition requires the session, slot, workspace, locale, upload and settings services. The isolated stream test does not claim that composition is already assembled.
- Repository `packages/room/src/client/RoomComposer.tsx`: existing Room input has owner-era configuration and dispatch responsibilities. Member input needs an explicit permission-aware adapter; exposing every existing action is not acceptable.

Repository `packages/game/src/remote.ts` exposes `projectCards()` across all projects, and `workingFile`/`bundle` accept a project ID directly. `store.projectCards()` walks all stored projects. The single-project lab grant therefore does not establish isolation between projects on one host. Production sharing needs server-enforced project-scoped reads/writes and a filtered project directory; hiding another project in the UI is insufficient. This is an integration requirement, not a claim that these owner-facing interfaces currently admit an unauthenticated caller.

The corrected discussion mockup extracts the current host's theme tokens, sidebar rows, conversation header and tabs, button and message-bubble styles, plus the existing Room composer/member styles. It does not define a replacement visual system. Collaboration additions can be highlighted separately: source labels, shared markers, author identity and the sharing/participant entry. The existing Room members view remains the Agent view in this mockup; human grants appear through the sharing entry. The game uses its existing right-sidebar destination, not a new conversation tab. Full native components and their navigation behavior remain the implementation target.

Local and remote examples use one session view, including unbound sessions and one with an existing game association. The inline mockup has standalone DOM and simulated data; extracting source styles does not prove that native React components and services are mounted. It is not a screenshot of an implemented collaborative client, nor evidence of production sharing, presence, conflict resolution or deployment.

## Alternatives considered

**Continue the old collaboration branch wholesale.** Rejected as the implementation base because its broad divergence would retain historical compatibility work before the smaller verified journey is complete. Identity and permission reasoning and acceptance cases remain useful references.

**Embed the official viewer page.** A separately opened viewer remains a useful share-link entry, but an embedded remote page does not establish host-scoped composition inside the local client. The target local experience uses native components bound to the destination.

**Build another conversation and execution system.** The real-Agent probe already demonstrates Room's admission and persistent child execution. Duplicating those systems would add state divergence without satisfying a missing user need.

**Require a work/project choice and open a parallel preview on entry.** Rejected following user review: this adds prerequisites absent from local sessions and makes collaboration a different workflow. Reuse existing associations and panel-opening behavior; allow discussion before a project exists.

**Design a separate collaborative shell and session list.** Rejected following visual review: equivalent workflow labels alone do not reuse the local experience. Keep native styles, components and navigation seats; express source and sharing on the existing list. A separate list would duplicate shared local sessions and conflate sharing with remote execution.

**Treat source switching as project migration.** Rejected: selecting a remote session cannot silently copy files, move execution or turn a private local session into a shared one.

## Acceptance criteria

- Two authenticated people submit to the same real Room and Agent; both see actual process and results. The existing Kimi acceptance covers this; Codex remains unverified because its endpoint exhausted quota.
- Native Session streams repair a real browser network interruption, preserve author identity, avoid duplicate records and isolate identical Session IDs on different hosts.
- Complete native conversation and project components render with destination-scoped permissions and drafts, including non-owner views and asynchronous pane switching.
- Unbound local and remote sessions open and accept authorized messages without choosing a project. The same coordinator and `@` routing rules apply before and after sharing.
- Existing project panels reuse the session association and open on demand with the same layout preferences as local panels. Optional creation/binding uses the original plugin and requires its own authority. A session-only grant cannot access unauthorized project resources.
- Switching sessions preserves separate drafts and never implicitly binds a project, migrates files, shares a private session or sends a draft after reconnecting.
- The sidebar represents local/private, local/shared, remote/private and remote/shared sessions without duplicate entries. Sharing a local session preserves its location; opening a remote invitation neither migrates it nor grants host-wide directory access. Original native shell/composer styling is retained, and game navigation uses the original right sidebar.
- Real Relay authentication, revocation during an active stream, reconnect permission refresh, acknowledged/uncertain request reconciliation and browser refresh are independently accepted before production use.
- Prototype controls work at desktop and phone widths; every unimplemented control is clearly part of a proposal.

## Risks

A scoped transport does not automatically scope module globals, localStorage keys or dynamically loaded plugins. Remote content rendering, plugin-version compatibility, child history grants and project file capabilities need explicit review. Multiple Agents writing the same files and collaborative timeline/document editing remain unproved; serialized requests to one Agent do not solve those conflicts. The lab carrier and credentials must not ship as production authentication.


## Updated constraint after independent-tab review

The user rejected independent browser tabs as the desired Desktop experience and authorized a plugin-owned aggregate list. Therefore the independent-page recommendation above is superseded as the product target. Keep the original list registered and shadow it only while the collaboration plugin is active. Prioritize same-window native conversation navigation before replicating search, archive, pinning, sorting and extension-row behavior. The same-window reload probe passes navigation and game-write checks, but fails same-ID draft isolation. Resolve host/principal-scoped persistence and validate Desktop before choosing this relay approach for production; no seamless in-document context switch is established.
