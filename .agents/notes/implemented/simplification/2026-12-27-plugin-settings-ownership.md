# Agent Note: Plugin settings follow package and component ownership

Status: implemented

## Problem

Three community settings forms appeared as independent `plugins.item` cards even though their owning plugins were already listed on the Installed page: local-agent delegation, Context Guard, and Collaboration. The duplicate navigation obscured package ownership. The earlier plugins.item solution also did not fit the local-agent core, whose configuration has no volatile field for a served-namespace gate.

## Decision

Keep the existing form components and replace their registration seats:

- Collaboration registers `plugins.bundle.config` with key `@khorsheed/dsh-collaboration`.
- Context Guard registers its own package key, plus `@khorsheed/dsh-basic#context-guard` in `plugins.row.config`.
- Local-agent registers its own package key, plus `local-agent` component keys for `@khorsheed/dsh-bundle-local-agent`, `@khorsheed/dsh-dev-suite`, `@khorsheed/dsh-eval-suite`, `@khorsheed/dsh-gamedev-suite`, and `@khorsheed/dsh-video-suite`.

Every carrier is an explicit `dsh.references` data declaration. No dependency or cross-package runtime call is added. An unrendered key has no user-visible effect; a direct installation retains its package page. The four provider packages retain their fallback for an older local-agent core.

## Alternatives considered

- **Keep the independent plugins.item cards**: rejected because that seat represents an official plugin, while these settings already have owning community packages or component rows.
- **Register only the family bundle key**: rejected because the local-agent core also belongs to four mode bundles; Context Guard also has a standalone installation.
- **Introduce a subject-matching detail section instead of row configuration**: rejected because the existing row slot already supplies the component's identity, configure action, and configuration page.

## Consequences

The three standalone cards disappear. Settings live on the corresponding package or component page, and the package switch, component switch, and settings have one navigation context. Carrier names must move together with bundle composition; manifests and registration tests carry that coupling without runtime dependencies.

## Testing

Real SlotRegistry specs pin the direct-package key and every supported component key, plus fiber disposal for local-agent and Context Guard. Collaboration's client spec pins its package-owned registration and summary rendering. The three packages use their standard build and test commands.

## Related

- [Bundle-member settings via plugins.item](../bug-fix/2026-10-18-bundle-member-config-card-via-plugins-item.md): the earlier provider fallback and the row-ownership limitation revisited here.
- [One local-agent family card](../feature/2026-10-20-local-agent-family-card.md): the provider-section registry reused by the package and component forms.
