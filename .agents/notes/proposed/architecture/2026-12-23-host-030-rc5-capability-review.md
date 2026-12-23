# Agent Note: Host 0.3.0-rc.5 capability review

Status: proposed

English | [中文](2026-12-23-host-030-rc5-capability-review.zh.md)

## Problem

The npm `next` tag selects `0.3.0-rc.5` (`42235f1263a2`) while `latest` selects `0.3.0-rc.4`; the community baseline is pinned to rc.2 (`3c8592f5417a`). The rc.2-to-rc.5 delta enables Computer Use and its skill by default, adds Host-enforced blocking-question deadlines and application-preview overlays, narrows the built-in Chat preset, and changes shell execution/presentation edge cases. A fresh review must cover the newer Personal Workbench package and must not treat these additions as replacements for external-member coordination, durable history, or prompt cancellation.

## Proposal

Review the exact `dsh-v0.3.0-rc.2..dsh-v0.3.0-rc.5` source delta against all 50 community packages and the seam registry. Land dependency and verification changes independently of product integrations. Route capabilities as follows.

### Integrate with official capabilities

| Official capability | Community consumers | Integration and preserved boundary |
|---|---|---|
| Default Computer Use, the `computer-use` skill, application grants, and `cuaAccess.sessionApps` | `personal-workbench`, `capability-catalog`, `local-agent`, `room` | Discover and present the official tools, skill, and per-Session application activity through the existing catalogs and activity surfaces. Keep explicit per-member grants and bounded workspaces. Host enablement does not authorize an external CLI or Room participant. |
| `ctx.appCastOverlays` and `app-cast.overlay` | `lab`, `eval`, `gamedev-suite`, `dev-suite` | Add keyed annotations to the official desktop preview as experiment and acceptance evidence. Reuse the official capture and subscription lifecycles; do not build another video channel or claim arbitrary browser-page annotation from this desktop-only seam. |
| `userQuestions.ask({ timeoutMs })`, `watchTimeout`, and `holdTimeout` | ordinary root-Agent tools and confirmation flows | Use Host expiry for new bounded human decisions, with owner-only observation and an explicit hold gesture. Room cannot migrate: official questions still reject non-live/delegated callers, while Room owns 30-minute CLI waits, cross-restart late answers, and room-scoped cards. |
| `tool-registry-native.allow` and `working-directory-context.required: false` | mode bundles and future preset declarations | Use executor-level tool admission and separately scoped prompt visibility where a declaration needs them. The current community patches have no custom native-root filter or working-directory suppression to replace. |
| Optional runtime shell descriptions and statusless promoted results | `taskpilot`, `file-preview`, `context-lens` | Retain durable shell-write collection and ACK-based job tracking. Do not infer an exit status from a foreground result promoted to a background job. TaskPilot already tests omitted descriptions and promoted ACKs; no community clone of the official terminal-card parser needs migration. |

### Start previously blocked work

1. **External-member desktop automation.** Start the CUA-MCP provider spike for Claude Code, Codex, Kimi, and DSH. Prove protocol startup, tool discovery, consent, cancellation, workspace confinement, and one real supported-platform action before a per-member opt-in. The default Host setting does not complete this work.
2. **Desktop evidence annotations.** Prototype a lab/eval overlay that marks the target and outcome on an official application preview. Keep the durable experiment ledger and evidence files; the overlay is presentation, not persistence.
3. **Bounded root-Agent confirmations.** New community tools that run as an ordinary live root Agent can adopt Host-enforced question expiry instead of a local timer. Keep Room's separate member-question implementation until its caller and late-answer requirements have an official equivalent.
4. **Earlier unlocked increments.** Remote SSH experiments, IM thin channels, and Office ingestion remain independent work from the earlier RC review. They are not new RC.5 features and are not compatibility prerequisites.

### Switch to official interfaces

