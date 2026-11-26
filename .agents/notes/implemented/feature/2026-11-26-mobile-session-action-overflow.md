# Agent Note: Collect mobile session actions in one overflow surface

Status: implemented

## Problem

The mobile header preserved every unknown plugin action beside the conversation title. New contributions therefore accumulated as unexplained icons, while the More conversation views trigger could remain alone on an otherwise empty tab row. The preset subtitle also depended entirely on recognizing the official header label.

## Decision

Keep the mobile member shortcut independent and place one session-actions ellipsis last in the top bar. `MobileSurface` projects named header and More-view buttons into a stable action snapshot. The sheet renders their existing icons and accessible labels, and invokes the original mounted buttons rather than duplicating plugin behavior.

Reserve the second row for session context. Ancestor and child navigation, the library binding identified by `data-bound`, and status contributions such as the worktree badge identified by `role="status"` remain in place. Named actions move into the sheet. Unnamed or unrecognized content remains visible as a fail-open fallback. The empty views row is removed after its More trigger moves into the same sheet.

Direct actions retain their original behavior, including Context Lens opening the latest request inspection. Per-message Context Lens actions are unchanged because they carry message-specific turn identity. Menu actions keep their official popup implementation; only menus produced by the selected overflow action and their nested menus receive mobile bottom-sheet presentation. Pre-existing and unrelated menus are not adopted.

The subtitle prefers the official localized preset label and falls back to `projectionValues.agentPreset` when that label is unavailable.

## Alternatives considered

Leaving every unknown action visible made the row grow without bound. Per-plugin icon or label matchers would require another mobile change for each contribution. Re-rendering slot components would duplicate component lifecycles and business behavior, while hiding all header slots would remove functionality. A universal upstream priority and overflow contract would be cleaner than DOM projection but does not exist yet; this change preserves original callbacks without modifying the Host.

## Consequences

New named header actions join the overflow sheet without mobile changes. The second row stays readable and the orphan More-view trigger disappears. The cost is one additional tap for header utilities, and DOM projection remains the fallback until upstream exposes action metadata. Unnamed unknown markup deliberately keeps the old presentation.

Package build and tests cover dynamic actions, disabled state, callback ownership, context retention, preset fallback, menu ownership and nested menus. A real 390 by 844 Chromium render verified the three projected actions, visible library and worktree context, the More-view bottom sheet, direct request-inspector invocation, and zero console errors.

## Related

This supersedes the unknown-action part of [the earlier shared header adapter](../bug-fix/2026-09-13-mobile-shared-header-and-gestures.md); its navigation, rename and gesture decisions remain in force.
