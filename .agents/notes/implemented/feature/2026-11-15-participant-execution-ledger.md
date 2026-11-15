# Agent Note: Retain participant authority through member execution

Status: implemented

## Problem

Room and member-composer calls can be authorized when accepted but wait in a durable queue before starting a CLI. Losing the caller at that boundary allows queued work to start after its grant is revoked and makes the provider's user-message mirror anonymous. The existing ledger also deduplicated composer request IDs without comparing the caller.

## Decision

Capture the authenticated Gateway principal, original action, Session resource and original arguments on the host. Room dispatch journals and local-agent execution ledgers retain this authority. The principal and arguments use JSON strings so the plugin wire schema does not freeze the host's extensible principal vocabulary. Remote input cannot supply authority. Owner and in-process work retain their existing path.

The local-agent core checks the original request against current `remoteAccess` policy before assembling input and again at provider admission. Persisted composer replay and automatic restart continuation retain the authority. A missing policy or revoked grant rejects the row before provider execution. Composer retry IDs compare authority as well as text. Room refuses participant delegation to a core without `participantExecutionVersion: 1`; native coordinator dispatch also rechecks the originating request.

Execution start records retain authority. Kimi prompt mirrors use the current execution's principal; a later owner execution or the current execution's terminal record stops inheritance. A previous execution may settle after the next one has started, so terminal records are matched by execution ID; a late Alice settlement must not erase Bob's attribution. Other provider mirrors have not been accepted for visible authorship.

The product scope is authorized participation using the target machine's existing Agent configuration. A new filesystem/process sandbox is not part of this change. This implements part of the [shared-execution proposal](../../proposed/architecture/2026-11-15-shared-cli-execution-authority.md). Spectator support is secondary and does not block this participation milestone.

## Alternatives considered

**Remember identity only in the browser or initial RPC.** This loses it across queued execution and process recovery, and allows cross-caller retry collisions.

**Cancel every running process immediately upon revocation.** This needs a separate lifecycle contract and safe treatment of work already admitted. This change prevents future admission; it does not automatically interrupt an already-running CLI turn.

**Require a new sandbox before any participation.** The agreed product scope uses the target's Agent permissions. A grant to drive an Agent must be understood accordingly; a cwd is not advertised as confinement.

## Consequences

The execution ledger carries durable authorization provenance and rechecks the host policy snapshot. This does not itself refresh remote Relay authority: the official authentication integration must keep that policy current. Previously persisted rows without authority retain legacy behavior; this is not a migration of old owner work into participant work.

Tests cover authority across a paused queue reload, revoked admission, missing policy, cross-caller retries, real registry rejection before provider launch, and attribution boundaries between participant and owner executions. The isolated browser probe uses fixture principals, native Gateway/UI, and real Kimi execution. Real Relay/OAuth, project-scoped plugin access and participant administration remain separate acceptance work. Preserved 4296/4297 and production 3080 are not changed.
