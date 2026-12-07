# Agent Note: host 0.2.3 alpha adaptation and durable plugin records

Status: implemented

English | [中文](2026-11-30-host-023-alpha-adaptation.zh.md)

## Problem

The 0.2.3 alpha host tags share some APIs but not one runtime surface. Alpha.1 and alpha.2 use React 18 and the tool-executor packages; alpha.3 and alpha.4 use React 19 and the tool-registry packages. Alpha.4 also splits Session interfaces from their runtime implementation. Their Cordis lines differ. A browser bundle or dependency lock accepted on one tag is not evidence for another.

The hosts also reject the community's old custom Session event vocabulary on cold reads. Room, Local Agent, and Canvas must retain their business history without changing the released core log or putting log-only records into the model surface.

## Decision

Keep an exact, independently installed baseline for every adopted tag. Alpha.1 uses Cordis 4.1.0 and the 1.1.0 Loader/Include/Group trio; alpha.2 uses Cordis 4.2.0-alpha.1 and 1.2.0-alpha.1; alpha.3 uses Cordis 4.2.0-alpha.2 and 1.2.0-alpha.2; alpha.4 uses Cordis 4.2.0-alpha.3, the 1.2.0-alpha.3 trio, Cosmokit 1.10.0-alpha.3, and Schemastery 3.20.0-alpha.3. The Node floor is ^24.22.3 || >=26.13.1. All four browser builds expose CSS through `meta.stylesheets`; alpha.3/4 adopt React 19 and the Native/PTC tool registries. Each tag has its own lockfile, build, and acceptance result.

Read the current working directory through `workingDirectory`, falling back to the original header cwd where the public selector already does so. Delegate DeepSeek request credentials through the official account/auth services. Mobile admission uses the Connection service and official entry URLs. Preset restoration imports the official registry root and folds `agentPresetProjectionDefinition`. When alpha.1's root fails on unrelated transitive imports, the loader falls back to the compiled pure projection already shipped in that package, never to a silent `default`; the upstream `./session` export requested in the seam registry will retire that bridge. Alpha.1/2 retain executor resolution while alpha.3/4 use `ToolStep.capture()`. Tool enumeration probes `getAll()` before the older `schemas()` face. A headless Agent joins a preset only when its registry has a default id, passed explicitly to `mount()`; an enabled registry without a default leaves the global composition unchanged. Collaboration tests distinguish request admission from later `returnClaims()` replay: each request id keeps its first accepted author.

On alpha.4, `dsh-session` retains event and Session interfaces; `dsh-session-store` supplies concrete Sessions, the Store, plugin-record helpers, and surface folding. Creation and restoration flow through `SessionData` and `sessions.prepare()`, followed by `enter()` and `announce()`. Real Stores mount `PersistedSessionDataService`; offline persistence tests create their sole writer through `sessionData.create()`. Member mirrors that already own their writer use array-backed SessionData and never acquire a second persistence writer. When a restart leaves a recorded parent without a live Agent, member entry restores it through `agents.resume()`; concurrent entries share one restoration and the plugin owns the official handle's disposal. Public function parameters stay on the Session interface rather than the concrete class's private-member identity. Packages importing these new runtime entries require alpha.4; the other packages record alpha.4 as their verified host without claiming every older integration was re-accepted.

Datasets, collaboration, and the multi-host probe move model and native-file calls to `models` and `desktopFiles`, with the corresponding authorization strings. Remote share fixtures use the official `offeredEndpoints` provider. These migrations do not change the existing viewer permission model.

Member model and reasoning-effort fields use the host's shared `Menu` with Portal placement for external CLI, native DSH, and legacy fallback controls. The invite dialog's Provider, CLI preset, and machine-source fields use the same button-anchored component rather than native selects or separately styled option lists. Every model field, including native DSH's grouped provider directory, offers search by provider, model name, or model id; group headers follow the filtered models. Room's form fields offer only directory search and selection, with no ad-hoc model-id entry. Any custom model configuration belongs to Local Agent's settings/configuration surface, not a second invite/edit entry. Kimi retains its model mapping descriptions as directory content, not a different menu component.

