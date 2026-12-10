# Agent Note: Quick Tunnel trust rebinds wait for running Agents

Status: implemented

## Problem

On 2026-12-10, a production Quick Tunnel recovery stopped an in-flight learning Session at 21:11:49. The durable `turn/end` reason was `aborted` with cause `disposed`, followed by `session/end-seed`; it was neither a user cancellation nor a model request error. The fresh sidecar started at 21:11:01 and the new origin persisted at 21:11:53. In `start()`, `bind(host)` precedes that persistence, placing the connection-row reload at the observed stop. The [self-healing supervisor](../feature/2026-10-22-mobile-quick-tunnel-supervisor.md) documented WebSocket reconnection but not that the reload also disposes a running Agent.

## Decision

The supervisor structurally probes the official Agent registry without adding a package dependency. Before granting a new Quick Tunnel hostname, it waits for every Agent whose public status is `running`, using the Agent's public `whenIdle()` promise and re-reading the registry after each settlement. Only then does it resolve the connection entry again and call `configEditor.edit`. A Host restart that adopts an already-trusted hostname returns before this wait. A start cancelled or disabled while waiting does not verify or publish its stale origin.

This orders the existing reload after observed running work; it does not make the reload non-disruptive. Compositions without an Agent registry keep the previous behavior. Continuous Agent activity, including background work, delays public-entry recovery because no running turn is intentionally sacrificed to restore the phone entry.

## Alternatives considered

**Keep rebinding immediately.** Rejected: unstable public networking repeatedly terminates unrelated local turns, as the production event log demonstrated.

**Rewrite Host and Origin in a plugin-owned ingress.** Rejected: it would make remote traffic appear to be loopback and would bypass the Host's authority and remote-privilege distinctions rather than update the trust fence safely.

**Wait only for a Host runtime trust-update seam that never reloads Connection.** That remains the structural way to remove the reload and its admission race, but no such official capability exists in the supported Host. Leaving production broken until it arrives was rejected; this gate protects the observed in-flight-work path without modifying the upstream Host.

## Consequences

The public entry can remain in `recovering` for as long as any Agent keeps running. The supervisor does not hold a prompt-admission lock across the subsequent configuration write, so a newly admitted turn can still race that write; eliminating this residual race requires the non-reloading Host seam above. Disabling the entry retains its previous immediate pruning behavior.

## Testing

`tests/tunnel.spec.ts` proves that a dead-tunnel rotation launches and probes its replacement without editing trust while an Agent is running, then binds exactly once after `whenIdle()` resolves. A second case proves that adopting an already-trusted domain neither calls nor waits on `whenIdle()`.

## Related

The [detached-sidecar decision](../architecture/2026-10-24-mobile-tunnel-detached-sidecar.md) owns process lifetime and failure diagnostics. The [connect-page recovery decision](2026-10-27-mobile-connect-settles-after-tunnel-start.md) owns the browser's final connection-information refresh.
