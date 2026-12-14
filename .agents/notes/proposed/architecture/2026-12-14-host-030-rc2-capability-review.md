# Agent Note: Host 0.3.0-rc.2 capability review

Status: proposed

English | [中文](2026-12-14-host-030-rc2-capability-review.zh.md)

## Problem

The npm `latest` and `next` tags both select `0.3.0-rc.2` (`3c8592f5417a`). The community already adapted to alpha.1 and adopted several alpha capabilities, but the RC stabilizes Computer Use, adds activity-item actions, removes the experimental rewind bundle, and retires the old Computer Use bundle. A fresh review must distinguish completed alpha work from new RC work, and must not treat mixed alpha/RC dependency resolution or product-name similarity as compatibility evidence.

## Proposal

Review the exact `dsh-v0.3.0-alpha.1..dsh-v0.3.0-rc.2` source delta against the existing seam registry and package implementations. Land the reproducible compatibility baseline independently of new product increments. Route capabilities as follows.

### Integrate with official capabilities

| Official capability | Community consumers | Integration and preserved boundary |
|---|---|---|
| `conversation.session.panel.activity.item.actions` | `local-agent`, `room` | Add secondary row actions through `ctx.slots.inject` while retaining each item's existing `goto` / `onStop` owner. This removes the need to overload navigation for a second operation. It does not provide activity groups or close S27; `taskpilot` must not republish native jobs or subagents. |
| Built-in Computer Use and the shipped `cua-mcp` profile | `local-agent-claude-code`, `local-agent-codex`, `local-agent-kimi`, `local-agent-dsh`, `room` | Use the existing MCP channel of each provider for explicit per-member desktop access. Require an opt-in server grant, a bounded workspace, consent handling, and authorization evidence. Desktop access must not become ambient for every member or Room participant. |
| Computer Use application activity and Inspector | `eval`, `lab`, `gamedev-suite`, `dev-suite` | Use real desktop interaction and application activity as experiment and acceptance evidence. Keep experiment ledgers, environment fingerprints, domain orchestration, and platform/security acceptance. Do not build another Slot inspector or claim unsupported desktop platforms. |
| Official Connectors plus `cua-mcp` | `capability-catalog` | Discover the configured Computer Use server through the official server inventory. Keep credential references, per-tool grants, and preset authorization; do not create a second connector inventory or silently bypass the existing refusal to alter official rows without equivalent filtering. |
| Device lifecycle, SideChat, SDK presets, exec-host, source-line navigation, and Forge | `mobile`, `quote`, `local-agent-dsh`, `lab`, `file-preview`, `worktrees` | Revalidate the integrations already landed on alpha.1 instead of reimplementing them. Mobile still needs real-device acceptance; SideChat remains optional and experimental; SDK serve/interrupt, durable file history, and worktree administration remain community-owned. |
| IM and Office/document capabilities | `reader`, `library`, `canvas`, `room` | Continue the previously unlocked thin-channel and document-ingestion proposals. These are earlier host capabilities, not new RC features; preserve Room notification policy and the reader/library normalized document model. |

### Start previously blocked work

1. **External-member desktop automation.** Start a CUA-MCP spike now that Computer Use is a built-in setting and `cua-mcp` is a shipped, non-experimental profile. Prove `initialize`, `tools/list`, consent, cancellation, workspace confinement, and one real desktop action before enabling it in a provider. The four providers already have MCP transports, so the adapter should be shared in policy rather than forked per CLI.
2. **Actual remote SSH experiments.** The lab's local exec-host verification is complete, but an external host, credentials, bootstrap, authorization, and evidence retrieval have not been exercised. Eval can then reuse the lab path; Docker-specific fingerprints remain separate.
3. **Secondary activity operations.** Use the new RC item-actions slot for a concrete Local Agent or Room operation that cannot fit the existing single `goto` action. Do not invent a second activity registry or treat the slot as S27 grouping.
4. **IM and Office increments.** These remain viable starts from the alpha capability wave, but are independent product work and not prerequisites for RC compatibility.

### Switch to official interfaces

