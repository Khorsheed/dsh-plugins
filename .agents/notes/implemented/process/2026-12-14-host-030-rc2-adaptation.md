# Agent Note: Host 0.3.0-rc.2 adaptation

Status: implemented

English | [中文](2026-12-14-host-030-rc2-adaptation.zh.md)

## Problem

The alpha.1 compatibility baseline could not certify the RC.2 runtime. New SDK dependencies pulled the complete `dsh` installation and optional bundles that the old override set did not cover, leaving alpha.1 code beside RC.2 types and the retired `cua-bundle`. The RC also moved the Cordis family to stable releases, removed rewind, and added an activity-item action slot. The compatibility report incorrectly ordered alpha after RC, making its `ahead` verdict misleading.

## Decision

Pin the exact `dsh-v0.3.0-rc.2` tag (`3c8592f5417a`) and generate the override and release-age exception sets from every public package in that host: 442 library packages plus the CLI and Web frontend, 444 entries in total. Cordis, Loader, Include, Group, Cosmokit, and Schemastery use `4.2.0`, `1.2.0`, `1.10.0`, and `3.20.0` instead of alpha.4. `@opentelemetry/api` stays at the host's `1.9.1`, avoiding a second API instance beside the OTel 2.11 SDK.

CI and publishing use the same host tag. Quote's optional SideChat peer moves exactly to rc.2 because that official package requires same-version Agent and Session peers. Broad community peer ranges and evidence-based `minHost` floors stay unchanged.

The compatibility report orders stable > RC > alpha and carries a real manifest fixture proving that an alpha floor is behind a later RC. All 47 packages that already declared `verifiedHost` advance to rc.2 with matching bilingual Compatibility text. Bundle-local-agent, DSH provider, and headless fill pre-existing missing verification sentences. Mobile and Collaboration intentionally remain without `verifiedHost` pending real-device and live multi-host acceptance.

No product integration or package retirement is included in this baseline. The [RC.2 capability review](../../proposed/architecture/2026-12-14-host-030-rc2-capability-review.md) separately routes activity actions, CUA-MCP, remote SSH, IM, Office, partial retirement, and every still-open seam. No community source references the removed rewind or old CUA bundle; old deployment profiles still need the official CUA migration check.

## Alternatives considered

**Update only the previous override subset.** Rejected: the full `dsh` dependency and its optional bundles stayed on alpha.1, including the retired CUA bundle. Every public package in the host must move together.

**Advance `minHost` to RC.2 for every package.** Rejected: the RC delta does not invalidate the existing evidence-based floors. `verifiedHost` records the new audit; Mobile and Collaboration still lack their real acceptance.

**Bundle CUA-MCP, activity actions, IM, and remote experiments into this change.** Rejected: desktop authorization, remote credentials, and new product behavior need independent acceptance. The baseline contains dependency, reporting, documentation, and verification changes only.

**Accept the newest OTel API selected by semver.** Rejected: OTel 2.11 requires an API below 1.10 in several packages, so the community follows the host's single 1.9.1 resolution instead of carrying 1.9.1 and 1.10.0 together.

## Consequences

The lockfile has no alpha.1, Cordis-alpha.4, rewind, or old CUA-bundle resolutions. The compatibility report shows 47 `current` packages and only Mobile and Collaboration `behind`, for their stated acceptance reasons. No `minHost` changes or whole-package retirements occurred.

The 444-entry pin set is deliberately generated from the host tag rather than maintained as a partial hand-written list. Future host upgrades must regenerate it; otherwise newly introduced transitive packages can recreate a mixed runtime. No production deployment, npm publication, mirror synchronization, or branch push is implied.

The Basic mirror check remains red on pre-existing source, test, and screenshot differences. The known `use-sync-external-store` React peer warning remains; the OTel peer mismatch is removed.

## Testing

- The exact RC.2 host completed all 11 build gates. The community workspace completed its recursive build and full package-test command against that host with zero old-version resolutions.
- Script tests passed 424 cases with 2 existing skips. All 43 self-mounting package tarballs passed `pack-all-dist` verification.
- Plugin independence, package map, workflow references, build-script declarations, full repository hygiene, Agent Note format/classification, and all bilingual pairs passed.
- Real CUA-MCP stdio `initialize` and `tools/list` returned `cua_get_api_reference`, `cua_run_code`, and `cua_reset`. No desktop action was attempted.
- Real Chromium exercised a tarball-installed Quote beside official SideChat with a fixed mock reply: the community selection menu, attributed SideChat draft, and quote-back to the main composer all passed without a duplicate official selection pill. See [browser and CUA evidence](../../../docs/acceptance/host-030-rc2-browser-cua-2026-12-14.md).
