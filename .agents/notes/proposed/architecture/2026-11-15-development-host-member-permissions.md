# Agent Note: Member permissions on one development host

Status: proposed

## Problem

A participant currently sees a shared Session while an owner sees the target's full native shell. Presenting these transport paths as different products obscures the intended journey: select one development host, then see the workspaces and actions the current account may use. Local and remote plugin/settings state must remain separate.

## Proposal

Use one development-host concept. Show the authenticated account and its effective permissions for the selected target. Group saved connections only when the authenticated target supplies a stable host identity; names and addresses alone must not merge authority.

Grant capabilities with explicit resource scope: view or participate in selected Sessions; create Sessions in selected workspaces; inspect installed plugins; configure specific plugins; install/remove plugins; inspect/manage automation; change non-secret host settings; manage members. Plugin installation is an instance-level code-execution capability, not equivalent to using a plugin in a conversation. Credential administration stays separately authorized. Role templates may simplify these choices, but the backend enforces the underlying grants.

Persist membership and policy on the target under full authenticated account identities. Every gateway request, stream and queued execution rechecks the target's current policy. An entry-only client may administer grants through an authorized target API; it cannot enforce target authorization by hiding buttons or forwarding its owner's credential for participants. Keep native navigation and make its visibility follow effective access.

## Verified baseline boundary

On DSH 0.2.2-rc.3, harness `38a6a5c965a`, native `ui-plugin-manager` registers its panel through `remoteAccess.whenAccess('pluginManager/listBundles')`; `ui-schedule` uses `schedule/catalog`. The native sidebar renders More from available panels.

Official Liveshare's `packages/experimental/liveshare/src/host/shareable-catalog.ts` excludes `pluginManager`, `schedule`, `settings`, `credentials`, `workspace`, `session` and other core namespaces. `viewer-capability-selection.ts` rejects endpoints outside the offered catalog. A share can select offered plugin methods, but this does not supply arbitrary instance administration or a persistent host-membership API. `dev/verify-navigation-access.mts` in collaboration checks the live owner/participant boundary without changing grants.

An upstream target-side membership/grant API and native management capability contracts are required to preserve entry-only installation. Use the upstream-change pipeline; do not patch the harness, open all plugin methods, or impersonate owners. A real machine and domain are necessary for deployment acceptance but do not remove this API gap. Personal attribution of native owner input is also unresolved: `principalOf` intentionally omits owner identity, and existing source records cannot establish which person authored them.

## Alternatives considered

**Separate development machines and shared Sessions in the product.** Rejected by the user: one selected machine with scoped permissions is the intended model. The existing transport distinction may remain internal during migration.

**Use administrator credentials for every participant.** Rejected because it collapses identity, revocation and resource boundaries.

**Enforce roles only in the entry plugin.** Rejected because other clients can reach the target without that UI. Requiring a second target plugin would change the accepted entry-only deployment model.

## Acceptance criteria

The same authenticated target appears once. Changing the selected target changes which plugin/settings state is displayed. Two participants can have different capabilities without sharing owner authority. View-only plugin access cannot install, configure or read credentials; automation grants do not expose unrelated tasks. Revocation survives reconnect, queued work and target restart. Unsupported capabilities are reported as unavailable rather than granted by implication. Existing shared Session invitations continue to work during migration.

## Risks

Core APIs and native panels may need additional read/write separation. Broad installation and automation capabilities can affect the whole machine. Stable target identity, grant persistence, audit records and personal owner identity need explicit host contracts. Until those exist, current Session collaboration remains supported, but granular development-host administration is not complete.
