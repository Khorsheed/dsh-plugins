# Agent Note: Host 0.2.3-alpha.4 capability review

Status: proposed

English | [中文](2026-12-06-host-023-alpha4-capability-review.zh.md)

## Problem

The `dsh-v0.2.3-alpha.4` tag changes the Session runtime split, Session construction, tool environments, and several Remote namespaces. It also supplies mature capabilities that overlap community plugins. A baseline-only upgrade would strand the repository on removed exports. A name-only product review would wrongly retire packages whose persistence, continuation, authorization, or domain workflows are not covered by the official equivalents.

## Proposal

Review the exact `dsh-v0.2.3-alpha.4` tag (`da0d9842537f`) against `dsh-v0.2.3-alpha.3`, then separate the work into four outcomes: integrate with an official capability, start previously blocked work, switch to an official interface, or retire code. Do not bundle product deletion into the compatibility baseline.

### Integrate with official capabilities

| Official capability | Community consumers | Integration and preserved boundary |
|---|---|---|
| `workspace-changes` | `file-preview` | Read live Git-worktree summaries and diffs for richer shell-change coverage. Keep durable plugin records, cold-history reads, non-Git paths, and the file browser: official summaries disappear with the live Session, and shell changes outside snapshot coverage remain invisible. |
| `sessionActivities` and the Session panel | `taskpilot`, `local-agent`, `room` | Publish external CLI and room work as activity sources with the matching icons. This does not replace `api-session/status`: the official service feeds the Session island, not the list's merged running state or its initial snapshot. |
| `sessionQuery` and `SessionData` | `context-lens`, `local-agent`, `room`, `eval` | Use validated live/cold observations, relationship tracing, and incremental state evaluation for parent-instance logs. Keep live `llm/stream` capture and provider-specific scoped-home readers; `sessionQuery` does not read another DSH home, so S26 remains. |
| SDK persisted resume, query, approvals, and user questions | `local-agent-dsh` | Reuse official transport for one-shot/resume and human interactions. Keep the family mirror, model/preset composition, streaming, and cancellation driver: the SDK wire still has no prompt-cancel method (S8). |
| `session-auto-resume` | `ankh-guard`, `room` | Evaluate official recovery for ordinary root Sessions. Keep guard credentials/canary reports and room/member reconciliation. Do not wake pending-input sessions or continue external CLI work through the ordinary-session path. |
| `goal` and `goal-round-driver` | `room`, `eval` | Use a single durable goal where the domain actually has one objective and one session. Do not replace Room's multi-task evidence plans or eval's per-cell orchestration with a service limited to one current goal per Session. |

### Start previously blocked work

1. **IM as a thin channel.** Build the proposed `dsh-im` increment over official `im`, `im-connector`, and the Feishu/QQ/Telegram adapters. Official code owns bot lifecycle, message storage, history, receipts, and platform rendering. The community increment owns Room notification policy, identity/resource authorization, and optional Room delivery. Do not create another transport, chat UI, or unfiltered process stream. The official owner/everyone admission is not the proposed dual ACL, so authorization acceptance remains a separate gate.
2. **Low-privilege SSH experiments and evidence collection.** Use `ctx.environments` for the deferred lab/eval execution spike. Declare each tool's `environment` explicitly (`bound`, `explicit`, or `independent`) only after classifying its effects; omission keeps local-only behavior. Sandboxing unavailable, remote process supervision, and durable evidence are separate acceptance items, not inherited guarantees.
3. **Office/document ingestion.** Use `officeKit` and `tool-document` for reader/library/canvas document previews, page inspection, and optional conversion. Keep reader's normalized-HTML reading model and the existing web preview fallback. Conversion is not structured extraction, remote-workspace conversion is unsupported, and OCR remains a separate decision.
4. **SDK one-shot migration.** Implement the existing M1 proposal for dsh one-shot/resume through the official SDK, then shrink `local-agent-dsh-headless` to serve-only. Do not remove serve while S8 remains open.

### Switch to official interfaces

