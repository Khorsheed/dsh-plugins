# Agent Note: Resolve 3D game assets from the package root

Status: implemented

## Problem

An offline publish with the installed split host modules reported that the bundled `dsh3d` file was missing. The locator only searched up one or two levels, but the published `lib/types/kits` directory is three levels deep. If the module URL is absent, the same locator instead throws before the checker runs. An isolated loader test that removes the URL reproduces the error reported by the live publisher; the live stack and the reason for any missing metadata were not available.

## Decision

Resolve the game's package manifest to locate its shipped runtime. Resolve the pinned Three dependency from the same package, falling back to the ESM resolver for an anchor when the module URL is missing. Preserve the existing missing-kit diagnostic if resolution is unavailable.

## Alternatives considered

**Add one more relative directory candidate.** That would repair the current split layout but still couple the runtime to compile depth and leave the missing-URL throw in place.

## Consequences

Bundled and split host entries now attach the same runtime and add-ons before running a 3D publish. No project state or release format changes.

## Testing

The artifact test drives `game_open` and `game_publish` over an isolated project. It checks all three runtime assets at the browser checker boundary and verifies v1; the bundled-entry case removes only the game module URL.
