# Agent Note: Host 0.2.2-rc.4 and rc.5 adaptation in one compatibility wave

Status: implemented

[中文](2026-11-22-host-022-rc5-adaptation.zh.md) | English

## Problem

Host rc.4 adds a stable `CONTENT_REFUSED` terminal error and fixes LiveShare's Electron worker launch. Rc.5 then changes unconfigured DeepSeek-model web searches from the Search API to model-routed Messages search. A baseline-only upgrade would replay refused drafts through message restore, silently change delegated and measured search behavior, and leave newly added account-delegation dependencies on an older host line.

## Decision

Adapt rc.4 and rc.5 together, targeting only `0.2.2-rc.5`. Do not publish a separate rc.4 compatibility line or split these required changes across two host upgrades.

All 123 official dsh packages resolved by the repository, including six transitive account/LLM packages, are pinned to rc.5 in `pnpm-workspace.yaml`; the lockfile and both fixed CI workflows use the same line. Existing wide peer ranges and package `minHost` floors stay unchanged. `verifiedHost` advances only for message-tools, local-agent-dsh, local-agent-dsh-headless and eval-suite, which have targeted runtime evidence.

Message-tools recognizes `CONTENT_REFUSED` inside an `assistant/attempt` stream and excludes that attempt from restore. Ordinary interrupted, failed and reasoning-only attempts still replay as before. The refused draft remains an audit record but never re-enters the model surface through withdrawal/restore.

The sub-dsh headless patch, standalone eval profile and eval-suite explicitly retain `searchProvider: deepseek-search-api` and `fetchProvider: http`. This preserves the pre-rc.5 behavior for delegated runs and the evaluation apparatus, including custom model gateways. Ordinary development, writing, learning and game-development modes still inherit the official automatic search selection. The independence checker and eval-suite's own spec allow exactly this one non-member `web` override, not arbitrary bundle overrides.

No whole package or active upstream workaround retires. In particular, reader's raw-fetch provider, capture, collaboration, the local-agent interrupt wire and context-lens scrolling remain necessary. The independent product batch subsequently mapped [refusals to subagent `refusal` and eval model outcomes](../bug-fix/2026-11-23-subagent-refusal-outcomes.md), and added [explicitly configured Messages search with request-only observability](../feature/2026-11-23-explicit-messages-search.md); those product changes were not hidden in this compatibility wave.

## Alternatives considered

**Land rc.4 and rc.5 separately.** Rejected: the changes are additive within one host line, and one baseline plus one acceptance run avoids leaving a known message-restore issue in an intermediate release.

**Accept model-routed Messages search everywhere.** Rejected: it changes cost, Session events and results, and a custom chat gateway's URL and credentials do not automatically configure Messages search. Evaluation needs a separately recorded apparatus baseline instead.

**Pin every community mode back to the old provider.** Rejected: only delegated runs and the evaluation apparatus need behavioral stability. Other modes already use official `tool-web`, which forwards the model route correctly and can adopt the official default without new community code.

**Retire packages because their names resemble official features.** Rejected: the new search route does not provide raw HTML/RSS selection or rendered fetching, and the LiveShare fix does not add member administration, generic plugin events, SDK interruption or public scrolling APIs.

## Consequences

The first wave contains only baseline/configuration, one message-restore fix and regression coverage. It does not deploy production, publish npm, push, change a `minHost`, or claim full Desktop UI, production Relay/account, public/TLS or real-device acceptance. Evaluation configurations changed explicitly and therefore require a new run and fresh provisioning rather than silent comparison with historical runs.

## Testing

The exact rc.5 checkout completed dependency installation and the full root `pnpm run build`, including native addons and the client build record with 371 artifacts and `DSH_CLIENT_VERSION=0.2.2-rc.5`. Official targeted suites passed 200 tests across `dsh-web`, `tool-web`, DeepSeek streaming and LiveShare TunnelWorker.

Message-tools passed 14 files / 249 tests, including a real Service/Session composition proving refused text is absent from restored model messages. `local-agent-dsh` passed 19 files / 253 tests, headless passed 9 files / 60 tests, eval-suite passed 8 tests, collaboration passed 16 files / 98 tests, and checker suites passed 394 tests with two environment-dependent suites skipped.

A real `WebRuntime` selected Messages search for DeepSeek model routes, Search API for other and non-model routes, and Search API again when explicitly pinned. Provisioned headless and eval-suite `--dump-config` outputs both contain `searchProvider: deepseek-search-api` and `fetchProvider: http`. The lockfile contains no rc.3 or rc.4 resolution.

A real Electron 44.7.0 process started the rc.5 official worker and completed `share-connected` against a loopback Relay. After the worker was killed, its replacement replayed the registration and connected again. This is Electron worker evidence, not full Desktop product acceptance. The Electron artifact was installed through the official mirror option with the package's SHA-256 checksums enabled.

## Related

- [Host 0.2.2-rc.3 adaptation](2026-11-13-host-022-rc3-adaptation.md)
- [Upstream seam registry](../../../../docs/upstream-seam-registry.md)
- [Acceptance evidence](../../../../docs/acceptance/host-022-rc5-2026-11-23.md)
