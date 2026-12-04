# Agent Note: Restart continuation survives repeated restarts and cold settlement

Status: implemented

## Problem

The incident in `session-5d4f0d41-2441-44a7-a085-b7dd43dc3982` showed three failures of the room's restart recovery. With 重启后自动继续 enabled, an interrupted round still waited for the human. A continuation interrupted by another restart was blocked by the `again` guard. When the member later finished, the core ledger said `done` and the member session held the answer, but the room journaled only terminal edges — no `room/speech` and no report to the original dispatcher.

The last failure had two variants. `journalCore` did not mirror a reply at all, and a second continuation named an intermediate human continuation as its report source, which the report gate cannot accept. The first automatic-continuation failure also exposed a timing problem: `ROOM_MODULE_LOADED_AT` is not the host's start. During cutover the old process can write the interruption after the new host starts but before its room module loads, making the edge look stale.

The first production deploy exposed one more source of false staleness. The composition preflight booted local-agent against the production `homesRoot`, so its short-lived process rotated `.host-process.json` and became the supposed previous host. Rounds still running in the real host then looked older than that preflight process and fell back to a manual continuation even with the fixed room build installed.

The guarded cutover then exposed a separate host-compatibility break. Current hosts removed `connection.requestRejection` and moved Token launch URLs out of Connection, while `browser-handoff.ts` still required that old method before accepting an acknowledgement. Readiness and canary passed, but every acknowledgement stayed `waiting` until the handoff timed out.

Adapting to that API then exposed an injection error. Reading `connection.authentication` through an optionally acquired Connection proxy requires its own injection; creating a nested `ctx.inject` does not grant the enclosing WebServer scope that permission. The exception aborted registration of the entire request middleware. The same rule applies inside `admit()`: merely reaching the request handler without that scope still failed real authentication.

## Decision

- **Use the host's actual process start when available.** `DispatchEngine.view` projects `RestartFacts.bootedAt` from `localAgent.hostProcesses().current.startedAt`; the room-module load remains the fallback without the core or that read. The previous-process comparison still marks older rounds stale, so the 2026-11-06 incident's protection remains.
- **Preflight never owns production member state.** `composePreflightPatches` replaces local-agent's `homesRoot` with an independent temporary directory, just as it already did for ankh-guard's `stateDir`. The full plugin tree still applies and disposes, but the dry-run cannot rotate the production process record or recover real member ledgers.
- **Browser handoff supports both host authentication contracts.** A prepended `webserver/request` middleware owns the POST route before the GET/HEAD-only named-route dispatcher. Current `Connection.admit` handles 401 / 403 / 503, with 503 surfaced as temporarily unavailable. A sibling injection retains a reference to Connection only while both `connection` and `connection.authentication` are live, so `admit()` and its nested authentication lookup have the required caller scope. The optional WebServer integration never reads that nested property directly and uses only the legacy admission API until that reference exists. The legacy `requestRejection` path remains. Current Token entry URLs are captured from `webserver/entry-url`, while older hosts keep `connection.authenticatedUrl`. Readiness waits for either admission API, never for the removed method by name. The `x-ankh-handoff-waiting` header distinguishes a missing connection from a null receipt, awaiting-user, retry, ownership, canary and readiness failures, so the exact refusal can be diagnosed without changing the protocol body. Unexpected handler exceptions are logged with their stack and finish the response instead of leaving the request open.
- **The original-tab handoff window is 60 seconds by default.** `WD_BROWSER_HANDOFF_TIMEOUT_SECONDS` still overrides it. Eight seconds was too short for a heavily loaded host to authenticate, mount the client and acknowledge before being marked failed.
- **Every new round gets its own one automatic continuation.** The `again` guard is removed for ordinary rounds and formal-goal attempts. An automatic continuation interrupted by a later restart is a new round and continues once under the same setting. The self-restart, queue-paused, room-paused and stale guards remain; the setting can still opt out.
- **Cold settlement restores the recorded reply.** `journalCore` reads the member's execution records and only the assistant messages in that execution's explicit turns. Live sessions use the same `roomEventOf` normalization as cold persistence reads. Recovery appends a nonempty reply as one `room/speech`, then the delivery/run outcomes, without rerunning the execution or borrowing a later round's text. Repeated recovery does not duplicate the speech. If the member log cannot supply a reply, the outcome still settles without fabricated text.
- **Reports follow the continuation chain to a reportable source.** A repeated continuation walks `continues` back to the original coordinator/member delivery with `replyTo`, and reports through that delivery with the latest continuation as `reportFor`. Intermediate human continuations no longer break either the recipient lookup or the report gate.

