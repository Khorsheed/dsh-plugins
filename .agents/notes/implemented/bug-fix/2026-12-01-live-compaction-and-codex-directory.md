# Agent Note: live compaction records and the Codex model directory

Status: implemented

English | [中文](2026-12-01-live-compaction-and-codex-directory.zh.md)

## Problem

The four live compaction writers in the Codex and Kimi providers still appended `local-agent/compaction` under the legacy event name. On the 0.2.3 host this makes the whole member log unreadable: Context Lens loses that member's requests even though the parent room and its other requests are intact.

The Codex model directory also had two independent failure modes. Its 0.163 native registry did not contain the currently selected `gpt-6.2-sol` model, while a transient `/v1/models` HTTP 502 discarded all native reasoning metadata. The picker therefore showed the model without its real effort options.

## Decision

Use `appendLocalAgentEvent()` for both automatic and manual compactions. The physical record is `plugin:local-agent/compaction` with `ignorable: true`; the in-memory business vocabulary remains `local-agent/compaction`. No Context Lens capability is removed.

On endpoint server errors (HTTP 5xx), retain native model metadata with an explicit incomplete-directory warning instead of dropping it. Authentication failures keep their existing refusal semantics.

Production uses Codex CLI 0.172.0 from `$DSH_HOME/toolchains/codex-0.172.0`, ahead of the inherited `PATH`. The global CLI and other accounts' model caches are untouched. A real 0.172 probe returns `gpt-6.2-sol` with low, medium, high, xhigh, max and ultra options. Older CLIs may continue to execute, but their directory can be incomplete.

The one raw compaction record written after the original migration is converted offline only after a stopped-instance hash check. The pre-migration original and every other event remain unchanged.

## Alternatives considered

**Keep the old event names for UI compatibility.** Rejected: the official reader rejects the entire log. Compatibility belongs only in the business-read normalization layer.

**Use another account's newer model cache.** Rejected: each scope's endpoint and credential determine its own metadata. A model id appearing elsewhere is not evidence of the same options.

**Upgrade the global Codex CLI.** Rejected to limit the change to this deployment. A pinned toolchain under `$DSH_HOME` is local and reversible.

## Consequences

New compactions no longer make member logs unreadable. The one affected member introduced after the first migration needs a one-file offline repair; older independently unsupported history is unchanged.

A 5xx response still carries an explicit incomplete-directory warning, but no longer hides valid effort metadata. Only the 3080 launch environment selects the 0.172.0 toolchain; rollback restores the previous command.

## Testing

The Codex and Kimi suites cover automatic and manual compactions, the physical plugin prefix and `ignorable`, and the unchanged business-read vocabulary. The model-catalog suite covers native metadata preservation on HTTP 500.

Real host checks used the selected scope's actual endpoint and Codex 0.172.0: `model/list` returned all six effort options, and `load()` retained them while `/v1/models` returned 502. The migrated member log reopens through the official reader and reconstructs 165 requests. The production cutover rechecks the source hash before replacing that one file.
