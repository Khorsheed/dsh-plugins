# Agent Note: Host 0.3.0-alpha.1 capability review

Status: proposed

English | [中文](2026-12-12-host-030-alpha1-capability-review.zh.md)

## Problem

The `dsh-v0.3.0-alpha.1` tag changes SessionData ownership, Session state reads, Agent creation, execution-host naming, and Session panel activities. It also supplies official browser pairing, device management, side conversations, rewind, SDK presets, remote execution, Computer Use, and developer inspection that overlap community plans. A dependency-only upgrade would miss removed APIs; a name-only product review would retire community behavior that the official packages deliberately do not cover.

## Proposal

Review the exact `dsh-v0.3.0-alpha.1` tag (`741a7ae1a55f`) against `dsh-v0.2.3-alpha.4` (`da0d9842537f`), including its upgrade guides and the 561 non-merge commits. Separate integration, newly unblocked work, interface migration, and retirement. Land the compatibility baseline independently of product deletions and require behavior and data-ownership parity before removing an existing path.

### Integrate with official capabilities

| Official capability | Community consumers | Integration and preserved boundary |
|---|---|---|
| `client-remote-connection` and `device-hub` | `mobile` | Move QR login, pairing approval, per-device sign-out, and browser presence to the shipped Web capability. Keep the adaptive mobile UI, optional iOS shell, Quick Tunnel/named-tunnel supervision, and native bridge. Official remote connection supplies neither tunnelling nor APNs. |
| `sessionPanelActivities` | `taskpilot`, `local-agent`, `room` | Publish external CLI runs and room work with running, attention, and waiting states, stop actions, and navigation. Keep external-run ownership, detailed trajectories, and `api-session/status` list leases. The client activity service does not change the Host's binary `AgentStatus`. |
| Optional `client-ui-sidechat` | `quote`, `reader` | Reuse official side-conversation creation, selection actions, status rows, and add-to-main replies when the experimental plugin is installed. Keep generic document selection, third-party quote actions, and graceful behavior without the optional plugin; do not recreate a community SideChat core. |
| `sdk-preset` | `local-agent-dsh`, `local-agent-dsh-headless` | Test official one-shot/resume with the shipped Web presets and recorded-preset restoration. Keep custom community preset declarations, streaming mirrors, per-request preset selection, and interruption until each is covered. SDK still has no wire-level prompt cancellation. |
| `exec-host`, SSH bootstrap, sandbox, and file copy | `lab`, `eval` | Build low-privilege remote experiment units over managed Node/ripgrep installation, confined execution, cancellation, and upload/download evidence. Keep experiment ledgers and durable reports; there is no remote resident-process supervisor. |
| Connectors MCP import | `capability-catalog` | Reuse Codex/Claude Code discovery and the official manager where it fits. Keep credential-bearing imports, per-tool filters, preset grants, and legacy fallback. The experimental importer drops headers, environment, OAuth, and tool allow/deny lists. |
| Forge review and Session file navigation | `worktrees`, `file-preview`, `quote` | Delegate eligible review navigation and source-line opening to official surfaces. Keep Git/worktree administration, durable per-turn file history, arbitrary preview roots, and generic quote anchors. |
| Computer Use and Inspector | `eval`, `gamedev-suite`, plugin-engineering acceptance | Use real desktop interaction, application activity, CPU profiles, and Slot inspection as acceptance evidence. Do not replace domain orchestration or build another Slot inspector. These packages are experimental and need separate security and platform acceptance. |

### Start previously blocked work

1. **Mobile device lifecycle.** Replace the old reusable process-token QR flow and the handshake's `devicePairing: false` report with one-use official QR/pairing and per-device revocation. Add mobile-only tunnel controls through `settings.remoteConnection.extensions` rather than a second connection settings page.
2. **Remote lab/eval execution.** Start the deferred SSH experiment spike with explicit `host` targeting. New managed bootstrap, sandbox enforcement, and file-copy progress make the spike useful; evidence ownership, host authorization, and non-supervised processes remain separate acceptance items.
3. **SDK one-shot migration.** Run the existing M1 migration against `sdk-preset`, then shrink only the covered one-shot/resume paths. Do not delete `serve` while S8 remains open; shipped declarations and one default per process are not the family's complete preset model.
4. **IM as a thin channel.** The alpha.4 unlock remains available: implement `dsh-im` over official IM lifecycle, history, receipts, and adapters, with Room notification policy and resource authorization as the community increment. This is not newly delivered by alpha.1 and must not fork the transport or stream unfiltered process output.
5. **Office/document ingestion and source backlinks.** Continue the Office integration for reader/library/canvas, and use the new read-only source preview's `sourceLines` navigation for eligible quote/file backlinks. Neither conversion nor line navigation supplies reader's normalized document model or durable file diffs.

### Switch to official interfaces

