# Agent Note: Keep the coordinator popover above the mobile composer

Status: implemented

## Problem

The shared mobile composer-menu rule docked the Room coordinator switch at the bottom of the screen, covering the editor and its current draft. A modal bottom sheet works for global workspace and preset pickers, but the coordinator switch is a contextual action that should preserve its relationship to the trigger and composer. A fixed-height list would waste space for small rosters, and a viewport-centered card looks detached on tablets and desktops.

## Decision

Mobile marks a coordinator menu only after checking its composer-seat ancestry, English or Chinese coordinator label, and matching trigger structure. Unknown menus retain their existing presentation. The marked menu stays above the measured composer, uses the opaque theme surface, shrinks to its content up to 40% of the viewport height or 360px, and further clamps to the available space above the composer. Its list scrolls independently while the title remains sticky.

Phone geometry retains 16px insets inside the actual fixed-position containing block. At widths of at least 768px and heights of at least 600px, the menu is at most 480px wide and aligns to the trigger's measured left edge. Coordinates are relative to `offsetParent`, because glass cards and the active composer seat can establish fixed-position containing blocks. Equal-specificity narrow and wide rules prevent inset and margin leakage.

The original menu continues to own choices, selection, disabled states, outside-pointer dismissal and focus. Clicking the editor dismisses the menu and preserves editing. Desktop mode clears all Mobile marks and keeps the Host's native behavior. Host and Room source are unchanged, and Mobile gains no Room dependency.

## Alternatives considered

**Keep a bottom modal or center the menu on wide screens.** Both obscure the editor or detach the action from its trigger. The popover now stays above the composer and left-aligns on roomy viewports.

**Use one fixed height for every roster.** This leaves blank space for a few members and wastes limited phone-landscape space. The menu instead shrinks to content and scrolls only when needed.

**Guess horizontal alignment from viewport width.** Centered composer widths and fixed-position containing blocks make that unreliable. The implementation measures the real trigger and offset parent instead.

**Apply the new geometry to every composer menu.** Other menus have different anchoring needs. Only the validated coordinator structure receives this treatment.

## Consequences

Members remain readable without hiding the composer. Long rosters scroll in place, short rosters keep their natural height, and iPad geometry follows the trigger rather than the screen center. Desktop behavior is unchanged. Unknown labels or structures fail open to the original menu.

## Testing

Mobile builds successfully and has 221 passing tests with one environment-dependent skip. Unit cases cover English and Chinese recognition, cleanup, offset-parent coordinates, narrow and wide CSS precedence, and unrelated-menu exclusion. The real Host/Room browser case opens a nine-member coordinator menu at 390×844, 844×390 and 1366×1024, verifies the composer remains visible, list scrolling and sticky title, opaque light and dark surfaces, editor-click dismissal, trigger alignment and desktop non-interference.