## Alternatives considered

- **Keep `again` as a crash-loop guard.** Rejected: it guarantees that two quick restarts stop the member, while the recorded self-restart guard already handles a member that requested the restart. The human can still stop work or disable the setting; the watchdog owns repeated boot-failure handling.
- **Remove the stale rule too.** Rejected: that would reopen the incident where rounds cut off weeks earlier woke on a later deploy. Only the boot-time measurement changed; previous-process staleness stays.
- **Leave preflight on the production home and special-case its pid in room.** Rejected: the dry-run already isolates ankh-guard's writes, and local-agent owns several more durable facts besides the process record. Isolating its whole `homesRoot` fixes the side effect at the composition boundary instead of teaching room to recognize one process shape.
- **Disable browser handoff to make the cutover finish.** Rejected: authenticated handoff is part of the production acceptance contract. The fix adapts to the current public admission and entry-url seams instead of weakening the evidence.
- **Copy the reply into the ledger, or read the child's latest assistant message.** Rejected. The member log already owns the reply, and the latest message can belong to another execution. Recovery derives text only from the execution's recorded turns and never duplicates that fact into the core ledger.

## Consequences

- Repeated host crashes no longer require the human to press 全部继续 after every restart. This deliberately allows recovery to continue after each new interruption; it is not a per-room lifetime quota.
- Existing interrupted rounds keep their records. Recovery only adds missing reply and outcome edges when it can read them, so upgrading does not rewrite or replay completed member work.
- Continued reports keep one dedupe key per latest continuation and retain the original recipient, task and goal cadence. A direct human-dispatched round still has no report recipient, but its reply is visible in the room after cold recovery.

## Testing

- `packages/room/tests/dispatch.host.spec.ts`: host-process start versus later module load, repeated automatic continuation, and core-settled reply recovery without another run.
- `packages/room/tests/real-core.host.spec.ts`: two real-core restarts each auto-continue their new round; a cold room restores a core-settled reply from persisted member events without another execution.
- `packages/room/tests/restart-recovery.host.spec.ts`: a second continuation recovered from the core reports to the original coordinator through the reportable ancestor. Formal goals keep running across a second interruption.
- `packages/room/tests/restart-continue.client.spec.tsx` and `plan.host.spec.ts`: the shared rule and goal state keep the other guards while repeated continuations stay automatic.
- `packages/ankh-guard/tests/browser-handoff.spec.ts`: current `Connection.admit` returns the launch URL and accepts an authenticated fallback ACK, while 503 is reported as unavailable. A real Cordis Connection + WebServer composition proves the POST middleware registers and a real authentication Provider accepts a valid Cookie for a 204 ACK; legacy handoff cases stay green.
- `packages/ankh-guard/tests/preflight-drift.spec.ts`: local-agent's dry-run `homesRoot` is temporary and differs from the production member home. The ankh-guard build and complete lane suite passed (supervise, lifecycle/drift, self-unit, pure and self-process).
- Full package gate on Node 24.22.3: the room build passed and all 66 test files / 788 tests passed. `check:plugins` passed 49 packages; 1019 translation pairs and 967 Agent Notes passed their format/classification checks.

## Related

This supersedes the `again` portion of [the room's automatic continuation](../feature/2026-11-06-room-auto-continue-after-restart.md) and [the restart-recovery consolidation](../feature/2026-11-09-restart-recovery-consolidation.md). It refines the boot-time fact in [auto-continue judges the round's start](2026-11-08-auto-continue-round-start-vs-previous-process.md), whose previous-process stale rule remains.
