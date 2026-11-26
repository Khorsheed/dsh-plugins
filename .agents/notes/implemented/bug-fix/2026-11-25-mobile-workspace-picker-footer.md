# Agent Note: Pin the iPhone workspace add action below its list

Status: implemented

## Problem

On an iPhone, the workspace sheet painted “添加工作区…” between folder rows, with another folder visibly crowded against it. The same Host footer was correct on iPad. Direct inspection of the production DOM then showed a hidden, absolutely positioned submenu anchor between the header and the list: the list was the third child and the footer the fourth, while Mobile's CSS targeted `nth-child(2)` and `nth-child(3):last-child`. The list therefore retained `overflow: visible`; the grid added in the first attempt could not fix those unmatched child rules.

After the structural fix, the footer still felt too loose: its 8 px margin and 8 px padding combined with the button's 12 px padding put 20 px between the divider and the action text's box.

## Decision

Short bottom sheets use a three-row CSS grid: automatic header height, a `minmax(0, 1fr)` scrolling workspace list, and an automatic pinned footer. The rule applies only below 768 px wide or 600 px high, leaving the iPad flex presentation unchanged.

`MobilePickers` explicitly marks the first direct presentation region as `data-mobile-picker-list` and a distinct last presentation region as `data-mobile-picker-footer`. CSS uses those markers instead of child positions, and disposal removes them. The hidden submenu anchor can remain absolutely positioned without changing list/footer ownership. Host menu structure, workspace data, search filtering, actions and directory flow are unchanged.

The footer uses 4 px for both its top margin and top padding. The divider-to-text box distance is therefore 12 px rather than 20 px, while the action retains its 52 px minimum touch height and 1 px divider.

## Alternatives considered

**Keep positional selectors.** Production inspection disproved this option: the hidden anchor makes the intended list/footer positions unstable. Explicit ownership markers are required.

**Retain the 8 px plus 8 px footer spacing.** Device feedback confirmed that the combined spacing looked excessive. The 4 px plus 4 px version preserves separation without reducing the touch target.

**Force every workspace sheet to 75dvh.** A definite height would constrain flex children but leave mostly empty sheets for users with few workspaces. Grid preserves intrinsic height until the maximum is needed.

**Apply the grid at every viewport.** The iPad layout was already correct, so the new display mode remains scoped to the short bottom-sheet branch.

**Move the add action into the search header.** This would discard the Host's footer ownership and make filtering and long titles harder to lay out.

## Consequences

Only the workspace list scrolls. “添加工作区…” stays below it with a compact divider and spacing instead of sharing the folder overflow region or presenting an unnecessarily large action area. Short preset menus and the iPad workspace presentation do not change.

Mobile builds and all 203 tests pass, with three environment-dependent tests skipped. Coverage includes the real hidden-anchor DOM shape, marker assignment and cleanup, explicit grid tracks, scrolling, the 1 px divider, 4 px margin and padding, and the unchanged 52 px touch height and iPad media query. Production DOM/CSS verification covers the structural fix; final spacing appearance remains a device acceptance check rather than a claim inferred only from unit tests.

## Related

The [hero picker alignment note](2026-11-24-mobile-hero-picker-alignment.md) owns horizontal alignment with the composer. This note owns vertical separation inside the workspace picker sheet.
