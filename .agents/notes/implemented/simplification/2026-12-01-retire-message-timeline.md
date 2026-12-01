# Agent Note: retire Message Timeline in favor of native navigation

Status: implemented

English | [中文](2026-12-01-retire-message-timeline.zh.md)

## Problem

The host's native turn navigator now covers the long-conversation navigation journey. Keeping the community text rail would preserve a second presentation and its DOM geometry, layout, and configuration maintenance. An earlier temporary default deferred to the host, but the user has since chosen to standardize on the official presentation and retire the community package entirely.

## Decision

Delete `@khorsheed/dsh-message-timeline`, including its source, tests, package metadata, and Basic-specific screenshots. Remove it from Basic's dependencies, family members, canonical patch, exported member list, README tour, and from the eval profile's dependency, bundle, and source-installer lists. Basic drops from twelve to eleven members. Register the npm name in `scripts/retired-packages.ts` so it cannot silently return in a composition.

The official turn outline, Turn Navigator, and Trajectory remain. No replacement community navigator or upstream extension slot is introduced. Context Lens is unchanged. Existing npm releases are historical artifacts, not a maintained compatibility line; no Session data needs migration.

The earlier [native-rail preference](../bug-fix/2026-12-01-native-turn-rail-preference.md) is superseded by this product decision. Its implementation history is preserved rather than rewritten to imply that removal was the original intent.

## Alternatives considered

**Keep the community rail as an opt-in alternative.** Rejected by the explicit product decision: the remaining configuration and lifecycle cost is not justified by a desired standard experience.

**Hide the rail but keep the package.** Rejected because it would preserve unused source, installation metadata, and future compatibility work without a user-facing benefit.

**Disable the native navigator.** Rejected: the official navigator is now the supported path. No host patch or local fork is introduced.

## Consequences

Production must deploy Basic so its dependency and canonical patch no longer carry the retired member. A profile that independently mounted the standalone package would need its own removal; member-only composition needs no manual YAML edit. The native navigator's loading, preview, and jump behavior is covered by Basic's real Web acceptance. Users who specifically want the retired text presentation can remain on an older published version.

## Testing

Basic's build and composition tests assert the eleven-member set. The real imported-session test verifies that the native navigator appears, no community rail returns, and navigation reaches the first message with its preview. Package independence, profile composition, generated package maps, and the complete gate check for dangling references.
