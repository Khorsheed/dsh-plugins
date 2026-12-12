# Agent Note: Official Connectors discovery

Status: implemented

English | [中文](2026-12-13-official-connectors-discovery.zh.md)

## Problem

Host 0.3.0-alpha.1 supplies official connector installation, a custom-server list, revision-checked switches, credentials, OAuth, and environment handling. Capability Catalog already has credential declarations and per-tool grants, but keeping an independent server list would drift from the official profile composition. File Preview has a durable product/history surface, while official body renderers do not replace that whole surface.

## Decision

When the official `connectors` service exists, Capability Catalog reads the first complete `watchServers` list and closes its watcher. Enable switches re-read the current row id and revision and call `setServerEnabled`. The legacy enable write is used only when the official capability is absent; an unavailable official list cannot silently authorize a legacy write.

Official rows are converted into the existing read model. Existing secret references survive migration, while credential-shaped env, header, and URL values are masked. Tool metadata and per-tool grants remain community-owned. Official profile-row ownership is tracked separately from the legacy Settings migration flag, so reconciliation cannot roll back the newly discovered server. Disabling one tool on an official-only server is explicitly refused until an equivalent filter exists; legacy migrated servers keep their fallback. The snapshot reports `discovery: 'official-connectors'` only when that list supplies its rows; the old snapshot remains the fallback. Add/remove and per-tool migration stay on the existing bridge for this migration.

File Preview retains its shared content pane. Official source-line navigation is already used when the selected official renderer supports it. The official document page does not provide the same persistent product model, shell write capture, cold-history replay, and diff view, so no renderer is retired on equivalence grounds in this wave.

## Alternatives considered

- **Run two independent server lists.** Rejected: profile edits would disagree about enablement and credentials.
- **Delete all legacy MCP code now.** Rejected: older hosts still need it, and the existing bridge owns add/remove and per-tool migration during this wave.
- **Replace File Preview with the official document tab.** Rejected: it would repeat the previously rejected loss of durable history and file actions, even though the official body renderers are useful.

## Consequences

The official composition owns server discovery and enable switches, without erasing community grants. Older-host fallback remains. No baseline upgrade, production deployment, or publication is implied.

## Testing

Host tests cover official-only rows, revision-checked enable switches, legacy-secret inheritance, secret-shaped URL/env/header masking, unavailable-list fallback, and discovery into the grant model. All 324 package tests pass. The acceptance instance composes official Connectors, Capability Catalog, and File Preview, creates a real local MCP fixture, disables and re-enables it, and discovers three tools; the UI also shows those three tools. File Preview's 250 tests pass with one existing conditional skip. Package builds and distribution checks are required before the wave is committed.
