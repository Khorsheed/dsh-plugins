# Agent Note: Pin the iPhone workspace add action below its list

Status: implemented

## Problem

On an iPhone, the workspace sheet painted “添加工作区…” between folder rows, with another folder visibly crowded against it. The same Host footer was correct on iPad. Direct inspection of the production DOM then showed a hidden, absolutely positioned submenu anchor between the header and the list: the list was the third child and the footer the fourth, while Mobile's CSS targeted `nth-child(2)` and `nth-child(3):last-child`. The list therefore retained `overflow: visible`; the grid added in the first attempt could not fix those unmatched child rules.

The footer's original 8 px margin and 8 px padding combined with the button's 12 px padding to put 20 px between the divider and the action text's box. Even after tightening those values, the scrollport could hard-clip a folder immediately above the divider, making the fixed footer look visually unbalanced.

## Decision

Short bottom sheets use a three-row CSS grid: automatic header height, a `minmax(0, 1fr)` scrolling workspace list, and an automatic pinned footer. The rule applies only below 768 px wide or 600 px high, leaving the iPad flex presentation unchanged.

`MobilePickers` explicitly marks the first direct presentation region as `data-mobile-picker-list` and a distinct last presentation region as `data-mobile-picker-footer`. CSS uses those markers instead of child positions, and disposal removes them. The hidden submenu anchor can remain absolutely positioned without changing list/footer ownership. Host menu structure, workspace data, search filtering, actions and directory flow are unchanged.

The footer uses 4 px for both its top margin and top padding. Divider-to-text spacing is 16 px rather than 20 px, while the action retains its 52 px minimum touch height and 1 px divider.

On short sheets, the list also has 12 px of trailing and scroll padding. While more rows remain below the viewport, a 24 px mask fades the bottom edge. The overflow marker is removed at the end of the list so the final row renders fully, and scroll listeners, the resize observer and all overflow attributes are cleaned up with the picker.

## Alternatives considered

**Keep positional selectors.** Production inspection disproved this option: the hidden anchor makes the intended list/footer positions unstable. Explicit ownership markers are required.

**Retain the 8 px plus 8 px footer spacing.** Device feedback confirmed that the combined spacing looked excessive. The 4 px plus 4 px version preserves separation without reducing the touch target.

**Only reduce margin further.** Margin changes do not address a partially clipped row at the scrollport edge. Trailing padding and state-dependent fading address that separate visual problem.

**Fade the list at all times.** A permanent mask would also fade the final row when the user reaches it. The mask exists only while additional rows remain below the viewport.

**Force every workspace sheet to 75dvh.** A definite height would constrain flex children but leave mostly empty sheets for users with few workspaces. Grid preserves intrinsic height until the maximum is needed.

**Apply the grid at every viewport.** The iPad layout was already correct, so the new display mode remains scoped to the short bottom-sheet branch.

**Move the add action into the search header.** This would discard the Host's footer ownership and make filtering and long titles harder to lay out.

## Consequences

Only the workspace list scrolls. “添加工作区…” stays below it with a compact divider and spacing. Intermediate rows fade rather than being abruptly cut at the divider, while the final row keeps its full text and trailing space. Short preset menus and the iPad workspace presentation do not change.

Mobile builds and all 204 tests pass, with three environment-dependent tests skipped. Coverage includes the real hidden-anchor DOM shape, marker assignment and cleanup, explicit grid tracks, scrolling, the 1 px divider, 4 px margin and padding, 12 px trailing space, overflow-only mask declarations, removal at the list end, listener cleanup, and the unchanged 52 px touch height and iPad media query. Final visual appearance remains a device acceptance check rather than a claim inferred only from unit tests.

## Related

The [hero picker alignment note](2026-11-24-mobile-hero-picker-alignment.md) owns horizontal alignment with the composer. This note owns vertical separation inside the workspace picker sheet.
