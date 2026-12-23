# Agent Note: Host 0.3.0-rc.5 adaptation

Status: implemented

English | [中文](2026-12-23-host-030-rc5-adaptation.zh.md)

## Problem

The community compatibility baseline stopped at `0.3.0-rc.2`, while npm publishes rc.5 on `next` and rc.4 on `latest`. The intermediate RCs change default desktop authority and add public interfaces, so a partial override update could mix host lines or inadvertently certify a different SideChat/Agent/Session combination from the one under review.

## Decision

Pin the exact `dsh-v0.3.0-rc.5` tag (`42235f1263a2`) and generate the override and release-age exception sets from every public package in that host: 442 library packages plus the CLI and Web frontend, 444 entries in total. Cordis, Loader, Include, Group, Cosmokit, and Schemastery use `4.2.1`, `1.2.1`, `1.10.1`, and `3.20.1`. `@opentelemetry/api` remains at `1.9.1`.

CI and publishing use the same RC.5 tag. The RC.5 dependency closure is the primary baseline; RC.4 receives a separate same-version compatibility run, while RC.3 receives no independent certification. Quote's optional SideChat peer is `>=0.3.0-rc.2 <0.4.0-0`, and each host line resolves it to the same version as that line's Agent and Session packages rather than mixing an exact RC.5 peer into older compositions.

Broad community peer ranges and every evidence-based `minHost` stay unchanged. All 48 packages that declared `verifiedHost` advance to RC.5 with matching available bilingual Compatibility text. Eval Suite's previously stale Chinese verification line is corrected. Mobile and Collaboration intentionally remain without `verifiedHost` pending their real-device and live multi-host acceptance.

No product integration or package retirement is included in this baseline. The [RC.5 capability review](../../proposed/architecture/2026-12-23-host-030-rc5-capability-review.md) separately routes CUA-MCP, application-preview overlays, Host question deadlines, native tool admission, partial retirement, and every still-open seam. Personal Workbench keeps its on-demand CUA API guide, Room keeps late-answer cards, and TaskPilot's existing omitted-description and promoted-job coverage needs no migration.

## Alternatives considered

**Pin Quote's SideChat peer exactly to RC.5.** Rejected: official SideChat packages require same-version Agent and Session peers, so that declaration excludes RC.4 compositions. A bounded range plus a separate exact lock per host line supports both without a mixed runtime.

**Certify every intermediate RC.** Rejected: RC.4 contains the relevant CUA, question, and SideChat source carried into RC.5, and RC.5's additional delta is shell-specific and already covered by community consumers. One independent RC.4 run plus the primary RC.5 run gives useful evidence without a redundant RC.3 line.

**Advance `minHost` to RC.5 for every package.** Rejected: no RC.5-only API enters production community code in this baseline. `verifiedHost` records the new audit; the old floors remain valid.

**Bundle desktop integrations and retirements into the adaptation.** Rejected: desktop authorization, screen overlays, and new product behavior need independent acceptance. The baseline contains dependency, reporting, documentation, and verification changes only.

## Consequences

The lockfile has no RC.2 or old Cordis resolutions. The compatibility report shows 48 `current` packages and only Mobile and Collaboration `behind`, for their stated acceptance reasons. No `minHost` changes, product behavior changes, or whole-package retirements occurred.

The 444-entry pin set is regenerated from the host tag rather than maintained as a partial hand-written list. RC.4 verification uses its own closure and does not rewrite the primary RC.5 lock. No production deployment, npm publication, mirror synchronization, or branch push is implied.

## Testing

- The exact RC.5 host completed all 11 build gates. The community workspace completed its recursive build and full package-test command against that host after deleting TypeScript incremental caches.
- Plugin independence, workflow references, build-script declarations, Agent Note format/classification, and bilingual pairs passed. The compatibility report and manifest JSON checks passed.
- Quote's bounded SideChat range resolved to `0.3.0-rc.5` in the primary lockfile; its build and all 112 package tests passed.
- The full `pnpm gate` passed all 17 steps, including script tests, full repository hygiene, document gates, and verification of 44 packed plugin tarballs.
- The exact RC.4 host also completed all 11 build gates. A separate clean RC.4 lockfile contains no RC.5 resolutions and resolves SideChat, Agent, and Session to `0.3.0-rc.4`. The same community source completed its recursive build and full package-test command against that host; Quote's build and all 112 tests passed there too.
