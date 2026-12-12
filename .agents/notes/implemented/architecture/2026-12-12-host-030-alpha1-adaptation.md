# Agent Note: Host 0.3.0-alpha.1 adaptation

Status: implemented

English | [中文](2026-12-12-host-030-alpha1-adaptation.zh.md)

## Problem

Host 0.3.0-alpha.1 removes SessionData's unbound array constructor, moves Session state onto the data service, changes Agent creation, renames execution hosts, adds a fifth shipped preset, removes the Settings Plugins shortcut, and introduces official capabilities that overlap community plugins. The repository needed a reproducible compatibility baseline without turning version-number updates into unsupported minimum-host claims or deleting product behavior by resemblance.

## Decision

Pin the exact host tag `dsh-v0.3.0-alpha.1` (`741a7ae1a55f`) and independently build it before changing the workspace. Official packages resolve to `0.3.0-alpha.1`; Cordis, Loader/Include/Group, Cosmokit, and Schemastery use their alpha.4 line. CI and publish workflows use the same tag. `fs-exec-host` replaces `fs-env`, and `working-directory-context` enters the resolved graph. Manifest engine ranges admit the 0.3 line through `<0.4.0-0`, and every official DSH peer range includes `^0.3.0-alpha.1`. Minimum-host floors remain evidence-based and unchanged.

Bind every direct `ArraySessionData` to its creating `sessionData` service. Local Agent member creation/restoration passes its Context, and file-preview cold reads require the service explicitly. Test-only detached and in-memory Sessions use `MemorySessionDataService`; `provideSessionStoreFixture` mounts it idempotently and returns the existing in-memory Store, so provider tests need no production fallback. Every projection-registry composition mounts a data provider first, including `root` receivers and direct construction. Capability Catalog and Canvas Novel declare the test-only persisted provider dependency.

Add the shipped `chat` preset's official English and Chinese display copy to Capability Catalog, keeping all five built-ins on the shared display fold. Move the Basic account-notification browser test from the removed Settings Plugins button to the sidebar's Global panels → Plugins navigation. These are narrow API adaptations, not product migrations.

Record the four capability outcomes separately from the baseline in [the capability review](../../proposed/architecture/2026-12-12-host-030-alpha1-capability-review.md): integrate official capabilities, start unblocked work, migrate interfaces, and retire code only after parity. No whole package retires in this wave. In particular, Mobile keeps its presentation, tunnels, and native bridge while preparing to replace custom QR/device handling; experimental rewind does not replace message-tools' inline edit/restore; SDK-preset does not eliminate the family's cancellation driver; the binary Host `AgentStatus` does not become awaiting-input.

Advance `verifiedHost` to 0.3.0-alpha.1 on the 47 packages that already declare it, and update both README languages and the generated package map. Do not add the field to Mobile or Collaboration: their real-device and live multi-host acceptance is not complete even though their repository tests pass. `minHost` remains separate from the latest verified version.

### Capability boundaries

Mobile can adopt one-use QR pairing, per-device revocation, presence, and `settings.remoteConnection.extensions` instead of its custom connection settings and reusable process-token QR flow. TaskPilot, Local Agent, and Room can publish work through `sessionPanelActivities`, without deleting external-run ownership or list leases. Lab/eval can start an `exec-host` SSH spike using managed bootstrap, sandboxing, and file copy. `local-agent-dsh` can test one-shot/resume through `sdk-preset`, while serve and interrupt remain necessary. Quote/reader integrations with official sidechat are optional because that plugin is experimental and absent by default. Connectors, Forge, Computer Use, Inspector, and source-line navigation are incremental integrations, not whole-package replacements.

S8, S10, S12, S13, S14, S15, S17, S19, S20, S21, S22, S23, S25, and S26 remain open. There is still no public standalone Zstandard runtime export, preset Session projection export, SDK prompt cancellation, restored-assistant surface projection, tool-origin schema, plugin event forwarding, preset guide declaration, public turn-scroll service, per-call raw HTTP selection, or standard tool execution interval. The seam registry records these results and the partial unlocks.

## Alternatives considered

**Only update the lockfile and verified labels.** Rejected: direct SessionData construction, provider mounting order, preset copy keys, and the Plugins navigation changed at runtime. Clean builds and real compositions were required to find them.

**Retire packages with official namesakes.** Rejected: official rewind, sidechat, Connectors, Computer Use, and remote execution omit community persistence, editing, authorization, transport, or workflow requirements. Partial retirement waits for package-level parity.

**Land every official integration in this wave.** Rejected: authentication, remote execution, SDK presets, and UI replacement carry independent security and behavior acceptance gates. The compatibility baseline does not switch those products or production 3080.

**Treat test failures as host defects or add null fallbacks.** Rejected: the MCP failures came from missing `sessionData` in test composition, the Codex failures from the same missing provider in test doubles, and Basic's failure from the removed Settings shortcut. The fix uses official lifecycles and current navigation, not silent degradation.

## Consequences

The exact alpha.1 host completes its full build with 11 gates. The community workspace completes its recursive build and full test command with exit zero. All 43 self-mounting package tarballs verify, including generated Remote types and client registration headers. Capability Catalog passes 320 tests, Local Agent 645, Codex 284, Claude Code 301, Kimi 416, DSH 272, Canvas Novel 344, File Preview 241 plus one existing skip, and Basic's real browser account-notification scenario passes. Shared script tests pass 420 with five skips. Hygiene, plugin independence, collections, release groups, workflows, build-script declarations, package map, install-spec floors, Agent Note format/classification, and all 1,034 translation pairs pass.

No production deployment, npm publication, live device pairing, remote SSH experiment, IM/Office/Computer Use increment, or product-path retirement is claimed. Mobile and Collaboration intentionally remain without `verifiedHost`, awaiting real-device and live-federation acceptance. The Basic mirror check remains red on pre-existing source/test differences; no mirror sync or push was attempted. `pnpm peers check` still reports the pre-existing `use-sync-external-store@1.2.0` React <=18 declaration beside installed React 19, not a new alpha regression.
