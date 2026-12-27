# Agent Note: Host 0.4.0-rc.1 adaptation

Status: implemented

English | [中文](2026-12-27-host-040-rc1-adaptation.zh.md)

## Problem

The community compatibility baseline stopped at `0.3.0-rc.5`. npm `next` publishes `0.4.0-rc.1`, whose 892 non-merge commits remove public APIs, change Workspace persistence and Session search, and introduce stricter Cordis and TypeScript identities. A partial pin or dependency-only upgrade would certify a mixed runtime and leave browser and Host lifecycle breakage undetected.

## Decision

Pin the exact `dsh-v0.4.0-rc.1` tag (`a27af8b2726e`) and generate overrides and release-age exclusions for 449 public DSH packages plus seven shared runtime packages. Cordis is `4.3.0`; Loader, Include and Group are `1.3.0`; Timer is `1.4.0`; Cosmokit is `1.11.0`; Schemastery is `3.21.0`; OpenTelemetry remains `1.9.1`. CI and publishing use the same tag. Official peer ranges and engine ceilings allow 0.4, while evidence-based `minHost` floors stay unchanged.

The source migration covers every direct hit found by the upgrade guides and clean builds:

- Six `MessageSourceMap` contributions move to `@deepseek-ai/dsh-llm/types`; 155 associated Remote, UI Session and authentication service keys move to colon form.
- Dev Suite drops the removed Workflow/Ralph rows and the generated whitelist drops `ralph`.
- Message Tools derives unsettled tools from Chat Nodes with the old `legacy.runningCalls` fallback and uses the new bubble-width token. Eval and Datasets use the new composer-overlay layout.
- Room, File Preview, Local Files and Canvas use shared Session projection reads instead of the removed `client/directories` export, preferring `session.workingDirectory()` when present without importing RC-only helpers on older hosts.
- Collaboration and Game read either the old Workspace `path` or the new default Environment main directory. Collaboration and the multi-host probe grant and consume `session/searchStream`, with NDJSON collection and `hit.match.snippet`.
- Missing optional host Remotes skip business panels. Agent fixtures use `enter` + `announce` and the unified factory `start(request)`. The account-notification browser test follows the new plugin-manager DOM.

All 48 packages that declared `verifiedHost` advance to RC.1 with matching bilingual Compatibility text. Mobile and Collaboration deliberately remain without it pending real-device and live multi-host acceptance. No whole package or existing seam fallback is retired. The [capability review](../../proposed/architecture/2026-12-27-host-040-rc1-capability-review.md) separately routes official integrations, newly unblocked work and later partial retirements.

## Alternatives considered

**Pin only the directly imported packages.** Rejected: Typert, Cordis, official peer closures and SideChat require one version across the entire runtime. The complete generated pin set prevents a mixed host line.

**Use the new directory helpers everywhere.** Rejected: `listedWorkingDirectory` and `resolveWorkingDirectory` did not exist on RC.5. A shared-state compatibility read preserves the existing `minHost` floors while using the new Session method when available.

**Advance every `minHost` to RC.1.** Rejected: compatibility fallbacks remain in production where older hosts need them. Only `verifiedHost` records the new audit.

**Bundle the new product integrations and package retirements.** Rejected: SessionSearch, Code Viewer, CUA extensions, multi-directory authorization and queue recovery need independent behavior and security acceptance. This baseline contains dependency, compatibility, reporting, documentation and verification changes.

## Consequences

The lockfile contains no RC.5 or old Cordis resolutions. The compatibility report shows 48 `current` packages and Mobile and Collaboration `behind` for their stated acceptance reasons. Obsolete Workflow/Ralph composition rows, dot-form service keys, the Chat legacy dependency, the composer-overlay attribute and search-only `openAt` settings are removed. S2, S5, S7, S8, S10, S12–S15, S17 and S19–S27 remain open.

No production deployment, npm publication, mirror synchronization, branch push or production Workspace-v3 migration is implied. New integrations proceed as independent owner-package increments after their parity and security checks.

## Testing

- The exact RC.1 host completed all 12 build gates with Node 24.22.3. All 50 community packages passed the recursive TypeScript check and recursive build.
- The full `pnpm gate` passed all 17 steps in 717 seconds, including the complete recursive test command (553 seconds), script tests, full repository hygiene, document gates, built-panel checks and verification of 44 packed plugin tarballs.
- Focused evidence includes 805 Room tests, 112 Quote tests, 657 Local Agent tests, 63 Headless tests, 1112 optional-Remote tests, 108 Collaboration tests, 115 Game tests and 263 Message Tools tests. The Basic account-notification acceptance and the DSH account-launch integration also passed independently after their respective DOM-selector and timing investigations.
- Full-tree hygiene scanned 6628 files with no finding. All 1034 Agent Notes passed format and classification checks, and 1087 bilingual pairs are synchronized.
