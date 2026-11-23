# Agent Note: Room queue and live execution steering

Status: implemented

## Problem

The room composer hid the host queue dock and exposed only a read-only preview. A user could not edit or remove pending text, and could not redirect it into a running member turn. A useful queue must also preserve the leading `@member`: the dispatch parser removes that token from the prompt, so showing only dispatch text loses the intended addressee. Provider capabilities differ, so a single steering verb must not pretend that cancel-and-resume or a one-shot prompt is native steering.

## Decision

- **One presentation, two owners.** `RoomQueueStrip` renders native inbox rows and room human deliveries, but no unified queue store or view-model persistence exists. Native rows use the session-scoped official `conversation.updateQueue`; room rows use the additive `updateDelivery` Remote. `localAgent.run()` and its per-member ledger still own later rounds. Multiple items default to the count header; one item shows only the queue icon, original text and actions. No provider avatar, capability badge, execution id or absorption stage is rendered. The controls are the host `Tooltip`, `InlineEditor`, queue/edit/trash/send/check/close/chevron icons. `sync-icon-artwork` accepts the current host `productIcon` catalog, preserving its glyph, stroke, default size and aspect ratio in the self-contained SVG modules needed by older host lines.
- **Preview and prompt are separate.** `replayDeliveries` derives `preview` from the original `user/message`, including its `@` prefix. `room/delivery-state.edit` replaces both the next admission text and the preview while leaving the original dispatch immutable. Only `queued` rows appear. Editing and removal converge through journal state; accepted steering removes the row immediately.
- **Steering joins, never restarts.** `LocalAgentRegistry.registerExecutionSteer` registers a provider closure only during a live round. `steerExecution` validates the open execution's parent and child at admission time, not a later delegation record, and returns the original execution settlement. Codex sends `turn/steer` with `expectedTurnId`; Claude sends its streaming user frame with `priority: 'next'`, human origin and the delivery key as `uuid`; DSH uses the family headless `turn/steer` request, which accepts only the current turn. Idempotency keys suppress duplicate submissions and disposers unregister on settle. Kimi and every one-shot exec path register no capability and stay queued.
- **Room joins by reference.** An accepted delivery gets `state: 'running'` plus `steerOf: { runId, executionId }`, and follows the original settlement. It creates no second execution, run card or speech. `view`, `behindCore` and `recover` resolve that execution through `steerOf`; `journalCore` closes only the joined delivery. Concurrent clicks on one delivery share one steer attempt. Unsupported or no-longer-running results fall back to the ordinary queue.
- **Native DSH uses the host loop.** Explicit steer calls `agent.steer`, not follow-up. Additional room context uses `agent.inject` while the human message itself steers, avoiding duplicate human text or an artificial room execution. The room's extras remain separate from queue text editing.
- **Host preference, not a new policy.** The composer reads the official `ui-conversation` namespace through the public optional `configForms` service. It defaults to queue when that service is unavailable. Plain Enter and the primary button use the preference; Cmd/Ctrl+Enter inverts it for an addressed target that can steer. With an empty draft the chord processes only steerable rows in order, across native and room targets. Unsupported rows stay visible. No host source or private policy was copied or changed.

## Alternatives considered

- **One queue service and one durable queue.** Rejected: it would duplicate the host inbox and the local-agent ledger, add recovery ownership and increase migration risk. Only the visual projection is shared.
- **Cancel the running execution and resume with the new text.** Rejected: it interrupts tool state and fabricates steering. Kimi and exec therefore remain queue-only.
- **Embed the official QueueDock wholesale.** Rejected: it is a feature-plugin component, not a public shared control, and its rich content would bypass or obscure the room's leading `@member`. Shared host services, primitives, icons, settings and visual rules are reused instead.
- **Keep accepted rows in an absorbing state.** Rejected: provider acceptance is not evidence of model consumption, and another queue state adds noise without an actionable transition. Accepted input joins the existing execution immediately.
- **Add a giant composer service or persist its view model.** Rejected: dispatch, queue and provider ownership already exist. Only small Remote, projection and steering seams were added.

## Consequences

The headless wire gains an additive `turn/steer` method; an older endpoint's unknown-method response maps to unsupported and then queueing. Missing core/provider capabilities and an absent optional settings service degrade without failing boot. `room/delivery-state` gains optional edit/join fields, while existing journals remain readable. Generated Remote types must be refreshed before the client build.

This is intentionally not a redesign of goals, plans, background activity or statistics. It does not verify that every provider's model has consumed accepted text, only that its live transport accepted it. The queue preview no longer removes the recipient from view or hides text behind a separate count capsule.

## Testing

- `pnpm --filter @khorsheed/dsh-local-agent test`: 62 files, 616 tests. Its scoped standard build also passed after `GEN_TYPERT_ONLY` avoided a stale full-generation lock left by an earlier killed process.
- Codex: standard build, 23 files / 279 tests. Claude Code: standard build, 23 files / 297 tests. DSH: standard build, 20 files / 270 tests. Headless: standard build, 9 files / 61 tests.
- `GEN_TYPERT_ONLY=@khorsheed/dsh-room pnpm --filter @khorsheed/dsh-room build`: passed with regenerated Remote types. Room: 64 files / 763 tests, including original-@ previews, edit/remove, duplicate clicks, joined recovery, unsupported fallback, native `agent.steer`, mixed targets and both busy-Enter preferences.
- The real Room preview components were exercised in Chromium at 1280×900 and 390×844 with the official ui-theme sprite. Editing retained `@codex`, deletion removed the panel, and steering removed the row with no absorption stage; the final console had zero errors. The preview initially exposed a missing sprite and an unreadable dark fallback, both fixed and visually rechecked.
- A fully assembled isolated host also passed the real Kimi queue flow: two messages collapsed, editing retained `@Builder`, removal left the queue, and steering remained disabled as required. Codex and Claude both reached their live endpoints, but returned `usage_limit_exceeded` / `Credit balance is too low` before a steer could be accepted.

- After merging mainline credential-lifecycle commit `42f3958f5`, `DSH_HARNESS="$HOME/code/deepseek-harness" pnpm gate` passed all 17 steps: the repository build and test steps, 396 script tests, and all 45 package tarballs. Claude fresh and resume calls retain both credential scope and execution id. The cold-install/CI-only coverage is not claimed.

## Deferred

Codex and Claude could not complete a model round because of endpoint quota/credit, so actual accepted steering and model consumption remain unverified. Kimi is intentionally queue-only. Native DSH steering was not exercised with a live model. Production 3080 acceptance is tracked separately from these source-level checks.
