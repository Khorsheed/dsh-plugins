# Agent Note: Deploy official Host bundles without rescoping them

Status: implemented

English | [中文](2026-12-14-official-bundle-deploy.zh.md)

## Problem

The community deployment flow accepted only community source directories and always ran `pack-dist --scope @khorsheed`. The alpha SideChat integration needs the separately installed official `@deepseek-ai/dsh-client-ui-sidechat` bundle. Sending that package through the community packer would change its identity and could break the official workspace dependency graph; invoking `dsh plugin add` separately would bypass the deployment build, credential, preflight, and watchdog gates.

## Decision

Add `--official-package <dir>` to the existing 3080 orchestrator. The directory must be inside `DSH_HARNESS`, declare an official `@deepseek-ai/dsh-*` self-mounting bundle, and provide the official `bundle` script. The flow builds through the package tsconfig and bundle script, runs the package tests through the Host's `pnpm run test <package>/tests`, and calls `pnpm pack` in that official workspace. It verifies the packed name/version and rejects any surviving `workspace:` dependency specifiers.

Official tarballs keep their identity, receive the same timestamped production filename treatment, and go directly to the production tarball directory rather than `dist-publish/`. Official registration still uses the built `dsh plugin add`; source cleanliness is checked in the Host checkout, while community source provenance still requires local main. Installation, composition preflight, restart, canary, and cleanup are shared with the existing community flow. The package test path is forwarded directly, without an extra `--`, so the gate cannot widen into the full Host suite.

## Alternatives considered

- **Run `pack-dist --scope @deepseek-ai` for SideChat.** Rejected: the community packer exists to rebrand and verify community artifacts, not to reproduce an official workspace release. Official `pnpm pack` already owns workspace protocol expansion and the official payload contract.
- **Install SideChat once by hand outside the deployment flow.** Rejected: that leaves profile changes without the same source proof, clean install, green credential, composition preflight, and supervised canary. It also makes the next deployment unable to reproduce the complete profile.
- **Make Quote mount the official row.** Rejected: the package must not mount another self-mounting package. SideChat remains an independently installed official bundle; Quote only consumes its public capability when present.

## Consequences

The production profile can reproducibly include official opt-in bundles without renaming them or modifying the Host. Community packaging and family behavior stay unchanged. The new option is deliberately limited to official workspace bundles with the declared build/test shape instead of pretending every arbitrary package can use this route.

## Testing

The deployment script suite passes 423 tests, including the mixed community/official packing and registration case. The official SideChat suite passes all 81 tests on a clean `0.3.0-alpha.1` Host build. A real `--official-package ... --no-restart` run preserves the official identity, expands workspace dependencies, installs through `dsh plugin add`, and finishes with `preflight PASS`. A separately installed isolated profile also renders the official SideChat card in the browser without an activation error.
