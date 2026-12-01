# Agent Note: host 0.2.3 alpha adaptation and durable plugin records

Status: implemented

English | [中文](2026-11-30-host-023-alpha-adaptation.zh.md)

## Problem

The three 0.2.3 alpha host tags share some APIs but not one runtime surface. Alpha.1 and alpha.2 use React 18 and the tool-executor packages; alpha.3 uses React 19 and the tool-registry packages. Their Cordis lines also differ. A browser bundle or dependency lock accepted on one tag is not evidence for another.

The hosts also reject the community's old custom Session event vocabulary on cold reads. Room, Local Agent, and Canvas must retain their business history without changing the released core log or putting log-only records into the model surface.

## Decision

Keep three exact, independently installed baselines. Alpha.1 uses Cordis 4.1.0 and the 1.1.0 Loader/Include/Group trio; alpha.2 uses Cordis 4.2.0-alpha.1 and 1.2.0-alpha.1; alpha.3 uses Cordis 4.2.0-alpha.2 and 1.2.0-alpha.2. The Node floor is ^24.22.3 || >=26.13.1. All three browser builds expose CSS through `meta.stylesheets`; only alpha.3 adopts React 19 and the Native/PTC tool registries. Each tag has its own lockfile, build, and acceptance result.

Read the current working directory through `workingDirectory`, falling back to the original header cwd where the public selector already does so. Delegate DeepSeek request credentials through the official account/auth services. Mobile admission uses the Connection service and official entry URLs. Preset restoration imports the official registry root and folds `agentPresetProjectionDefinition`. When alpha.1's root fails on unrelated transitive imports, the loader falls back to the compiled pure projection already shipped in that package, never to a silent `default`; the upstream `./session` export requested in the seam registry will retire that bridge. Alpha.1/2 retain executor resolution while alpha.3 uses `ToolStep.capture()`. Tool enumeration probes `getAll()` before the older `schemas()` face. A headless Agent joins a preset only when its registry has a default id, passed explicitly to `mount()`; an enabled registry without a default leaves the global composition unchanged. Collaboration tests distinguish request admission from later `returnClaims()` replay: each request id keeps its first accepted author.

Durable Zstandard logs use structural frame ranges, not decompression from every magic-looking suffix: Node 24.22 accepts concatenated frames, and joining those results would duplicate events. The JSONL root does not expose an independent frame API, so S26 tracks the remaining public-entry request. Tests distinguish the official snapshot from business-read normalization, compose SystemPrompt with the real projection registry, use branded tool IDs, and return PTC `output`.

### Durable plugin records

New Room, Local Agent, and Canvas facts are appended through `appendPluginRecord()` as `plugin:room/*`, `plugin:local-agent/*`, and `plugin:canvas/*`, with `ignorable: true`. They never enter the model surface. Business readers normalize owned records to the previous in-memory names, while persisted rows and relationship repair retain the original record envelope. The browser Room definition applies the same normalization to live and cold records.

`scripts/migrate-plugin-session-records.ts` is the explicit offline migration for known v4 log-only events. It reads an offline store and writes a NEW directory, preserving core events, payloads, sequence numbers, timestamps, compression frames, and the header. It refuses in-place use, an existing output, mixed compression, torn frames, and opaque model-surface metadata. Every output is reopened through the real host reader. There is no startup rewrite. Production data requires an explicitly approved, stopped-instance migration from a verified copy. Official generation migration remains separate from the v4 plugin-record conversion. Reader-expanded source ranges are compared by relationship rather than serialized spelling, and the built host is loaded through native ESM so the documented tsx CLI preserves the transitive rrule default import.

### Product boundaries

Context Lens keeps its existing analysis and presentation. It learns the new plugin-record envelope and preserves system/notification inputs, but does not switch to the official Trajectory or remove capabilities in this migration.

SideChat was unpublished and is removed rather than migrated to the official `/side`; a later product design starts from the official capability review. Its removal is independent of host record migration.

Capability Catalog migrates eligible MCP servers to the official manager, including credential references. Per-tool disablement remains a hard requirement: such a server returns to the legacy connector without duplicate registration. Management UI retirement waits for a filter-preserving user flow.

## Alternatives considered

**One artifact and one lockfile for every alpha.** Rejected: React and tool-registry identities differ, and the Cordis dependency graph is part of the observed runtime, not an implementation detail.

**Import the registry's `src/session.ts` subpath to avoid its dependencies.** Rejected after runtime and generator checks: Node does not strip TypeScript under `node_modules`, and the alpha.2 analyzer rejects a non-relative `.ts` import. The supported root export works with the matching official Loader.

**Extend `KNOWN_SESSION_EVENT_TYPES` or restore old custom event names on disk.** Rejected: the released reader owns the vocabulary. Normalization belongs only at the business-read boundary.

**Automatically rewrite existing Session stores.** Rejected: history migration is explicit, offline, non-destructive, and validated by the host reader.

**Reduce Context Lens to Trajectory or preserve SideChat because its replacement is incomplete.** Rejected by the product decision: Lens remains intact for comparison, while the unpublished SideChat package is retired for replanning.

## Consequences

Installation and release must select the artifact built for the exact host tag. A green alpha.1 or alpha.2 result cannot certify alpha.3, and alpha.3 cannot certify either earlier line. Existing custom logs need the explicit migration before a strict host can reopen them; core logs need no conversion.

The MCP migration retains two execution paths until per-tool policy can move without losing control. No other whole package retirement is implied by this compatibility work.

## Deferred

The next independent capability reviews are: an IM adapter over the official message core with Room's notification policy; low-privilege SSH experiments and evidence collection over `ctx.environments`; Office/document tool integration with the web preview fallback; optional cloud transcription with an explicit privacy choice; and Schedule observation delivery for eval/lab evidence. None is presented as delivered here. SSH does not inherit a Session sandbox or remote process supervision, and SDK migration does not gain wire-level cancellation.

Context Lens will be compared with the real Trajectory before any reduction. SideChat will be planned afresh. TaskPilot may evaluate official native jobs/subagent surfaces without dropping external CLI interruption or model-level trajectories.

## Testing

Each tag requires its own clean build, complete workspace tests, script and convention gates, real host compositions, and packed-artifact checks. The fixtures exercise real JSONL and Zstandard logs, cold recovery, preset restoration, MCP stdio execution and credential rotation, and browser module/style loading. No result is inferred from another tag or from TypeScript compilation alone.

The production offline copy contained 6,738 legacy community records. 6,689 across 85 sessions were converted in the candidate store, and all 524 selected v4 logs reopened with alpha.3. Three historical sessions (49 records) remain byte-preserved because official migration rejects their historical structure (v0 inbox/history handling and a v3 step relationship); they are not counted as recovered. Every original file remains in the backup.
