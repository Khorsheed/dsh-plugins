# Agent Note: Host 0.4.0-rc.1 capability review

Status: proposed

English | [中文](2026-12-27-host-040-rc1-capability-review.zh.md)

## Problem

The community baseline is pinned to `0.3.0-rc.5` (`42235f1263a2`), while npm `next` selects `0.4.0-rc.1` (`a27af8b2726e`) and `latest` selects rc.5. The exact RC delta contains 892 non-merge commits, 28 upgrade guides, 13 added packages and eight removed packages. It changes Workspace persistence, Chat snapshots, Session search, associated Cordis service keys and several public client faces. A dependency-only upgrade would miss runtime breakage; a name-only product review would incorrectly retire community persistence, authorization and lifecycle ownership.

## Proposal

Review the exact `dsh-v0.3.0-rc.5..dsh-v0.4.0-rc.1` delta against all 50 community packages and the seam registry. Land the compatibility baseline independently of product integrations. Pin 449 public DSH packages, including the CLI and Web frontend, plus Cordis, Loader, Include, Group, Timer, Cosmokit and Schemastery to the same host tag.

### Integrate with official capabilities

| Official capability | Community consumers | Integration and preserved boundary |
|---|---|---|
| `ctx.sessionSearch`, `session/searchStream` and the default SQLite provider | `personal-workbench`, `collaboration`, `room` | Adopt ranked substring search with streamed excerpts and exact highlights. Keep owner-visible Session filtering, per-hit authorization, safe excerpt reads and archive policy. The search provider does not authorize callers or replace domain-owned history reads. |
| Root-scoped `code.viewer` factory | `file-preview`, `local-files` | Render eligible source through the shared read-only CodeMirror factory inside the existing community pages. Keep durable turn files, shell-write collection, cold history, diff history, arbitrary preview roots and the owner-approved standalone File Preview page. |
| Input candidate refresh, custom icons and `client-input-trigger` | `quote`, `room`, `mobile` | Add live candidate refresh and declared reference icons. Custom compositions mount the new service beside the menu. Keep Quote's codec, attributed plain-text fallback, deletion guard and non-chat selections. |
| `session/resumeQueue` and continuable-child inbox control | `room`, `taskpilot` | Use the official idempotent wake for eligible native Sessions without inserting another message. One-shot and cold external CLI children remain on community execution and recovery paths. |
| `cuaPrograms.registerExtension`, `release`, `releaseInputs`, and the CUA runtime skill | `personal-workbench`, `lab`, `eval`, `gamedev-suite` | Add private desktop evidence tools with explicit initializers and lifecycle cleanup. Keep consent, workspace confinement and experiment evidence ownership. Compare the official API catalog before removing any Workbench guide text. |
| Workspace environments and explicit `hostId` file coordinates | `collaboration`, `room`, `lab`, `eval`, `file-preview`, `local-files` | Evolve from the compatibility main-directory read to reviewed multi-directory and remote-host resource handling. Do not broaden existing file grants implicitly. |
| `pluginNavigation.openSection`, `openItem`, and `openBundle` | `capability-catalog`, `local-agent`, `ankh-guard` | Deep-link settings and diagnostic actions through the public navigation service instead of DOM addressing, with the existing hidden action when the service is absent. |
| `progress-updates`, chat Markdown selection, and the Typert API extractor | mode bundles, `quote`, `capability-catalog` | Reuse the official progress section where its text matches, preserve richer Markdown selections with a DOM fallback, and evaluate source API evidence for catalog and plugin-engineering diagnostics. The extractor does not make Typert generation standalone. |
| Expanded SDK query, native command, approval and user-question flows | `local-agent-dsh`, `local-agent-dsh-headless` | Extend same-preset SDK parity tests and reuse covered native interactions. The SDK still has no prompt-cancel or session-close method, so the community serve/interrupt wire remains. |

### Start previously blocked work

1. **Multi-directory and multi-host Workspace projects.** Build the next Collaboration and Lab/Eval increments on Environment resources, `WorkspaceLocation`, and `exec-host-policy`. Keep the current main-directory authorization behavior until multi-directory grants and remote file previews have independent acceptance.
2. **Private desktop evidence tools.** Start a Lab/Eval CUA extension that records targets and outcomes through the official program runtime. Prove consent, cancellation, teardown and one real supported-platform action before enabling it.
3. **Owner-scoped full-history Personal Agent search.** Replace the bounded `sessionQuery.searchSessions` path only after `sessionSearch` proves equivalent owner filtering, safe message excerpts, pagination and incomplete-index reporting. CJK substring matching and ranked highlights are now available.
4. **Native continuable-child queue recovery.** Migrate eligible Room and TaskPilot wake paths to `resumeQueue`, then remove only locally duplicated wake logic covered by real cold/live child tests. External one-shot providers keep their existing recovery.
5. **Richer live reference selection.** Add refreshable project/session candidates and declared icons to Quote and Room, and evaluate official Markdown selection for citations. These are product increments, not prerequisites for the RC baseline.

### Switch to official interfaces

