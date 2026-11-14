# Agent Note: Extend native session workflows for collaboration

Status: proposed

## Problem

The older collaboration branch accumulated an independent client and substantial baseline adaptation. People want to work on one game or video project with Agents, and open a remote host's sessions from a local client. Rebuilding execution, history and project state would multiply the sources of truth. A readable sharing page alone does not establish these workflows.

## Proposal

Start from current local main and selectively carry verified seams. Keep the old collaboration worktree intact as a reference. The `codex/collaboration-native-journey` branch carries only the trusted Room discussion entry and isolated probes from the preceding experiment; it does not merge the old collaboration implementation.

Reuse the existing Session/Room as the destination, whether or not it has an associated project. The user confirmed that collaboration should extend the local experience: joining does not require choosing a work artifact, project or domain, and does not impose a parallel preview. Keep the same conversation shell, composer, routing, history, draft, queue, result and plugin-panel behavior. Collaboration adds source identity, authenticated human participants, permissions and connection state.

The sidebar groups saved destinations by host; opening another entry changes the selected destination, never moves or mirrors its files. A destination is addressed by host identity, authenticated principal and Session identity, not Session ID alone. Each destination owns its connection, registry, session runtime, permissions and draft lifetime. A view must bind these before an asynchronous write starts and ignore stale reads after selection changes.

The proposed journeys are:

1. The owner shares an existing session and explicitly permits the required actions. A member follows the link, signs in through the existing sharing authority, sees the destination and granted capabilities, and opens that same session. An unbound session is immediately usable; neither sharing nor joining requires a project.
2. From a local client, the member opens the share link through a saved remote connection. The same host owns execution, files and history. Credentials must be scoped to that host and principal; public Relay login, CORS and native desktop handoff require separate acceptance.
3. Preserve the current Room's send semantics. In an ordinary Room, bare text routes to its coordinator and `@` selects a member; sharing does not silently change this. The experimental discussion mode is an explicit Room choice, not the default for remote sessions. Existing execution admission owns serial requests to one Agent. Running work, pending requests, failure and results appear in the existing Room/session surfaces.
4. The members view separates authorized humans from Agents. Human names do not imply online presence. Configuration and host-management controls require independent authority; a read-only participant sees no mutation controls.
5. On connection loss, retain the last confirmed history and the local draft, disable writes and show the affected destination. On reconnection, repull authorization and repair history before admitting another write. An uncertain submission retains its request identity for reconciliation; do not automatically generate and send a new request. Refresh persistence, revocation and uncertain acknowledgements are separate acceptance gates.
6. Existing project associations remain attached to the session. Open their original plugin panels on demand, using local layout behavior and saved preferences. If a session has no project, an authorized user can create or select one through the original plugin when needed. Project binding and resource access are separate capabilities from session participation. The owner scopes shared resources; the joining member does not have to pick an artifact. Denying project access must not remove the session's association or grant access to all host files.

### Current host seams

Audit target: upstream host `38a6a5c965a`, version `0.2.2-rc.3`.

- `packages/client/connection/src/client/index.ts`: public `installConnection` takes instance-local transport inputs. Connection generations are per Context.
- `packages/api/gateway/src/types.ts`: public `wireStream.open` retains the authenticated Peer. Its client Gateway owns generation recovery, and generated Remotes bind to that Gateway.
- `packages/api/session-controller/src/client/transport.ts`: public `SessionEventStream` owns baseline, live history and gap repair. Reuse it rather than maintaining a second journal replay implementation.
- `packages/experimental/liveshare/src/host/viewer-access-policy.ts`: sharing can grant conditional source-session writes; read access alone does not imply prompt, cancel, arbitrary plugin writes or child-session access.
- `packages/experimental/liveshare/src/client/viewer-context.ts` and `viewer-session-plugin.ts`: the current viewer has page-global share facts and one shared-session target. Mounting it repeatedly is not proof of multi-host native UI composition.
- `packages/client/ui-conversation/src/client/apply.ts`: complete conversation composition requires the session, slot, workspace, locale, upload and settings services. The isolated stream test does not claim that composition is already assembled.
- Repository `packages/room/src/client/RoomComposer.tsx`: existing Room input has owner-era configuration and dispatch responsibilities. Member input needs an explicit permission-aware adapter; exposing every existing action is not acceptable.

Repository `packages/game/src/remote.ts` exposes `projectCards()` across all projects, and `workingFile`/`bundle` accept a project ID directly. `store.projectCards()` walks all stored projects. The single-project lab grant therefore does not establish isolation between projects on one host. Production sharing needs server-enforced project-scoped reads/writes and a filtered project directory; hiding another project in the UI is insufficient. This is an integration requirement, not a claim that these owner-facing interfaces currently admit an unauthenticated caller.

The interactive discussion mockup depicts these proposed journeys with clearly simulated operations. Local and remote examples use one session view, including an unbound session and one with an existing game association. Its tab placement is illustrative, not a replacement design for native components. It is not a screenshot of an implemented collaborative client, nor evidence of production sharing, presence, conflict resolution or deployment.

## Alternatives considered

**Continue the old collaboration branch wholesale.** Rejected as the implementation base because its broad divergence would retain historical compatibility work before the smaller verified journey is complete. Identity and permission reasoning and acceptance cases remain useful references.

**Embed the official viewer page.** A separately opened viewer remains a useful share-link entry, but an embedded remote page does not establish host-scoped composition inside the local client. The target local experience uses native components bound to the destination.

**Build another conversation and execution system.** The real-Agent probe already demonstrates Room's admission and persistent child execution. Duplicating those systems would add state divergence without satisfying a missing user need.

**Require a work/project choice and open a parallel preview on entry.** Rejected following user review: this adds prerequisites absent from local sessions and makes collaboration a different workflow. Reuse existing associations and panel-opening behavior; allow discussion before a project exists.

**Treat source switching as project migration.** Rejected: selecting a remote session cannot silently copy files, move execution or turn a private local session into a shared one.

## Acceptance criteria

- Two authenticated people submit to the same real Room and Agent; both see actual process and results. The existing Kimi acceptance covers this; Codex remains unverified because its endpoint exhausted quota.
- Native Session streams repair a real browser network interruption, preserve author identity, avoid duplicate records and isolate identical Session IDs on different hosts.
- Complete native conversation and project components render with destination-scoped permissions and drafts, including non-owner views and asynchronous pane switching.
- Unbound local and remote sessions open and accept authorized messages without choosing a project. The same coordinator and `@` routing rules apply before and after sharing.
- Existing project panels reuse the session association and open on demand with the same layout preferences as local panels. Optional creation/binding uses the original plugin and requires its own authority. A session-only grant cannot access unauthorized project resources.
- Switching sessions preserves separate drafts and never implicitly binds a project, migrates files, shares a private session or sends a draft after reconnecting.
- Real Relay authentication, revocation during an active stream, reconnect permission refresh, acknowledged/uncertain request reconciliation and browser refresh are independently accepted before production use.
- Prototype controls work at desktop and phone widths; every unimplemented control is clearly part of a proposal.

## Risks

A scoped transport does not automatically scope module globals, localStorage keys or dynamically loaded plugins. Remote content rendering, plugin-version compatibility, child history grants and project file capabilities need explicit review. Multiple Agents writing the same files and collaborative timeline/document editing remain unproved; serialized requests to one Agent do not solve those conflicts. The lab carrier and credentials must not ship as production authentication.
