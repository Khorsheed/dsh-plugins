# Agent Note: Carry share authority through external Agent execution

Status: proposed

## Problem

The accepted unified entry manages owned hosts. Sharing a Room with independent people is a different authority boundary: a participant must retain identity, see only admitted Sessions/projects, and lose future execution when access ends. Reusing the entry's owner credential would erase this boundary.

At host `38a6a5c965a` (0.2.2-rc.3), the official share policy and native tool ceiling do not establish the whole external CLI journey. `view` and `write` are filesystem execution tiers; both may prompt a confined native Session. `view` is not a spectator role. The write tool surface contains bounded native file edits but not `bash`, `subagent` or `room_invite`. Selecting a plugin Remote endpoint grants the endpoint on its declared resources; it does not apply that native tool ceiling to the subprocess the endpoint starts.

## Proposal

Keep owned-host switching on the existing native carrier. The participant milestone uses the target machine’s existing Agent configuration: admitted users may drive that Agent; other users cannot join. A new CLI filesystem/process sandbox is not a prerequisite. The plugin captures trusted principal and resource identity and rechecks the public remote-access policy at queued admission; see the [implemented ledger contract](../../implemented/feature/2026-11-15-participant-execution-ledger.md). A working directory or prompt instruction is still not confinement, and this change does not claim one.

Keep participation rights separate from the filesystem tier. Spectator mode is secondary and must not block the participant milestone; if exposed, it must refuse submit, stop and mutation. A participant can operate the explicitly shared Room and member Sessions. Preserve the official identity provider/Relay as authentication authority. Do not install an alternative `share-viewer` policy beside the official one; the policy service allows one policy for each principal kind.

Keep project authorization in the project-owning plugin. Session sharing does not authorize the global project catalog or arbitrary `projectId` reads/writes. Explicit child sharing can use the existing owner API; automatically including new children, if adopted, must verify both parent ownership and the Room's durable membership.

### Verified changes and remaining work

- Ordinary Room input now retains the trusted Gateway principal, binds retry fingerprints to it, and serializes overlapping acceptance. See [the implementation note](../../implemented/feature/2026-11-15-room-participant-authorship.md).
- Member Remotes declare child Session resources, including every child in a multiplexed subscription; the composer reads the current child's grant. See [the implementation note](../../implemented/bug-fix/2026-11-15-member-session-access.md).
- `packages/local-agent/tests/participant-access.spec.ts` runs the real Gateway and the upstream policy with fixture authority. It proves child isolation and next-call revocation and records the current tier/tool differences. It does not prove real Relay login, active-stream cancellation or queued execution revocation.
- CLI authority now persists through the ledger and Kimi prompt mirror, with admission rechecks and caller-bound retries. Real browser evidence is tracked in the [ledger note](../../implemented/feature/2026-11-15-participant-execution-ledger.md); other providers’ visible attribution still needs acceptance.
- Project catalog filtering and project-specific access checks remain plugin work. The current game Remotes include project-ID-only methods; offering them globally is not a project grant.
- An isolated internal participant fixture runs on 4496/4497; it is not a production-authentication acceptance instance. Accepted 4296/4297 and production 3080 remain unchanged. Development uses `codex/collaboration-participants`, based on the latest local main plus the accepted native journey.

### Source evidence

The read-only upstream checkout contains `experimental/liveshare/src/host/viewer-access-policy.ts`, `fork-policy.ts`, `shared-tools.ts`, `share-host.ts`, and `api/remote-access/src/index.ts`. The share host refreshes authority and rechecks viewer-originated input for its native `agent/pre-step` path. A plugin-triggered CLI round uses local-agent's separate execution ledger and admission path. The existing `local-agent/src/container.ts` only transports `docker exec` into a caller-provided container; it does not establish or validate share-specific mounts, authority or lifecycle.

## Alternatives considered

**Reuse the owner's target credential or grant every plugin endpoint.** This makes a demo run while bypassing identity, project boundaries and spectator semantics. It cannot be the participant implementation.

**Treat `view` as spectator and `write` as unrestricted delegation.** The current upstream policy and tool vocabulary explicitly have different semantics; the regression probe records this distinction.

**Build a second Relay/identity system or a private host fork.** This recreates the baseline-tracking cost the user wants to avoid and conflicts with keeping upstream read-only. A local protocol fixture remains useful evidence, not production authentication.

## Acceptance criteria

Two independent authenticated people use the original Room and child composers to continue one real project with one persistent CLI Agent. Participant authorization is the primary milestone; a spectator option, when exposed, cannot submit, stop or mutate. Unshared Sessions, children and projects remain inaccessible. Reconnect does not duplicate accepted work; revocation ends active access and prevents queued/recovered work before execution. Already-admitted CLI turns are not automatically interrupted by this implementation. Credentials are never borrowed from the entry owner for a participant operation. Native owned-host switching and the preserved acceptance instance continue working.

## Risks

The local execution ledger now uses the existing public policy API. Production acceptance still needs real authentication, policy refresh and project grants; a passing fixture is not proof of those paths. Real Relay/TLS acceptance also remains pending a service supplied by the user; Desktop remains deferred.