- **Compatibility baseline:** pin every resolved official package, Cordis, Loader/Include/Group, Cosmokit, and Schemastery to alpha.4 and update both fixed CI workflows. Move `appendPluginRecord`, `pluginRecordOf`, `foldSurface`, `SessionPreparation`, and concrete `Session`/`SessionStore` values to `dsh-session-store`; keep event types and surface predicates on `dsh-session`. Construct test data through `checkSessionLog` and `ArraySessionData`, publish it through the current Store/SessionData lifecycle, and mount `PersistedSessionDataService` beside real Stores.
- **Remote namespaces:** change `datasets`, `collaboration`, and the multi-host probe's model/default-model calls to `models`; change native file actions and their access rules to `desktopFiles`. Update tests and authorization strings in the same batch.
- **Message tools:** migrate ordinary user-message actions to `conversation.chat.user-actions` and evaluate `conversation.chat.user.content` instead of maintaining the full cloned renderer. Preserve inline editing/model selection, withdrawal hiding, restored rows, and S12's role-honesty fallback. The new slot does not itself implement edit or withdrawal.
- **Quote:** move chat selections to `uiConversation.interactions` and the official message-quote presentation. Keep non-chat surfaces, the third-party action registry, side-chat delivery, and any richer preview behavior that has no official equivalent. Remove only the duplicated chat DOM/codec paths after parity tests.
- **Files and worktrees:** use `desktopFiles`, the directory handoff, and the official file-tree factory where they fit. Keep arbitrary roots outside a Session workspace and the custom preview/navigation surfaces.
- **Activities and file changes:** consume `sessionActivities` and `workspace-changes` as additional official read models, not as evidence that the custom external-run or durable-history implementations can be deleted.

### Retire code, not packages by resemblance

No whole community package has an official alpha.4 replacement with equivalent behavior and data ownership. The following partial retirements are allowed only with their named parity evidence:

- `local-agent-dsh-headless`: delete one-shot/resume after SDK parity; keep serve and the interrupt wire.
- `client-message-tools`: remove the ordinary cloned user renderer only after the official actions/content surfaces preserve edit, model selection, and withdrawal behavior.
- `quote`: remove duplicated chat selection and quote-presentation code after official parity; keep the generic action surface.
- `ankh-guard`: remove ordinary interrupted-session follow-ups only after official auto-resume parity; keep the watchdog and all reporting.
- `taskpilot`: remove duplicated native job/subagent presentation only after Session-panel parity; keep external CLI runs, detailed trajectories, and stop/interrupt controls.
- `file-preview`: remove a custom diff path only where official live data covers it and durable history is not required.

Do not retire the local-agent providers (official Claude/Codex are one-shot with no continuation or progress stream), `client-session-title-edit` (official rename is a sidebar-row dialog, not the chat-header inline control), `local-files` (official files has one workspace root), `context-lens` (official Trajectory lacks request-composition/cache analysis and the external CLI lanes), `client-ui-voice-input` (the official plugin is a complete composer UI, not the consumers' shared state machine), `capture`, `mobile`, `worktrees`, or `capability-catalog`.

### Keep the remaining seams open

S8, S10, S12, S13, S14, S15, S17, S19, S20, S21, S22, S23, S25, and S26 remain open. S2 improves only for live Git-worktree data; it is not a durable or universal bash-write report. S12 still projects `user/message` without joining it to the surface. The earlier session-activity-contribution proposal is only partially addressed by the Session island: list running-state leases are still absent. The chat selection interaction lands part of the selection proposal, but document-preview and source-anchor coverage remain unimplemented.

### Delivery order

1. Establish and verify the alpha.4 dependency/build/test baseline.
2. Land the mechanical Session and Remote namespace migrations with focused real-composition tests.
3. Integrate activities, workspace changes, and the official selection/action slots in independent package commits.
4. Run the SDK, auto-resume, and cold-query parity spikes before removing any existing path.
5. Start IM, SSH, and Office as separately accepted product increments.

## Alternatives considered

**Upgrade the lockfile and declare compatibility.** Rejected: removed Session exports and constructors break both production and tests, and a clean build is required to detect the complete set rather than infer it from alpha.3.

**Retire every package with an official namesake.** Rejected: official documentation explicitly preserves one-shot external agents, live-only workspace changes, single-root files, and no SDK cancellation. Those boundaries describe our current differentiators.

**Migrate every tool to remote environments by default.** Rejected: omission deliberately preserves local-only execution. Environment targeting must be justified per tool, with sandbox and evidence acceptance.

**Wait for a stable host before doing any adaptation.** Rejected: an exact pinned alpha.4 checkout gives reproducible migration evidence and does not require production deployment or publication.

## Acceptance criteria

- The exact alpha.4 host installs and builds, and the community workspace completes a clean build and full test run with no alpha.3/Cordis-alpha.2 resolutions.
- Every production import and test composition uses the new Session packages; JSONL cold reads and real live Session publication still pass.
- Each integration has a real-composition or browser acceptance proving its preserved boundary; no package is removed by name similarity.
- The seam registry records which conditions are closed, partially closed, and still open.
- IM, SSH, Office, SDK serve removal, and auto-resume deletion are not presented as delivered until their separate acceptance gates pass.

## Risks

The Session split touches many tests and can hide semantic changes behind a green typecheck. Remote namespace migration also changes access-control strings. New official UIs can duplicate existing community surfaces if both are enabled. These risks require explicit composition and browser tests, staged partial retirement, and no production cutover in the audit itself.
