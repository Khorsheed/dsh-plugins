# Agent Note: Carry share authority through external Agent execution

Status: proposed

## Problem

The accepted unified entry manages owned hosts. Sharing a Room with independent people is a different authority boundary: a participant must retain identity, see only admitted Sessions/projects, and lose future execution when access ends. Reusing the entry's owner credential would erase this boundary.

At host `38a6a5c965a` (0.2.2-rc.3), the official share policy and native tool ceiling do not establish the whole external CLI journey. `view` and `write` are filesystem execution tiers; both may prompt a confined native Session. `view` is not a spectator role. The write tool surface contains bounded native file edits but not `bash`, `subagent` or `room_invite`. Selecting a plugin Remote endpoint grants the endpoint on its declared resources; it does not apply that native tool ceiling to the subprocess the endpoint starts.

## Proposal

Keep owned-host switching on the existing native carrier. Complete independent participant execution only through an explicit host-supported authority contract. Request a public integration for third-party queued execution that carries the trusted principal and share/resource identity, revalidates authority at actual admission (including restart recovery), and exposes cancellation/expiry without converting the caller into owner. An external provider must supply enforceable execution bounds; a working directory or a prompt instruction is not confinement.

Keep participation rights separate from the filesystem tier: a spectator must be unable to submit or stop native Session and plugin work, while an editor can operate the explicitly shared Room and member Sessions. Preserve the official identity provider/Relay as authentication authority. Do not install an alternative `share-viewer` policy beside the official one; the policy service allows one policy for each principal kind.

Keep project authorization in the project-owning plugin. Session sharing does not authorize the global project catalog or arbitrary `projectId` reads/writes. Explicit child sharing can use the existing owner API; automatically including new children, if adopted, must verify both parent ownership and the Room's durable membership.

### Verified changes and remaining work

- Ordinary Room input now retains the trusted Gateway principal, binds retry fingerprints to it, and serializes overlapping acceptance. See [the implementation note](../../implemented/feature/2026-11-15-room-participant-authorship.md).
- Member Remotes declare child Session resources, including every child in a multiplexed subscription; the composer reads the current child's grant. See [the implementation note](../../implemented/bug-fix/2026-11-15-member-session-access.md).
- `packages/local-agent/tests/participant-access.spec.ts` runs the real Gateway and the upstream policy with fixture authority. It proves child isolation and next-call revocation and records the current tier/tool differences. It does not prove real Relay login, active-stream cancellation or queued execution revocation.
- CLI member input still needs durable author propagation through its ledger and provider mirror. The existing ledger/recovery path must be extended without losing the mainline handle-release and reattach fixes.
- Project catalog filtering and project-specific access checks remain plugin work. The current game Remotes include project-ID-only methods; offering them globally is not a project grant.
- No integrated participant instance is offered for user acceptance. Accepted 4296/4297 and production 3080 remain unchanged. Development uses `codex/collaboration-participants`, based on the latest local main plus the accepted native journey.

### Source evidence

The read-only upstream checkout contains `experimental/liveshare/src/host/viewer-access-policy.ts`, `fork-policy.ts`, `shared-tools.ts`, `share-host.ts`, and `api/remote-access/src/index.ts`. The share host refreshes authority and rechecks viewer-originated input for its native `agent/pre-step` path. A plugin-triggered CLI round uses local-agent's separate execution ledger and admission path. The existing `local-agent/src/container.ts` only transports `docker exec` into a caller-provided container; it does not establish or validate share-specific mounts, authority or lifecycle.

## Alternatives considered

**Reuse the owner's target credential or grant every plugin endpoint.** This makes a demo run while bypassing identity, project boundaries and spectator semantics. It cannot be the participant implementation.

**Treat `view` as spectator and `write` as unrestricted delegation.** The current upstream policy and tool vocabulary explicitly have different semantics; the regression probe records this distinction.

**Build a second Relay/identity system or a private host fork.** This recreates the baseline-tracking cost the user wants to avoid and conflicts with keeping upstream read-only. A local protocol fixture remains useful evidence, not production authentication.

## Acceptance criteria

Two independent authenticated people use the original Room and child composers to continue one real project with one persistent CLI Agent. A spectator cannot submit, stop or mutate. Unshared Sessions, children and projects remain inaccessible. Reconnect does not duplicate accepted work; revocation ends active access and prevents queued/recovered work before execution. Credentials are never borrowed from the entry owner for a participant operation. Native owned-host switching and the preserved acceptance instance continue working.

## Risks

The required execution-authority integration has no confirmed upstream delivery. Work on attribution and resource declarations can proceed independently, but passing unit/Gateway tests cannot be reported as integrated multiplayer acceptance. Real Relay/TLS acceptance also remains pending a service supplied by the user; Desktop remains deferred.
