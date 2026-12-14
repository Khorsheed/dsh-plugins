# Agent Note: Align menu anchors and size workspace lists in mobile sheets

Status: implemented

## Problem

WebKit resolved the host menu against the trigger before the sheet's vertical translation. A 720 px tablet dialog placed a menu 360 px too low. A saved directory list with a zero flex basis could also collapse in a content-sized dialog.

## Decision

Position the shared sheets with visual viewport insets and automatic margins. The host still chooses the menu side and tracks scrolling. The directory browser and new conversation picker share header, search, scroll and footer styles. The list takes its intrinsic size before shrinking. Preserve the host workspace feed and directory checks. Choosing a member directory only returns a confirmed path.

## Alternatives considered

**Offset each dropdown.** A correction for one dialog height would fail when the sheet changes height or the host flips the menu.

**Reuse the new conversation command.** It can switch workspaces. The member dialog only needs a path.

## Consequences

Mobile changes presentation only. The tests exercise anchor geometry, top-layer lists, sticky actions and duplicate workspace names. Retest in WebKit after changing sheet positioning.