A native model with no explicit effort override displays its directory's `defaultEffort` and only writes an override after a user selection. Form inputs and menu buttons use the host's level-4 border. Since light layer 3 resolves to the same white as the card, their fill is a 4% label-ink tint over layer 1; the inline message editor uses the same theme-aware surface with an inset text field and a separate action area. Dialog titles and footer actions stay outside the independently scrolling form body, so Cancel and Invite remain visible without scrolling to the end on desktop or phone.

Codex preserves its previous endpoint answer during a transport failure. A cold cache may instead expose a successful native `model/list` answer with `complete: false` and an explicit endpoint-unconfirmed reason; without either answer it retains the retryable error state. Native reasoning metadata therefore no longer disappears merely because the endpoint is unreachable, while endpoint reachability and credential validity are never inferred from that fallback.

Compatibility reporting compares rc and alpha versions numerically, including their prerelease stages, and keeps `verifiedHost` separate from `minHost`. A floor change requires implementation and runtime evidence, not merely the host tag used for the latest acceptance.

Durable Zstandard logs use structural frame ranges, not decompression from every magic-looking suffix: Node 24.22 accepts concatenated frames, and joining those results would duplicate events. The JSONL root does not expose an independent frame API, so S26 tracks the remaining public-entry request. Tests distinguish the official snapshot from business-read normalization, compose SystemPrompt with the real projection registry, use branded tool IDs, and return PTC `output`.

### Durable plugin records

New Room, Local Agent, and Canvas facts are appended through `appendPluginRecord()` as `plugin:room/*`, `plugin:local-agent/*`, and `plugin:canvas/*`, with `ignorable: true`. They never enter the model surface. Business readers normalize owned records to the previous in-memory names, while persisted rows and relationship repair retain the original record envelope. The browser Room definition applies the same normalization to live and cold records.

`scripts/migrate-plugin-session-records.ts` is the explicit offline migration for known v4 log-only events. It reads an offline store and writes a NEW directory, preserving core events, payloads, sequence numbers, timestamps, compression frames, and the header. It refuses in-place use, an existing output, mixed compression, torn frames, and opaque model-surface metadata. Every output is reopened through the real host reader. There is no startup rewrite. Production data requires an explicitly approved, stopped-instance migration from a verified copy. Official generation migration remains separate from the v4 plugin-record conversion. Reader-expanded source ranges are compared by relationship rather than serialized spelling, and the built host is loaded through native ESM so the documented tsx CLI preserves the transitive rrule default import.

### Product boundaries

Context Lens keeps its existing analysis and presentation. It learns the new plugin-record envelope and preserves system/notification inputs, but does not switch to the official Trajectory or remove capabilities in this migration.

SideChat was unpublished and is removed rather than migrated to the official `/side`; a later product design starts from the official capability review. Its removal is independent of host record migration.

Capability Catalog migrates eligible MCP servers to the official manager, including credential references. Per-tool disablement remains a hard requirement: such a server returns to the legacy connector without duplicate registration. Management UI retirement waits for a filter-preserving user flow.

## Alternatives considered

**One artifact and one lockfile for every alpha.** Rejected: React, tool-registry, Session-runtime, and Cordis identities differ; each dependency graph is part of the observed runtime, not an implementation detail.

**Import the registry's `src/session.ts` subpath to avoid its dependencies.** Rejected after runtime and generator checks: Node does not strip TypeScript under `node_modules`, and the alpha.2 analyzer rejects a non-relative `.ts` import. The supported root export works with the matching official Loader.

**Extend `KNOWN_SESSION_EVENT_TYPES` or restore old custom event names on disk.** Rejected: the released reader owns the vocabulary. Normalization belongs only at the business-read boundary.

