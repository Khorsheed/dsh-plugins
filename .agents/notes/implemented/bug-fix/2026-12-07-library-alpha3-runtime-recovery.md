# Agent Note: Keep library packages loadable on the alpha.3 production runtime

Status: implemented

## Problem

The 3080 production runtime stayed on DSH 0.2.3-alpha.3 while the separate alpha.4 migration was still in progress elsewhere. A broad alpha.4 adaptation changed the declared floors of library, learning-suite, canvas and the source-plane handwriting kernel to alpha.4 without changing their implementations. Once those packages were deployed, the host disabled `library`, `library-tool`, `canvas` and `canvas-agent`, so the learning surface disappeared even though its code had been working on alpha.3. A duplicate `include:library` warning was not the actual cause of the disappearance.

## Decision

Restore the alpha.3 declarations only for `@khorsheed/dsh-library`, `@khorsheed/dsh-learning-suite`, `@khorsheed/dsh-canvas` and `@khorsheed/dsh-client-ui-handwriting`, including their package metadata, README compatibility sections and the package inventory. Their current sources use no alpha.4-specific implementation, and their tests and scoped builds run against the alpha.3 harness. Deploy library and canvas through the normal 3080 flow so the disabled rows can mount again. The separate alpha.4 migration and all other packages remain untouched. The duplicate `include:library` configuration is not changed as part of this recovery.

## Alternatives considered

**Upgrade production to alpha.4 immediately.** Rejected for this recovery: it is a separate host migration with a much larger blast radius, while the user explicitly needs the existing alpha.3 deployment to remain operational.

**Grant exact-version compatibility exemptions.** Rejected because an exemption would hide the declaration error instead of proving that the packages work on alpha.3.

**Revert the entire alpha.4 adaptation.** Rejected because it would discard unrelated migration work. Only the three runtime packages and their shared source-plane kernel need the scoped correction.

## Consequences

The library, learning-suite preset, canvas and their shared handwriting code can mount on alpha.3 again without weakening the host's version fence. No alpha.4-only capability is claimed. When production later migrates to alpha.4, these declarations must be reviewed together with the ongoing migration rather than independently raised again.

## Testing

Library has 300 tests, canvas has 585 tests and the shared handwriting package has 38 tests green. Their scoped builds pass, along with the library panel check and repository hygiene checks. Production recovery is accepted only after the standard deploy preflight and restart canary pass and the boot log no longer reports these rows as version-disabled.
