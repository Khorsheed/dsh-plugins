# Agent Note: Resolve Kimi model aliases at configuration boundaries

Status: implemented

## Problem

A curated model list can name an endpoint's upstream model id while the scoped Kimi config names only an alias for it. The member broker passed the upstream id verbatim to ACP, whose native model directory used the alias. The exact-string check rejected the round before its first prompt even though both names identified the same model. Saving the list also published `models.json` before provisioning the required tables, so a failed write could leave an unusable default behind.

## Decision

- `resolveKimiModelAlias` prefers an exact `[models.*]` table key. Without one, it maps an upstream id only when exactly one `managed:kimi-code` table points at it. Multiple matches fail with the aliases named; another provider's table is never borrowed.
- `readKimiModelConfiguration` returns the resolved `selectedModel`, and the member configuration adapter uses it for live and exec admission. The native ACP check remains authoritative for genuinely unavailable models. Two explicitly selected aliases are not collapsed merely because they share an upstream id.
- `writeKimiModelList` resolves existing aliases, provisions only unresolved models, verifies that every entry is runnable, and only then persists canonical table keys. A configuration/provisioning failure leaves the previous list unchanged. Empty-list deletion keeps its old behavior.
- Model-directory entries retain the upstream id as `resolvedModel`, so catalog and picker consumers can relate an alias to its endpoint model without parsing the alias string.

## Alternatives considered

- **Special-case K3 or strip a `kimi-code/` prefix**: aliases are arbitrary configuration keys, so name-specific or syntactic mapping would fail the next model or custom alias.
- **Drop or weaken the native model check**: that would turn real configuration errors into late CLI failures. Alias resolution happens before the check; the check still rejects unknown models.
- **Provision a duplicate table for every upstream id**: this hides the immediate error but accumulates aliases and makes later selections ambiguous. Existing unique aliases are reused and new saves persist their keys.
- **Treat every same-upstream alias as interchangeable**: explicit aliases can carry different context or reasoning metadata. Only an unqualified upstream id with one managed mapping is normalized.

## Consequences

Legacy scoped homes such as an upstream-only list beside a namespaced table start without a config migration. New saves no longer expose a default before its table exists. Genuinely ambiguous legacy configurations require an explicit alias instead of an arbitrary choice. Room and shared-core contracts are unchanged.

## Testing

`model-configuration.spec.ts` uses arbitrary model ids to pin exact-key precedence, generic unique mapping, provider isolation, ambiguity diagnostics and member admission. `model-list.spec.ts` pins canonical persistence, idempotent provisioning, and unchanged prior state after failures. The existing catalog and full Kimi live/exec suites cover the native configuration boundary. `room` remains uninvolved in this provider-local repair.