- **Dependency baseline:** pin all resolved official packages and the Cordis/Loader/Include/Group/Cosmokit/Schemastery family to `0.3.0-alpha.1` / alpha.4. Allow 0.3 in manifest engine and peer ranges without treating `verifiedHost` as a `minHost` increase.
- **SessionData lifetime:** pass the creating `sessionData` service to every direct `ArraySessionData`; bind test fixtures through `MemorySessionDataService`. Service-bound data cannot be adopted by a replacement provider or forked after that provider expires.
- **Session state and projections:** mount `sessionData` before the projection registry, replace removed state/checkpoint/cache calls with `getState(s)`, `getProjections`, and `getProjectionsFromCache`, and handle per-key stopped-state metadata. Batch change frames carry the final log watermark rather than one frame per batch member.
- **Execution hosts:** any new remote execution uses `execHosts`, `toolExecHosts`, `host`, `exec.host`, `setHosts`, and `dsh-*-exec-host` names. Do not rename the eval domain's ordinary word “environment” indiscriminately.
- **Agent creation and subagents:** use `ctx.agents` rather than removed AgentLoop factory methods or declarative `agents` rows. Any future local continuable provider declares `continuable` and `inheritsParentContext`; current external CLI providers remain external one-shot runs.
- **Working directory and activities:** confirm custom compositions inherit `working-directory-context` from their base bundle. New activity contributions use `sessionPanelActivities.register`, not the removed `sessionActivities.registerSource`.
- **Selection and message actions:** migrate ordinary chat selection/actions to official interaction and user-action slots. Preserve quote's non-chat surfaces and message-tools' inline editing, model selection, withdrawal history, and restored-role fallback.

### Retire code, not packages by resemblance

No whole community package has an official alpha.1 replacement with equivalent behavior and data ownership. The following are partial-retirement candidates only after their named parity checks:

- `mobile`: delete custom QR issuance and connection-settings duplication after official QR, pairing, revocation, and tunnel-extension browser acceptance. Keep mobile presentation, tunnel supervision, and the native bridge.
- `quote`: delete the custom Chat selection shadow/codec and the obsolete side-chat host bridge only after official selection and side-conversation parity. Keep generic selection and contribution actions.
- `client-message-tools`: ordinary cloned rendering may shrink, but do not replace the package with experimental rewind. Rewind forks and archives the source, refills no composer, and has no restore or inline model-aware editing.
- `local-agent-dsh-headless`: remove covered one-shot/resume code after SDK-preset parity; keep serve and the interrupt wire.
- `taskpilot`: remove duplicated native job/subagent summaries only after activity-panel parity; keep external CLI trajectories and controls.
- `capability-catalog`: retire only import/management paths whose credentials and per-tool policy are preserved by the official flow.
- `file-preview`: retire a custom renderer only where official source preview covers it; retain durable artifact enumeration, shell-write collection, cold history, and diff history.

Do not retire local-agent providers, `client-session-title-edit`, `local-files`, `context-lens`, `client-ui-voice-input`, `capture`, `worktrees`, `ankh-guard`, or the domain suites by name similarity. Official rewind also does not revert filesystem changes and is unrelated to lab's Git checkpoints.

### Keep the remaining seams open

S8, S10, S12, S13, S14, S15, S17, S19, S20, S21, S22, S23, S25, and S26 remain open. The JSONL package still has no independent compiled Zstandard export, and the preset registry still has no public `./session` entry. S12 projections still replace rather than join surface-node membership. S14 gains a client attention projection, not a Host awaiting-input status. S2 retains durable shell-write coverage. S5 and S7 are unchanged.

### Delivery order

1. Establish the exact alpha.1 host build and a clean community dependency/build/test baseline.
2. Land SessionData, state, manifest, and composition migrations with real lifecycle tests.
3. Integrate mobile, activities, selection, and source navigation in independent owner-package changes.
4. Run SDK-preset, exec-host, Connectors, and rewind parity spikes before deleting old behavior.
5. Treat IM, Office, Computer Use, and remote experiments as separately accepted product increments, with no production cutover implied by this review.

## Alternatives considered

**Upgrade the lockfile and declare compatibility.** Rejected: SessionData constructors and state/cache APIs change at runtime, and a clean cross-host build is required to find all affected callers.

**Retire every package with an official namesake.** Rejected: rewind, sidechat, Connectors, and Computer Use are optional or experimental and explicitly omit community persistence, editing, policy, transport, or workflow requirements.

**Implement every integration in the baseline wave.** Rejected: authentication, remote execution, SDK presets, and product UI replacements need independent acceptance. Mixing them with the baseline would make regressions inseparable.

**Wait for a stable host.** Rejected: an exact tag and independently built checkout give reproducible migration evidence without deploying or publishing the alpha.

## Acceptance criteria

- The exact alpha.1 host installs and builds, and the community workspace completes a clean build and full test run with no alpha.4 or Cordis-alpha.3 resolutions.
- Direct SessionData construction is service-bound, custom compositions retain working-directory context, and real cold/live Session tests pass.
- Every integration has package-level behavior and, where user-facing, browser acceptance proving its preserved boundary.
- The seam registry records closed, partial, and open conditions; no package is removed by name similarity.
- Mobile, SDK, SSH, IM, Office, Computer Use, and product-path retirements are not presented as delivered until their separate acceptance gates pass.

## Risks

SessionData service expiry and the State Map migration can hide lifecycle errors behind type fixes. New official UIs can duplicate community surfaces, while experimental packages are absent from default profiles. Authentication and remote execution carry credential and authorization risks. The upgrade therefore uses exact pins, clean caches, real compositions, staged partial retirement, and no production switch in the audit itself.