**Automatically rewrite existing Session stores.** Rejected: history migration is explicit, offline, non-destructive, and validated by the host reader.

**Reduce Context Lens to Trajectory or preserve SideChat because its replacement is incomplete.** Rejected by the product decision: Lens remains intact for comparison, while the unpublished SideChat package is retired for replanning.

**Keep provider-specific ad-hoc model-id inputs inside Room.** Rejected by the product decision: they duplicate model configuration and make Codex and Kimi differ in a flow whose job is search and selection. Room consumes the configured directory; the provider configuration surface retains custom model entry.

**Keep the entire dialog scrolling with a sticky footer.** Rejected: the actions must be reachable when the long form first opens, not only after scrolling toward its end. The title and actions therefore sit outside the scrolling body on every viewport.

## Consequences

Installation and release must select the artifact built for the exact host tag. A green alpha.1 or alpha.2 result cannot certify alpha.3/4, and alpha.3 or alpha.4 cannot certify either earlier line or each other. Existing custom logs need the explicit migration before a strict host can reopen them; core logs need no conversion.

The MCP migration retains two execution paths until per-tool policy can move without losing control. No other whole package retirement is implied by this compatibility work.

Context Lens does not infer provider token counts. When no request carries usage and the official whole-log total is zero, the panel says not reported; an explicitly reported zero stays zero.

Acceptance also fixed three UI issues: files without a diff no longer ask the user to select a file, model errors sit under their own field with one chevron, and Canvas directory flows receive `renderFactorySlot` from existing framework props instead of a hand-assembled incomplete prop set. Worktrees has 122 passing tests, Local Agent 644, Room 790, and Canvas Novel 344. Browser checks cover a real diff, the model notice, the directory picker, and zero console errors.

## Deferred

The next independent capability reviews are: an IM adapter over the official message core with Room's notification policy; low-privilege SSH experiments and evidence collection over `ctx.environments`; Office/document tool integration with the web preview fallback; optional cloud transcription with an explicit privacy choice; and Schedule observation delivery for eval/lab evidence. None is presented as delivered here. SSH does not inherit a Session sandbox or remote process supervision, and SDK migration does not gain wire-level cancellation.

Context Lens will be compared with the real Trajectory before any reduction. SideChat will be planned afresh. TaskPilot may evaluate official native jobs/subagent surfaces without dropping external CLI interruption or model-level trajectories.

A pre-deployment compatibility review must recheck the 42 floors raised by the alpha.4 adaptation against actual API use and floor-host evidence. Advancing `verifiedHost` never proves a higher `minHost`. Only a demonstrated new-runtime dependency justifies keeping the alpha.4 floor; alpha.3 itself is not a blanket floor either. The Library and learning-suite rollback is being handled separately and is not claimed as verified here.

## Testing

Each tag requires its own clean build, complete workspace tests, script and convention gates, real host compositions, and packed-artifact checks. The fixtures exercise real JSONL and Zstandard logs, cold recovery, preset restoration, MCP stdio execution and credential rotation, and browser module/style loading. No result is inferred from another tag or from TypeScript compilation alone.

The alpha.4 review uses `dsh-v0.2.3-alpha.4` at `da0d9842537f`; its installation and complete host build pass. The recursive community build and full workspace test suite pass, including real Session/member lifecycle, all four provider families, Room, and official worktree creation. Script tests report 421 passed and 2 skipped. The shared Session test helper passes strict standalone TypeScript checking. Offline migration tests preserve both JSONL and concatenated Zstandard frames, and all 43 publishable bundle tarballs pass verification. Hygiene and plugin-independence checks pass.

Real DeepSeek requests report usage and cache hits in Context Lens. Kimi CLI 2.8.1 completes Room invitation, @-dispatch, cancellation, host restart, and resume with endpoint authentication. A direct member resume that previously failed with `parent session … has no live agent` succeeds after the parent-restoration fix. The resident ACP path produces incremental Room paints, verified by the browser's receipt/paint diagnostics. A shared lab user setting had disabled live mode and was explicitly enabled for this acceptance; it is not treated as a host defect.

