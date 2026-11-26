# Agent Note: Collect mobile session actions in one overflow surface

Status: implemented

## Problem

The mobile header preserved every unknown plugin action beside the conversation title. New contributions therefore accumulated as unexplained icons, while the More conversation views trigger could remain alone on an otherwise empty tab row. The preset subtitle fell back to a raw id when the official label was missed, the original Session-management ellipsis duplicated the new launcher, and the two menu levels had unrelated layouts. Putting the launcher in the top bar crowded member navigation, folding tabs by count made the chat tab unstable, and the remaining second row had no clear left-to-right hierarchy.

## Decision

Keep the mobile member shortcut independent and present one 32-pixel session-actions launcher at the right edge of a dedicated second-row context bar. Library binding and worktree status sit on the left; ancestor and child navigation remains supported. The original context-menu trigger is excluded through `data-context-menu-trigger`, independent of the active language. `MobileSurface` projects other named header and More-view buttons into a stable action snapshot, excluding the launcher and its entire dialog subtree. Unnamed or unrecognized content remains visible as a fail-open fallback.

Use a quiet shared visual language for the context bar and both menu levels. Context entries use compact neutral chips, with text truncation before the single right-aligned launcher. The mobile dialog and official follow-up menus use bottom sheets with a handle, localized title, touch-sized rows and dimmed backdrop. Direct actions retain their original behavior, including Context Lens opening the latest request inspection. Per-message Context Lens actions remain message-specific. Only menus produced by the selected overflow action and nested menus receive this presentation; pre-existing and unrelated menus are untouched.

Resolve preset names through the official roster and `presetDisplayText`, refreshed by the Host locale subscription. Built-in presets therefore follow the Web language and custom presets preserve their declared names. The official localized header label remains preferred, with the roster as the fallback before the raw preset id.

Fold the selected chat tab because the mobile body already presents that conversation, independently of registered view count. Hide an inactive Trajectory tab as before, retain chat as the return entry when another view is selected, and collapse the views row from its remaining content.

## Alternatives considered

Leaving every unknown action visible made the row grow without bound. Per-plugin icon or locale-label matchers would require continuous compatibility changes. Re-rendering slot components would duplicate component lifecycles and business behavior, while hiding all header slots would remove functionality. A universal upstream priority and overflow contract would be cleaner than DOM projection but does not exist yet; original callbacks remain Host-owned. A separate raw-id localization table would diverge from the official roster, and a top-bar overflow launcher competed with the member shortcut.

## Consequences

New named header actions join the second-row overflow sheet without mobile changes. Preset display follows desktop semantics, duplicate ellipses disappear, the context bar has a stable left/right hierarchy, and both menu levels read as one experience. Chat visibility follows selection state rather than asynchronous view registration. The cost is one additional tap for header utilities, and DOM projection remains the fallback until upstream exposes action metadata. Unnamed unknown markup deliberately keeps the old presentation.

Package build and tests cover roster localization, custom names, semantic context-menu exclusion, dynamic actions, callback ownership, context layout, launcher exclusion, menu titles and tab-count independence. Real Chromium checks verified `CapCut · 开发模式`, one launcher, hidden original context menu, a left worktree and right launcher, consistent bottom sheets, and zero console errors.

## Related

This supersedes the unknown-action part of [the earlier shared header adapter](../bug-fix/2026-09-13-mobile-shared-header-and-gestures.md); its navigation, rename and gesture decisions remain in force.
