# Agent Note: Resolve Cordis publicly and provide the harness to script tests

Status: implemented

## Problem

The required GitHub `gates` job failed in `scripts/migrate-plugin-session-records.spec.ts` because its workflow step did not provide `DSH_HARNESS`. The test fell back to `/home/user/code/deepseek-harness`, which is the developer-machine default rather than the checkout prepared by CI. Local runs supplied the variable explicitly, masking the missing workflow configuration.

## Decision

Add `DSH_HARNESS` to the `Script tests` step in `.github/workflows/ci.yml`, with a regression assertion in `check-workflow-refs.spec.ts`. Also resolve `@deepseek-ai/cordis` by package name in the migration CLI and spec instead of relying on a generated vendor path. The repository declares this dependency, and the public import successfully creates a Cordis Context. Host-specific session implementations continue to load from the selected, already-built harness so the tests still exercise the actual host persistence implementation.

## Alternatives considered

- **Only replace the vendor path**: rejected as incomplete. The next host-specific module fails for the same missing environment variable, so CI must supply the actual checkout as well as use Cordis's public entry.
- **Skip the migration test when the vendor file is absent**: rejected because it would hide the portability problem and remove the physical migration coverage.

## Consequences

The CLI and test no longer depend on stale local build output for Cordis. The script-test workflow now supplies the harness used by every host-specific persistence module, including physical read-back and Zstandard frame checks.

## Testing

Run the repository's standard `pnpm test:scripts`, translation-pairing and hygiene checks, then the required GitHub `gates` job. The previously failing WebGL checks continue to run separately in the Game package tests.
