# Agent Note: Resolve Cordis through its package export

Status: implemented

## Problem

The required GitHub `gates` job failed in `scripts/migrate-plugin-session-records.spec.ts` because it required `vendor/cordis/lib/index.js` from the harness checkout. A clean harness build does not guarantee that this generated path exists, so the test passed on a machine with older build output but failed in CI. The migration CLI contained the same assumption.

## Decision

Resolve `@deepseek-ai/cordis` by package name in both the migration CLI and its spec. The repository declares this dependency, and the public import successfully creates a Cordis Context. Host-specific session implementations continue to load from the selected, already-built harness so the tests still exercise the actual host persistence implementation.

## Alternatives considered

- **Build the vendored Cordis output in CI**: rejected because the test should consume the package's public entry rather than depend on an incidental generated path in a particular checkout.
- **Skip the migration test when the vendor file is absent**: rejected because it would hide the portability problem and remove the physical migration coverage.

## Consequences

The CLI and test no longer depend on stale local build output for Cordis. They retain the explicit harness dependency for session persistence, including the physical read-back and Zstandard frame checks.

## Testing

Run the repository's standard `pnpm test:scripts`, translation-pairing and hygiene checks, then the required GitHub `gates` job. The previously failing WebGL checks continue to run separately in the Game package tests.
