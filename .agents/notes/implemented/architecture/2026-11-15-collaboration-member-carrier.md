# Agent Note: Account-bound collaboration over the native browser surface

Status: implemented

## Problem

Official session sharing does not express the host administration grants required by the unified entry. An invitation must not turn a participant into an owner. Native conversation, plugin and settings pages also depend on streams and events, not just successful unary RPCs.

## Decision

The collaboration package contains both an optional target admission adapter and an entry connector. Neither supplies a production identity service. A deployment supplies `collaborationAdmission` on its target and `collaborationMemberConnector` on each entry. The target verifies the account independently on every request. The invitation carries stable host and membership IDs, never a credential. Redirects do not forward authentication. The acceptance adapter is pinned to its isolated loopback target and lives under `dev/`, outside the published payload.

The target uses native Connection Fetch handlers, Gateway stream dispatch and native page resources with a verified `collaboration-member` Peer. RPC and WebSocket events for one authenticated account share that Peer; different accounts do not. Grant changes close the Peer. Its maximum carrier lifetime is eight hours. Native event delivery requires `interactions: answer`; this enables the transport, while RemoteAccess still checks each event/action. The entry retains isolated same-window origins and stores no target owner cookie for member connections.

Membership RPCs use exact owner Fetch routes and the same verified-Peer handler on the member carrier. They do not register another `/api` interceptor: Gateway exclusively owns that interceptor. The first integrated boot exposed this collision; a real Connection/Gateway regression test now guards it. Membership request bodies and WebSocket inboxes are bounded. Client module graph/rebuild notifications reuse the public module service, and remote pages advertise no local desktop applications.

Plugins → Machine Connections contains entry connections and target sharing/permissions. The target editor uses named product operations, selected workspaces, exact settings namespaces and credential references, expiration and account-bound invitations. Delegated edits remain bounded by the caller's own authority. The Room human roster and message authors use this same target membership source. Native Session creation remains unchanged. The entry management overlay remains reachable even when the participant has no plugin-inspection grant.

Workspace membership includes native child Sessions whose trusted headers identify a subagent and the same working directory as their admitted parent. Ordinary forks and children in a different directory do not inherit this access. Persisted headers restore the relationship after restart. Native model selection also writes the host default, so it requires the corresponding `agent-default-model` settings grant. Session participation includes native pin/archive controls; terminal/job watches remain session-scoped. File browsing outside a workspace is not silently granted.

Revocation closes streams, rechecks native queued input, cancels tracked native turns and cancels attributed queued/running local-agent executions by execution ID. Expiration is also swept. A pristine host that has never configured membership does not inspect local-agent inboxes: reading them can replay provider queues. Once membership has been configured, sweeping continues even after disabling sharing, revoking the last member, or a storage fault; disabling alone cannot bypass cancellation. Queue inspection includes persisted child headers, so a paused cold child cannot escape cancellation after restart. Cancellation cannot undo completed external effects, and the target's Agent/tool configuration remains the execution boundary; workspace visibility is not an OS sandbox. Work lacking trustworthy member provenance is not attributed to a person by inference.

The grant editor starts each account selection from that member’s saved grant. New accounts start with the participation preset and empty resource lists. The review beside Save names the account, workspaces, operations, bounded settings and credential references, and expiry.

## Alternatives considered

**A second shared API interceptor.** Rejected after the integrated boot reproduced missing native APIs. Independent exact routes preserve Gateway ownership.

**Owner-cookie reuse for participants.** Rejected because it bypasses the requested permission separation. Existing own-machine administration remains a separate explicitly authorized connection type.

**One Peer per HTTP request.** Rejected because native event replies must correlate with the WebSocket event carrier. Reusing the verified account Peer preserves that correlation without merging accounts.

**Grant all child IDs or all RPCs.** Rejected because unrelated forks, alternate working directories and newly introduced upstream operations must not gain access implicitly.

## Consequences

The browser integration works without changing the harness. Room and local-agent stay optional, with no new package dependency. Tests exercise real Gateway and Connection coexistence, credential/settings restrictions, plugin controls, Session provenance, stream revocation, account/host invitation binding and child access boundaries. Isolated native browser runs exercise two entries, ordinary model turns, the existing Room upgrade tool, persistent Kimi continuation, real shared game-file edits, native credential saving and author layout. The final collaboration package is installed from its tarball in three isolated hosts; the launcher and test account adapter stay outside the tarball.

This is a local acceptance carrier, not a claim of public deployment readiness. Production account login, Relay/TLS entry routing, path-mounted targets and Desktop still need their own integration and acceptance. Native dynamic Cordis inspection remains denied and its current client logs denied background requests; it is not a granted plugin-management capability. Account credentials in the dev fixture and all runtime login links remain private ignored files. Existing demo and production instances are not changed.