The member-control follow-up passes Room's build and all 794 tests. They cover the shared invite-menu behavior, native model search across provider groups, names and ids, the model's default-effort display, saving an explicit effort override, and the independently scrolling form/fixed-action style contract. Local Agent has 645 passing tests for the form-faced directory picker and its existing configuration surface. Codex has 284 passing tests and Message Tools 264; the latter include the real browser editor layout with a distinct input surface and an in-viewport model menu. A real Codex 0.172.0 `model/list` returned `supportedReasoningEfforts` and `defaultReasoningEffort`, while the scoped relay request failed with a connection timeout, exercising the need for the explicit native fallback. Codex catalog metadata uses its native `model/list`; the system CLI 0.163.0 predates that metadata contract, so the isolated acceptance instance uses the already-installed 0.172.0 toolchain rather than changing the user's global CLI.

The isolated alpha.4 browser acceptance confirms the light dialog's distinct input surface, 34px menu triggers, and 14px chevrons. Provider, mode, Codex, and Kimi use the same host Menu geometry and material; their form menus contain only directory search and choices, with no ad-hoc model-id input. Kimi retains its mapping descriptions. Native DSH provides the same model-name/id search, and clearing it restores the grouped catalog. The long invite form shows its footer actions on first open and keeps them fixed through scrolling on desktop and a 560px viewport. Codex 0.172.0 displays GPT-6.2-Sol with a low default and low/medium/high/xhigh/max/ultra options through the endpoint-unreachable fallback. Native DeepSeek displays the current High selection with Off/Low/High/Max available; selecting Off as a draft and cancelling leaves the saved High value unchanged. The actual historical message editor shows its inset input, restores the original text on cancel, and never resends. The browser reports zero console errors.

The title-edit floor review restores `0.1.2-rc.1` in `engines.dsh` and `compat.minHost`, matching its existing README, with React 18 and 19 supported in its dependency ranges. All 62 tests pass on both 0.1.2 and alpha.4, including the real browser rename flow. The browser acceptance chooses direct profile packages when the scaffold supports them and dependency-closure anchors on older scaffolds; the locale bench includes the older `settingsScope` dependency. The declaration is backed by these runtime results, not by the historical README alone. Context Guard restores the same `0.1.2-rc.1` floor, with all 52 tests passing on both hosts.

No 3080 deployment, npm publication, or live multi-host federation is claimed. The `basic` mirror check remains red on pre-existing source/test differences outside this migration, and peer checking still reports `use-sync-external-store@1.2.0` declaring React <=18 while React 19 is installed. No mirror sync or unrelated dependency rewrite was made to conceal those results.

The production offline copy contained 6,738 legacy community records. 6,689 across 85 sessions were converted in the candidate store, and all 524 selected v4 logs reopened with alpha.3. Three historical sessions (49 records) remain byte-preserved because official migration rejects their historical structure (v0 inbox/history handling and a v3 step relationship); they are not counted as recovered. Every original file remains in the backup.

A later hash-verified snapshot of the current 3080 store contains 1,370 files and 451,149,899 bytes. Its 675 selected logs comprise 527 current v4 artifacts and 148 historical v0/v3 artifacts. The community conversion pass finds no remaining legacy community events in the current v4 artifacts and reopens all 527 with alpha.4. The official alpha.4 read-only migration check accepts none of the 148 historical artifacts; the current alpha.3 reader rejects the same set, so this is not a new alpha.4 regression. Failures include unsupported v0 inbox/preset structures, v2 system-head chronology, v3 turn/step relationships, two legacy community events, and one sequence gap. They remain byte-preserved in the snapshot and are not counted as recoverable. No production Session bytes, profile, harness checkout, or 3080 process was changed. A fresh stopped-store backup and an explicit decision about those historical sessions remain prerequisites for a production host switch.
