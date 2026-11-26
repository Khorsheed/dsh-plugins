# Agent Note: Limit the mobile session context bar to three capabilities

Status: implemented

## Problem

The mobile session header accumulated unidentified plugin icons, a duplicated Session-management ellipsis, and a generic overflow whose second menu level added another tap without a clear user benefit. The remaining context selector was too narrow, worktree could float in the middle of nowhere, and the large compose pencil beside the title-level rename pencil made two different actions look identical. Community installations without optional plugins needed the entire second row to disappear rather than show empty affordances.

## Decision

Limit the second row to three capability types: library or canvas binding, worktree, and the direct request inspector. `MobileSurface` retains the original `[data-bound]` buttons in both bound and unbound states, the exact localized worktree status and action labels, and the exact localized Context Lens label. Every other header action and the More conversation views trigger are hidden. Future plugin actions therefore do not appear automatically. The official panel trigger remains only as a fallback when the mobile replacement is unavailable. If none of the three capabilities exists, the whole row disappears.

Use one quiet adaptive layout. Binding chips share the remaining left-side width, including when both plugins are offered; their Menu anchor wrappers become transparent to flex layout. Worktree is a quiet text-level contribution and moves left when no binding exists. Context Lens stays as its original icon on the right with a 36-pixel visual target and a 44-pixel hit area. The per-message inspector actions remain unchanged. The top title pencil means rename, while the large new-conversation action uses a plus instead of a second pencil.

Keep library and canvas data and behavior with their owning plugins. Their existing Menu components, hierarchical project/book entries, canvas entries, Open canvas, and Unbind actions are not rebuilt or merged. Only newly opened menus associated with a binding trigger receive the mobile bottom-sheet presentation: an opaque surface, a visible handle, the owner's real heading at 17 pixels, a 66dvh height limit, and internal scrolling. No duplicate title or generic menu is introduced. The original generic `MobileSessionActions` component, projection state, dialog, styles, locale key, and tests are removed.

Preset localization remains unchanged: the official roster and `presetDisplayText`, refreshed by the Host locale subscription, localize built-ins and preserve custom declared names. Chat-tab folding remains selection-based, not count-based.

## Alternatives considered

A generic named-action overflow was the previous decision, but it preserved an extra tap and a second menu level for very few useful actions. It is removed completely; there is no remaining overflow component or supported test for it. Automatically retaining unnamed or future contributions was rejected because it would continually introduce new icons. Combining library and canvas into a synthetic picker was rejected because their real data shapes and actions differ. Re-rendering their components was rejected because it would duplicate lifecycles and callbacks. A separate raw-preset-id translation table was rejected in favor of the official roster. An upstream action-priority contract may eventually replace the checked DOM anchors, but no such contract exists and Host and sibling source remain untouched.

## Consequences

The row is stable and does not grow when official or community plugins add actions. More conversation views and unrelated actions are no longer available from this row; their packages are not uninstalled, but a view that relied solely on that entry is not reachable there. Missing optional capabilities produce no placeholder, disabled substitute, or empty row. Library and canvas keep independent behavior despite sharing the same mobile presentation. The trade-off is an explicit allowlist and localized semantic anchors for worktree and Context Lens rather than universal action discovery.

This note consolidates the earlier collect-in-overflow decision and preserves its original motivation: unknown icons should not multiply, duplicate ellipses should disappear, tabs should not flicker as registrations settle, and preset names should follow Web language. Verification of absence includes removal of the overflow implementation and its tests, plus new cases proving that future actions and More views stay hidden.

## Testing

The mobile build passes with 218 tests passing and one environment-dependent skip. Real 390 × 844 Chromium checks mount the actual Library, Canvas, and Context Lens components. They verify a 50-pixel context row, an expanding binding selector, a left worktree fallback, a right direct inspector, and zero console errors. Library shows project/book hierarchy, selects the calculus book, and becomes unbound without an Unbind row. Canvas shows seven works, selects AI Psychology, and opens `canvas-1` through its original callback. Both menus are 390 pixels wide at bottom zero, with a 17-pixel heading and visible handle. With all three capabilities absent, no context row is rendered.

## Related

This supersedes the unknown-action presentation in [the earlier shared header adapter](../bug-fix/2026-09-13-mobile-shared-header-and-gestures.md); its navigation, rename, and gesture decisions remain in force.
