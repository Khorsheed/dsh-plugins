# Agent Note: Human messages enter Chat at admission and batch before execution

Status: implemented

## Problem

A queued human message appeared in Chat before the member had accepted it, while the composer Queue repeated the same text and offered edit/remove/steer elsewhere. The task-filing row could sit between that bubble and its queued receipt, making the state look contradictory and the receipt look attached to the next running card. Separately, restart recovery submitted every queued notification and final report as its own execution, so three progress notifications and one report cost four member rounds and four short replies. The 2026-12-01 incident was `session-5d4f0d41-2441-44a7-a085-b7dd43dc3982`.

## Decision

- **Queue and Chat have the host's boundary.** A non-direct human `room/dispatch` now stores the complete `humanMessage`, its `deliveryPrompt` (attachment paths included), and deferred task-filing facts. Submission appends no `user/message`. The Queue remains the only visible owner of the pending text and its edit/remove/steer actions. First admission, an accepted steer, or answering a waiting question appends the official bubble and filing records beside the accepting round. Queue edits replace the text that both the member and the eventual bubble receive; removal before admission leaves no bubble. Older journals keep their existing bubbles and `room-receipt` rows.
- **Queued work still exists everywhere except Chat.** Delivery replay takes the Queue preview from the deferred message. Task replay also reads it, so a new task and its attribution are visible while the message waits; it keeps the original submission time and adopts the edited text at admission. `routeEdit` associates the original dispatch by `messageId`, not by the obsolete bubble-then-dispatch order, so editing through message-tools still cancels the old round instead of deadlocking the replacement behind it.
- **Batching happens at the lazy admission point.** The head execution considers only consecutive, still-queued deliveries for the same member and task. Same-task `notify` dispatches and reports merge by rule. Consecutive human candidates get one `queue-batching` decision: merge only when one coherent response is safe; unavailable, timeout, or an edit/removal during judgement means separate rounds. Member tasks expecting their own reply, formal plans, compactions, release rounds, and restart continuations are never candidates. There is no debounce and no waiting for future messages.
- **A batch is durable before its prompt returns.** The head's queued delivery-state stores `batch` and `batchDecision`. Carried rows close as `done` with `BATCH_CARRIED_TEXT`, leave the core queue through their existing abort handles, and never start another execution. Recovery reads the same batch instead of judging again or dropping already carried messages. At admission every original human bubble is appended in dispatch order, followed by the batch decision and the head's one running edge. A manual steer of a planned head carries the same messages and leaves the batch in one existing execution.
- **The new decision is visible like the old ones.** `queue-batching` joins the room's scenario table, timeline row and Context Lens. Deterministic notification merges name the `notify` rule; model merges and separate fallbacks retain the call when one occurred.

## Alternatives considered

- **Only hide or move the bubble in CSS.** Rejected: it would leave the durable order, task replay, attachment recovery and restart semantics wrong. The full original must exist before Queue display and recovery can defer the official bubble safely.
- **Merge the whole FIFO, or ask the model on every send.** Rejected: unrelated tasks and replies that need separate causality must stay separate, and a per-send decision adds the same 8-second failure path the incident showed. Rules handle obvious FYIs; one admission-time judgement handles ambiguous human candidates.
- **Add a multi-delivery execution API to local-agent.** Not needed for this behavior. The head's existing execution and idempotency key own the round; later rows are carried in its prompt and closed through the room's existing journal and abort paths. No host change or new cross-package dependency is introduced.

## Consequences

- New queued human messages no longer need a queued receipt in Chat, so the old 「排队中」 line cannot drift below a task-filing row or appear attached to the next member's card. Legacy queued bubbles retain that receipt for compatibility. The Queue keeps all three actions; they are not duplicated beside a bubble.
- Batching only groups what is already waiting when the head is evaluated. A later arrival can join a later batch. Carried rows are delivered facts, not extra replies; a member task that still owes its sender a response is deliberately excluded.
- The added dispatch and delivery-state fields are additive, but an older Room version does not know how to materialize `humanMessage`. Drain new queued messages before downgrading, or their delivery can run without the corresponding new bubble.
- The full original and attachment paths survive acceptance retries and restart recovery. A planned head withdrawn before admission withdraws its carried human rows too; a planned head cannot be edited after the batch has committed, because that would invalidate the decision.

## Testing

`tests/queue-batch.host.spec.ts` covers rule selection, task boundaries, restored batches, model merge and failure fallback. `tests/dispatch.host.spec.ts` covers deferred bubbles, edit/remove/steer, one provider round for three notifications plus a final report, and two original human bubbles before one merged execution. `tests/attachments.host.spec.ts` covers deferred attachment blocks and paths. The Room suite passes 66 files / 784 tests, including the real local-agent restart/recovery stack. Context Lens passes 42 files / 389 tests and replays the regenerated `room-contract.json` fixture without hard-coded dispatch seqs.

## Related

[The earlier message-receipt decision](2026-11-08-room-message-receipt.md) remains the owner of legacy receipt behavior; this note supersedes its placement for new queued human messages.
