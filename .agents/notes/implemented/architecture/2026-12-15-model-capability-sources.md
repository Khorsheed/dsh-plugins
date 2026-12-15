# Agent Note: model capability sources

Status: implemented

English | [中文](2026-12-15-model-capability-sources.zh.md)

## Problem

Model ids and reasoning capabilities came from different places. Codex used the execution endpoint for ids but native `model/list` for effort options, so a newly served model could be runnable without any advertised effort. Claude Code and Kimi had their own endpoint, native and scoped-configuration merge rules, with no common explanation of which source should win.

The concrete case is `gpt-6.3-astra`: `openai/v1` serves its id without reasoning metadata, Codex 0.172's native directory does not list it, while a newer official Codex cache names seven options and default `medium`. A further edge mattered: when the endpoint catalog is degraded, the current model enters only as a configuration entry, so enriching just endpoint entries still loses the capability.

## Decision

Treat model capability and execution control as separate concerns. `enrichMissingReasoning` fills only an entry that has no `reasoning` block, matches both the runnable id and `resolvedModel`, and never replaces existing or explicitly empty capabilities. Reasoning carries a provenance tag: `endpoint`, `cli`, `acp`, `configuration`, or `official-cache`. User default-effort preferences keep their existing precedence and are not capability declarations.

Codex adds an explicit `official-cache` source whose home's `models_cache.json` is read without copying credentials. It is opt-in (`execution` remains the default), never adds a model to the execution vocabulary, and never overwrites execution metadata. Enrichment runs both after endpoint/native merging and after the broker adds configuration/history entries. Member scoping uses the complete merged directory for its curated vocabulary; the memberless add dialog remains endpoint-only. Endpoint verification now refreshes the directory as well as checking reachability.

Claude Code and Kimi adopt the same provenance vocabulary without changing their current source precedence: endpoint capabilities, native ACP options and scoped configuration remain distinct.

## Alternatives considered

**Upgrade the CLI and expect the model to appear.** Rejected: a real 0.172 official `model/list` still omits `gpt-6.3-astra`. Execution compatibility is a separate question; 0.172 successfully executed `persistent` through openproxy.

**Add official entries to the endpoint catalog.** Rejected: an official model id is not evidence that the selected endpoint serves it. Official enrichment fills capabilities only for ids already established by execution or configuration.

**Hardcode per-model effort options.** Rejected: new models would repeat the stale-metadata failure and need manual maintenance.

**Let the official source override execution metadata.** Rejected: account and endpoint capabilities may differ. It fills only missing reasoning, with its provenance visible.

## Consequences

With `official-cache` explicitly selected, `gpt-6.3-astra` resolves to `low`, `medium`, `high`, `xhigh`, `max`, `ultra` and `persistent`, defaulting to `medium`, even while the execution catalog is degraded. `persistent` has also succeeded in a real 0.172 execution and is recorded in `turn_context`.

Other models keep their native options, and an explicitly advertised empty option set is not reinterpreted as missing data. No credentials or model caches are copied between homes.

## Testing

Unit coverage pins alias matching, no-override behavior, official-cache refreshes, configured models absent from the native directory, source selection, and endpoint-verification refresh. An end-to-end probe combines the current relay, Codex 0.172 and the official cache: the member directory returns all seven options for `gpt-6.3-astra`, while its configured source remains visible. A separate real execution confirmed `persistent`.