- **Dependencies and declarations:** pin the complete RC.1 closure, update CI/publishing tags, allow host 0.4 in engines and official peer ranges, and regenerate the lockfile and official-tool inventory. Evidence-based `minHost` values remain floors; only `verifiedHost` advances after acceptance.
- **LLM declarations:** merge `MessageSourceMap` contributions from Ankh Guard, Worktrees, Game, Room (two), and Message Tools into `@deepseek-ai/dsh-llm/types`.
- **Cordis keys:** migrate associated `remote.*`, `uiSession.*`, and `connection.authentication` service keys to colon form. Property access remains dotted. Pin `std:timer` with the shared runtime family.
- **Optional remotes and Agent fixtures:** skip business panels when their host Remote is absent, and update Agent fixtures to `enter` + `announce` and the unified factory `start(request)` lifecycle.
- **Removed packages:** delete Dev Suite's Workflow/Ralph rows and the generated `ralph` whitelist entry. No community package mounts the other removed Workflow, agent-presentation, or tool-exec-host packages.
- **Chat:** derive unsettled tools from current Chat Nodes while retaining the old `legacy.runningCalls` fallback; use the new user-bubble width token.
- **Session directories:** replace the removed `api-session-controller/client/directories` imports in Room, File Preview, Local Files, and Canvas with a shared-state compatibility read. Prefer `session.workingDirectory()` when present, retain the old projection fallback, and do not import the RC-only directory helpers on older hosts.
- **Conversation views:** replace the removed composer-overlay attribute with the official flex and negative-margin layout in Eval and Datasets.
- **Session search:** grant `session/searchStream`, consume its NDJSON frames in the multi-host probe, preserve `archived: 'include'`, read `hit.match.snippet`, and remove obsolete `openAt` search overrides.
- **Workspace:** read the old `path` or the new default Environment main directory in Collaboration, Game, and Mobile acceptance code. Workspace storage v3 and the new Session event prevent an in-place downgrade after first launch; back up storage before acceptance and use a separate RC home.
- **Revalidate without mechanical rewrites:** compaction pressure/default changes, job detach events, SDK native interactions, input/command service splits, PTC scoped REPL convergence, and explicit remote file coordinates. Existing source has no direct matches for the removed Agent carrier, parent-options, Forge, JobRegistry-subclass, or PTC configuration APIs.

### Retire code, not packages by resemblance

No whole community package has an RC.1 replacement with equivalent behavior, persistence, authorization, and lifecycle ownership. Keep `personal-workbench`, `room`, `local-agent-dsh-headless`, `taskpilot`, `mobile`, `client-message-tools`, `file-preview`, `local-files`, `capture`, `capability-catalog`, `worktrees`, `context-lens`, `collaboration`, and `ankh-guard`.

This baseline retires only obsolete code and configuration: Workflow/Ralph composition rows, the stale whitelist entry, dot-form associated keys, the Chat legacy dependency, the composer-overlay attribute, and search-only `openAt` settings. Later partial-retirement candidates are the custom source renderer after `code.viewer` parity, Workbench's bounded search after owner-scoped `sessionSearch` parity, duplicated Workbench CUA prose after official-skill parity, Quote's DOM selection read after Markdown parity, and native queue-wake duplicates after continuable-child acceptance.

S2, S5, S7, S8, S10, S12–S15, S17, and S19–S27 remain open. RC.1 still lacks bash path reporting suitable for durable cold history, standalone Typert generation, wire-level SDK prompt cancellation, registration-time Skill `source` validation, surface-preserving restore projection, tool-origin schema, non-binary Agent status, public catalog-child and Zstandard/preset-projection entries, plugin event forwarding, preset guides, public turn scrolling, last-reply fallback, raw HTTP fetch selection, standard tool execution timing, shared CLI authority, and activity grouping.

### Delivery order

1. Establish the exact RC.1 host build, dependency pins, clean community build/test, and artifact gates.
2. Land only the upgrade-guide and source-delta migrations, with focused tests for Chat Nodes, Workspace environments, streamed search and service keys.
3. Advance `verifiedHost` and bilingual Compatibility labels only for packages covered by the community gates; Mobile and Collaboration retain their separate real-device and live multi-host gates.
4. Implement SessionSearch, Code Viewer, CUA extensions, queue recovery and input improvements as owner-package increments with behavior and browser acceptance.
5. Remove duplicated behavior only after named parity evidence. Do not deploy, publish, or start a production Workspace-v3 migration as a side effect of this review.

## Alternatives considered

**Stay on RC.5 because it is `latest`.** Rejected: the requested new RC is published on `next`, its exact Git tag exists, and the complete host build is reproducible. Pin the tag rather than a moving dist-tag.

**Treat every official namesake as a package replacement.** Rejected: the new official capabilities do not supply the community plugins' durable ledgers, member authorization, external CLI ownership, arbitrary previews, mobile presentation, or guard evidence.

**Migrate all multi-directory authorization in the baseline.** Rejected: changing one main directory into a resource list expands the authority model. Preserve existing behavior first, then accept multi-directory grants independently.

**Implement every integration in the baseline.** Rejected: product UI, remote authorization, desktop automation, and data-ownership changes need independent acceptance. The baseline contains dependency, compatibility, reporting, documentation and verification changes.

## Acceptance criteria

- The exact RC.1 host completes all 12 build gates, the community lock contains no RC.5 or old Cordis resolutions, and clean community build/test gates pass.
- Every direct upgrade-guide hit is migrated or explicitly recorded as absent; focused Chat, Workspace, search and permission tests pass.
- Every package advancing `verifiedHost` has matching package.json and bilingual Compatibility text; Mobile and Collaboration remain explicitly unverified without their real acceptance.
- No package or fallback is removed without named parity evidence, and the seam registry records the still-open gaps.
- Product integrations and partial retirements have separate behavior, authorization, lifecycle and, where user-facing, browser acceptance.

## Risks

Workspace v3 rewrites durable state that an older host refuses, so acceptance needs an isolated home and backup. Streaming search changes both transport and authorization names. Associated-service compatibility normalization is temporary. Compaction defaults can move token and cost behavior without a compile error. CUA extensions and remote files cross process and machine trust boundaries. Mixed latest/next assumptions or partial dependency pins can certify a different runtime from the one under review.