- Pin all 444 public DSH packages, including the CLI and Web frontend, to `0.3.0-rc.5`. Move Cordis, Loader, Include, Group, Cosmokit, and Schemastery to `4.2.1`, `1.2.1`, `1.10.1`, and `3.20.1`. Update CI, publishing, the root development dependencies, and release-age exceptions together.
- Keep Quote's optional SideChat peer at `>=0.3.0-rc.2 <0.4.0-0`, with each host line's lockfile resolving the same SideChat version as its Agent and Session packages. RC.5 is the primary baseline, RC.4 receives an independent compatibility run, and RC.3 receives no separate certification. Keep every evidence-based `minHost` unchanged; only `verifiedHost` advances after acceptance. Mobile and Collaboration retain their separate real-device and live multi-host gates.
- Make deployment acceptance explicitly review `ui-cua.enabled`, provider `offerSkill`, and `approvalTimeoutMs`. RC.5 enables the first two and defaults visible approvals to 30 seconds; compositions without `ui-cua` deliberately wait indefinitely instead of expiring an unseen request.
- Treat native tool admission and optional working-directory context as available interfaces for new declarations, not as reasons to rewrite valid existing presets. Revalidate Personal Workbench's prompt compaction against the official skill without deleting its distinct on-demand API method catalog.

### Retire code, not packages by resemblance

No whole community package has an RC.5 replacement with equivalent behavior, persistence, authorization, and lifecycle ownership. Keep `personal-workbench`, `room`, `local-agent-dsh-headless`, `taskpilot`, `mobile`, `client-message-tools`, `file-preview`, `capture`, `capability-catalog`, `worktrees`, `context-lens`, `local-files`, and `ankh-guard`.

Personal Workbench may later remove duplicated safety prose after proving that the official skill is loaded before every CUA call; its compact prompt still owns the on-demand CUA API signatures omitted from that skill. Room's late-answer cards, SDK serve/interrupt, durable file history, rendered fetch, job trajectories, mobile presentation, and guard evidence remain community-owned.

Keep S2, S5, S7, S8, S10, S12–S15, S17, and S19–S27 open. The RC delta adds owner-only classification for the new timeout endpoints, not shared CLI execution authority; it adds no activity grouping, wire-level SDK interrupt, public Zstandard or preset-projection runtime entry, original-HTTP fetch selector, or tool-origin schema. No seam retirement is justified.

### Delivery order

1. Establish the exact RC.5 host build, complete dependency pins, clean community build/test, and artifact gates.
2. Revalidate Quote/SideChat and CUA-enabled browser compositions before advancing only evidence-backed labels.
3. Implement one scoped CUA-MCP provider spike and one lab/eval overlay with independent security and lifecycle acceptance.
4. Adopt Host question deadlines and native tool admission only in owner-package increments with real caller semantics.
5. Consider code retirement only after behavior and data-ownership parity; do not deploy or publish as a side effect of this review.

## Alternatives considered

**Stay on RC.2 because `latest` is RC.4.** Rejected: the requested new RC is published on `next`, its exact Git tag exists, and a full independent build is reproducible. The baseline pins that tag rather than a moving dist-tag.

**Turn off Computer Use globally in every community composition.** Rejected: enablement is a deployment security decision. Community code must make grants explicit and test the new default, not silently override the host's product policy.

**Migrate Room questions to Host timeouts.** Rejected: the official caller restriction and lack of cross-restart late-answer delivery do not satisfy Room's external CLI and room-scoped interaction model.

**Delete Personal Workbench's computer guide because the official skill is now default.** Rejected: the skill owns safety and consent rules, while the Workbench's on-demand guide carries the CUA API method catalog. Only duplicated prose is a retirement candidate.

**Implement every integration in the baseline.** Rejected: desktop authorization, screen overlays, and product UI changes need independent acceptance. The baseline contains dependency, reporting, documentation, and verification changes only.

## Acceptance criteria

- The exact RC.5 host completes all build gates, the community lock contains no RC.2 or old Cordis resolutions, and clean community build/test gates pass.
- Every package advancing `verifiedHost` has matching package.json and bilingual Compatibility text; Mobile and Collaboration remain explicitly unverified without their real acceptance.
- Quote works with SideChat resolved to RC.5 and RC.4 in their respective same-version host closures, and a CUA-enabled composition proves the new default, skill, approval, and teardown behavior without granting external members ambient access.
- Any overlay uses the public keyed service/slot with disposer coverage, and any external desktop spike proves consent, cancellation, confinement, and a real action before enablement.
- No package or fallback is removed without named parity evidence, and the seam registry records that all existing gaps remain open.

## Risks

Default Computer Use expands the model-visible desktop capability and can shadow a same-named user skill. A visible 30-second approval deadline can reject an unattended request, while disconnecting observation does not pause it. Application overlays can expose sensitive window content and must follow capture lifecycles. Mixed latest/next assumptions or partial dependency pins can certify a different runtime from the one under review.
