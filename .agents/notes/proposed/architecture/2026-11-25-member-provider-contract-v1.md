# Agent Note: Member Provider Contract v1

Status: proposed

## Problem

The local-agent core already owns activation and a durable execution ledger, but provider-specific lifecycle code and Room's collaboration code still overlap. Capability discovery is spread across optional-method probes and UI branches. Room's first-dispatch briefing is assembled inside execution paths, so transport and content are difficult to verify independently. `eval`, Context Lens, Desk plugins, collaboration, mobile, TaskPilot and ankh-guard all consume related public surfaces, so changing only Room and the providers would leave the ecosystem with incompatible execution facts.

The migration must reduce maintenance rather than add another abstraction layer. It must not leave two execution systems, two sources of truth, speculative capabilities or a permanent migration switch.

## Proposal

Ship one Member Provider Contract v1 in phases, with each phase deleting the implementation it replaces.

### Public compatibility boundary

- `localAgent.run`, cancellation, steering and read APIs are the single execution entry. Migrate `eval` directly to `run`; remove `start`/`resume` after the internal and published-consumer audit rather than retaining permanent wrappers.
- Keep `local-agent/execution`, `executionId`, `cause/task`, `turns`, `unrecorded`, mirror-step boundaries, usage locations and Room's journal/Remote relationships stable. New projections are derived read models, never a second writer of execution facts.
- Keep `roomModes`, `dsh.agent.desk`, desk events, member/run ids, participant authority, Remote request/response shapes and host-process facts stable unless an additive, consumer-reviewed change is required.
- Durable log and ledger readers remain centralized compatibility code. They are not migration scaffolding and are not deleted as dead code.

### Capabilities

Introduce a core-owned capabilities query with static provider declarations and execution-scoped dynamic answers. Migrate read-only UI and Room branches first, then execution call sites. Remove method-presence guesses and provider-specific UI fallbacks. Every advertised capability needs a behavior test proving it.

### Briefing

Extract Room briefing construction into a pure prompt package. The first migration preserves model input byte-for-byte, including first-dispatch content, subsequent deltas, notifications, held reports and private-instruction isolation. Only implement a persistent instruction channel for a provider that really consumes it; otherwise keep the unified first-dispatch path and do not ship a speculative capability field.

### Execution and eval

Complete the unified execution request so it covers fresh/resume intent, `scope`, `exec`, `configurationLock`, model, effort, cwd, cause/task, idempotency keys, callbacks and cancellation. Migrate `cell-once`, `readiness` and `judge` directly to `run`, proving frozen configuration, child identity and evidence/readback correlation. Remove `start`/`resume` after all consumers are migrated; published consumers, if any, require a bounded deprecation rather than a permanent adapter.

### Providers

Introduce a unified internal driver behind `LocalAgentRegistry.run`. A legacy driver adapter is development-only. Migrate the one-shot exec path, then Kimi live, dsh live, and finally Codex/Claude live. For each provider, require contract tests and real execution evidence before deleting its old lifecycle, recovery, cancellation, progress mapping and obsolete tests. The core owns identity, idempotent admission, FIFO, activation disposal, execution records and restart reconciliation. Providers own protocol transport and event translation only.

### Cross-plugin verification and cleanup

Run new-producer/current-consumer contract tests for Context Lens, eval, collaboration, Desk plugins and agent-nav, TaskPilot, mobile and ankh-guard. Verify canvas plus one resource-bound plugin end to end, including stand-in creation/disposal. Validate concurrent mixed-provider Rooms, coordinator handoff, queue/steer/cancel, questions, approvals, compaction, self-started rounds, background tasks, and restart during queued/running/waiting/held-report states.

Before release, remove the legacy driver adapter, migration switches, obsolete exports, dead prompt paths, provider lifecycle remnants and production code referenced only by deleted tests. Keep only actual consumers and centralized durable-data compatibility. Finish with package builds/tests, `pnpm gate`, tarball fresh/upgrade checks, real provider acceptance and an isolated-instance verification matrix.

## Alternatives considered

- **Replace Room with official spawn.** Spawn is useful for independent preset specialists, but it does not provide Room's shared collaboration, durable plans, provider bridge or plugin Desk. It is not a drop-in maintenance shortcut.
- **Keep permanent `start`/`resume` wrappers.** This avoids immediate consumer edits but preserves an unnecessary second public vocabulary. Since `eval` can migrate, wrappers are only a bounded deprecation option for published consumers, not the target state.
- **Migrate everything in one release-sized change.** This mixes protocol, lifecycle, prompt and data-contract regressions, making failures unreviewable. Phased migrations with deletion gates are required.
- **Add abstractions without deleting old paths.** This increases code and operational ambiguity and is explicitly a failed outcome, not a partial success.

## Acceptance criteria

