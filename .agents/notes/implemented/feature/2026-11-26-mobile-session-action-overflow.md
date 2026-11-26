# Agent Note: Collect mobile session actions in one overflow surface

Status: implemented

## Problem

The mobile header preserved every unknown plugin action beside the conversation title. New contributions therefore accumulated as unexplained icons, while the More conversation views trigger could remain alone on an otherwise empty tab row. The preset subtitle also depended entirely on recognizing the official header label. Putting the new overflow launcher in the top bar crowded member navigation, and folding tabs by their count made the chat tab unstable as Room views registered dynamically.

## Decision

Keep the mobile member shortcut independent and place one session-actions ellipsis in the second row's utilities. `MobileSurface` projects named header and More-view buttons into a stable action snapshot. The sheet renders their existing icons and accessible labels, and invokes the original mounted buttons rather than duplicating plugin behavior. The launcher and its entire dialog subtree are excluded from projection so they cannot collect themselves.

Reserve the rest of the second row for session context. Ancestor and child navigation, the library binding identified by `data-bound`, and status contributions such as the worktree badge identified by `role="status"` remain in place. Named actions move into the sheet. Unnamed or unrecognized content remains visible as a fail-open fallback. The empty views row is removed after its More trigger moves into the same sheet. The original More actions menu, which exposes desktop-oriented Session management such as Copy Session ID, stays hidden rather than joining the mobile sheet.

Fold the selected chat tab because the mobile body already presents that conversation, independently of how many views are registered. Hide an inactive Trajectory tab as before. When another view is selected, retain the chat tab as the return entry. Other selected or pinned views remain available, and the views row collapses from its remaining content rather than its tab count.

Direct actions retain their original behavior, including Context Lens opening the latest request inspection. Per-message Context Lens actions are unchanged because they carry message-specific turn identity. Menu actions keep their official popup implementation; only menus produced by the selected overflow action and their nested menus receive mobile bottom-sheet presentation. Pre-existing and unrelated menus are not adopted.

The subtitle prefers the official localized preset label and falls back to `projectionValues.agentPreset` when that label is unavailable.

## Alternatives considered

Leaving every unknown action visible made the row grow without bound. Per-plugin icon or label matchers would require another mobile change for each contribution. Re-rendering slot components would duplicate component lifecycles and business behavior, while hiding all header slots would remove functionality. A universal upstream priority and overflow contract would be cleaner than DOM projection but does not exist yet; this change preserves original callbacks without modifying the Host. Keeping the overflow launcher in the top bar competed with the member shortcut, while including the original Session-management menu duplicated desktop actions that are not useful on mobile.

## Consequences

New named header actions join the second-row overflow sheet without mobile changes. Session context stays readable, the top bar keeps only its primary actions, and the orphan More-view trigger disappears. Chat visibility follows selection state rather than asynchronous view registration. The cost is one additional tap for header utilities, and DOM projection remains the fallback until upstream exposes action metadata. Unnamed unknown markup deliberately keeps the old presentation.

Package build and tests cover dynamic actions, disabled state, callback ownership, context retention, preset fallback, menu ownership, nested menus, launcher exclusion and tab-count independence. A real 390 by 844 Chromium render verified the two admitted actions, second-row-only launcher, visible worktree context, return-tab restoration, stable chat folding, and zero console errors.

## Related

This supersedes the unknown-action part of [the earlier shared header adapter](../bug-fix/2026-09-13-mobile-shared-header-and-gestures.md); its navigation, rename and gesture decisions remain in force.
