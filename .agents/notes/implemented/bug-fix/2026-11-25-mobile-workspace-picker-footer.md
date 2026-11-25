# Agent Note: Pin the iPhone workspace add action below its list

Status: implemented

## Problem

On an iPhone, the workspace sheet painted “添加工作区…” between folder rows, with another folder visibly crowded against it. The same Host footer was correct on iPad. Direct inspection of the production DOM then showed a hidden, absolutely positioned submenu anchor between the header and the list: the list was the third child and the footer the fourth, while Mobile's CSS targeted `nth-child(2)` and `nth-child(3):last-child`. The list therefore retained `overflow: visible`; the grid added in the first attempt could not fix those unmatched child rules.

## Decision

Short bottom sheets use a three-row CSS grid: automatic header height, a `minmax(0, 1fr)` scrolling workspace list, and an automatic pinned footer. The rule applies only below 768 px wide or 600 px high, leaving the iPad flex presentation unchanged.

`MobilePickers` explicitly marks the first direct presentation region as `data-mobile-picker-list` and a distinct last presentation region as `data-mobile-picker-footer`. CSS uses those markers instead of child positions, and disposal removes them. The hidden submenu anchor can remain absolutely positioned without changing list/footer ownership. Host menu structure, workspace data, search filtering, actions and directory flow are unchanged.

## Alternatives considered

**Keep positional selectors.** Production inspection disproved this option: the hidden anchor makes the intended list/footer positions unstable. Explicit ownership markers are required.

**Force every workspace sheet to 75dvh.** A definite height would constrain flex children but leave mostly empty sheets for users with few workspaces. Grid preserves intrinsic height until the maximum is needed.

**Apply the grid at every viewport.** The iPad layout was already correct, so the new display mode remains scoped to the short bottom-sheet branch.

**Move the add action into the search header.** This would discard the Host's footer ownership and make filtering and long titles harder to lay out.

## Consequences

Only the workspace list scrolls. “添加工作区…” stays below it with its own divider and spacing instead of sharing the folder overflow region. Short preset menus and the iPad workspace presentation do not change.

Mobile builds and all 203 tests pass, with three environment-dependent tests skipped. Coverage includes the real hidden-anchor DOM shape, marker assignment and cleanup, explicit grid tracks, scrolling, footer divider, and the unchanged iPad media query. Applying those markers and rules to the actual production menu at 390×844 changed the list to `overflow-y: auto`; after scrolling, the last folder and list both ended at 754 px, the footer began at 762 px, and its divider measured 1 px. This verifies the production DOM/CSS interaction directly, but does not substitute for final iPhone WebKit acceptance.

## Related

The [hero picker alignment note](2026-11-24-mobile-hero-picker-alignment.md) owns horizontal alignment with the composer. This note owns vertical separation inside the workspace picker sheet.