- Pin every resolved public DSH package, including the CLI, Web frontend, SDK, and transitive optional bundles, to `0.3.0-rc.2`. Move Cordis, Loader, Include, Group, Cosmokit, and Schemastery from their alpha.4 pins to the RC's stable releases. Do not leave a full `dsh` runtime on alpha.1 beside RC community types.
- Align Quote's exact optional SideChat peer with `0.3.0-rc.2`. Keep broad peer ranges and every evidence-based `minHost` unchanged; only `verifiedHost` advances after acceptance. Mobile and Collaboration remain unverified until their real-device and live multi-host gates pass.
- Migrate any old profile selecting `@deepseek-ai/dsh-cua-bundle` to the built-in `ui-cua.enabled` setting or `@deepseek-ai/dsh-web-app/cua.patch.yml`, and remove any `@deepseek-ai/dsh-client-ui-rewind` profile or import references. Community source currently has neither reference; deployment profiles still require the official migration checks.
- Keep Agent creation through `ctx.agents`. RC.2 accepts legacy declarative `agents` configuration with a warning rather than a validation failure, but that compatibility easing is not a reason to restore removed community configuration.
- Treat Local Agent / Room item actions as an optional RC interface migration. The current alpha activity registrations remain valid, so this is an independent UI increment rather than a baseline blocker.

### Retire code, not packages by resemblance

No whole community package has an RC.2 replacement with equivalent behavior, persistence, authorization, and lifecycle ownership. In particular, keep `client-message-tools`, `local-agent-dsh-headless`, `taskpilot`, `mobile`, `quote`, `file-preview`, `capability-catalog`, `worktrees`, `context-lens`, `local-files`, `client-ui-voice-input`, `capture`, and `ankh-guard`.

Official rewind has itself been removed. It is no longer a candidate replacement for message-tools' inline editing, model-aware restore, or withdrawal history; existing `origin: 'rewind'` Sessions remain ordinary readable history. There is no community rewind integration to migrate.

The RC requires only partial or already-completed retirements: custom mobile QR/login and Quote / Reader dead side-chat bridges are already removed. SDK-preset may later shrink covered one-shot/resume code, official source rendering may shrink eligible File Preview renderers, and official Connectors may shrink legacy management only after their respective parity checks. S8 still forbids retiring serve/interrupt, and S27 still forbids deleting activity-group fallbacks.

Keep S2, S5, S7, S8, S10, S12–S15, S17, and S19–S27 open. The RC adds an activity-item action slot, not activity grouping; LiveShare only classifies a new CUA owner-only endpoint and does not close S24. No seam retirement is justified by this RC delta.

### Delivery order

1. Establish the exact RC host build, complete dependency pins, clean community build/test, and artifact gates.
2. Revalidate SideChat and activity compositions, then advance only evidence-backed `verifiedHost` labels.
3. Implement one scoped activity-action improvement and one CUA-MCP provider spike with independent acceptance.
4. Run the external SSH, IM, and Office proposals as separately accepted product increments.
5. Consider further code retirement only after behavior and data-ownership parity; do not deploy or publish as a side effect of this review.

## Alternatives considered

**Declare RC compatibility from the alpha.1 lockfile.** Rejected: the SDK's full `dsh` dependency pulls optional bundles and the retired CUA bundle, so partial overrides produce a mixed alpha/RC runtime. Every resolved public package must move together.

**Implement every newly available integration in the baseline.** Rejected: desktop authorization, remote credentials, and product UI changes need independent security and behavior acceptance. The baseline contains dependency and verification changes only.

**Retire packages with official namesakes.** Rejected: official capabilities do not replace community durable history, external-process ownership, prompt cancellation, editing, or domain workflows. Rewind is removed rather than a new replacement.

**Treat the new activity-actions slot as activity grouping.** Rejected: the slot adds row-end controls but has no `group`, `mergePriority`, or `sourceActivityId` semantics, so S27 remains open.

## Acceptance criteria

- The exact RC.2 host builds successfully, the community lock contains no alpha.1 or Cordis-alpha.4 resolutions and no retired bundle references, and clean community build/test gates pass.
- Every package advancing `verifiedHost` has matching package.json and bilingual Compatibility text; Mobile and Collaboration remain explicitly unverified without their real acceptance.
- A CUA-MCP spike proves protocol startup and tool discovery before any desktop action, then separately proves consent, cancellation, confinement, and an actual supported-platform action.
- Activity actions use the public keyed slot without duplicate registries, and the SideChat browser flow passes on RC.2 before Quote is marked verified.
- No package or fallback is removed without named parity evidence, and the seam registry records that all existing gaps remain open.

## Risks

CUA exposes real desktop input and application data, so implicit member grants or shared Room authorization would be a security regression. Native helpers and permissions can make protocol startup slower or platform-specific. SideChat remains optional, and Remote / client behavior cannot be inferred from typechecking alone. A large exact-pin set also needs regeneration from each future host tag to avoid another mixed dependency graph.