- `run` is the only execution entry; `start`/`resume` and the legacy driver adapter are absent.
- Every provider has one protocol adapter and no private queue, recovery, cancellation or terminal-state machine.
- Capabilities have one core authority and every advertised value is behavior-tested.
- Briefing has one assembly source, byte-stable during the compatibility migration, with no consumer-less persistent channel.
- New execution logs are readable by the current Context Lens, while old logs and ledgers remain readable by the new implementation.
- `eval` uses `run` with full configuration fidelity; Desk, collaboration, TaskPilot, mobile and ankh-guard retain their public behavior or receive explicit additive adapters.
- No migration switches, dual writes, dead or consumer-less capabilities, or test-only legacy production paths remain.
- All affected package suites, `pnpm gate`, real provider calls, mixed-provider Room flows and the real restart matrix pass in an isolated instance.

## Implementation decisions

- A fresh `run()` declares `member.create` (`{}` is enough); its omission means continuation, and an unknown continuation is refused instead of creating paid work. `reattach: false` remains supported. Registration restores the default and every existing named scope, so a cold child-ID continuation never depends on a prior `homeDir` call. Providers record the first round's container target; a continuation needs only the child id unless the caller supplies `requiredExec`, which must match exactly and otherwise fails before launch without disturbing legacy host continuations.
- `LiveDriverGenerations` and `LiveRoundScheduler` replace the four private generation switches and round chains. There is no second public execution entry or fact store. Protocol-owned native self-turns, recovery, cancellation and mirror serialization remain in their adapters.
- The expired one-release reconciliation shims are removed with their Remote parameters, wire-schema variants and test doubles: core `reconcileExecution`, inbox `reconcile`, Room `reconcileDelivery`, and the formal-plan `reconcile` action. Historical reconciled rows and legacy persisted statuses remain readable.
- No persistent instruction channel is added. `SubagentStartRequest` and the providers have no consumer for one. First-dispatch briefing plus later deltas and the resumed CLI transcript preserve identity without resending the full briefing.
- Member model configuration keeps the existing provider/member directory faces. An unstarted member falls back to its provider directory without a synthetic child or paid start, and form options match both `value` and `resolvedModel`. Model and effort fields use the existing anchored configuration menus rather than native selects. Undeclared reasoning options stay disabled and explicitly unknown instead of inventing capabilities.
- A resumed sub-DSH explicitly records the launch's resolved model selection, matching official headless behavior: a provider switch cannot be overwritten by the previous session's last-used route, and an unspecified effort is preserved only when provider and model are unchanged. Fresh and resumed rounds share this rule in both one-shot and live modes.
- Parent-side `subagent/catalog` discovery rows are idempotent by child ID. A failed first start may leave both the child descriptor and the discovery row behind; a retry with a recreated child header must not write a duplicate row that the host's durable-log validation would reject.
- Sub-DSH exec and live rounds record current context occupancy through the same `local-agent/context` event as the other providers. The official pressure projection reads the whole native log and uses the latest request's input and cache traffic, not cumulative round usage. A legacy log that the projection cannot read loses only this optional observation, never its conversation mirror or settled result. That projection is bundled into the provider at build time, so the published entry neither resolves token-meter nor loads TypeScript sources; a native-Node package-entry test covers the release artifact.
- Member tools require Kimi Code CLI 2.8.1 or later. Earlier versions can initialize the first prompt's MCP baseline before discovery; 2.8.1 initializes the loop at the first request instead. For a Room parent, the provider rejects an older CLI before creating a paid session, with an upgrade instruction, rather than adding a second startup protocol or silently losing the first turn's tools; non-room delegations are not blocked.
- Kimi's member bridge uses the fixed server key `dsh-member`, not a rotating token or member-ID suffix. The shared `mcp.json` carries only static coordinates; an exec run's token travels in that CLI process's environment and is inherited by its MCP children, so concurrent writes are idempotent and settle no longer deletes the entry. Historical suffixed entries are pruned only when the suffix is hexadecimal, preserving similarly named user servers.
- A member-channel listener never replaces a live socket when another host starts over the same homes root. Binding determines ownership; only an unchanged stale inode may be removed, and disposal waits for an in-flight start to finish. Simultaneous starts, a non-owner exit and early disposal all leave either the surviving listener connectable or no socket at all.

## Risks

- A shared-core defect can affect every provider simultaneously. Provider-specific protocol ordering and a shared contract suite are mandatory.
- Restart or retry can duplicate paid or externally visible work if idempotency or activation ownership changes. Real restart verification is a release blocker.
- Prompt transport changes can alter effective context and transcript/Lens projections. Text and transport must not change in the same step.
- Deleting public APIs can break unseen consumers. Published-surface review and a bounded deprecation are required where applicable.
- A migration that stops with legacy and new paths coexisting would be worse than the current system. No production deployment is allowed in that state.
