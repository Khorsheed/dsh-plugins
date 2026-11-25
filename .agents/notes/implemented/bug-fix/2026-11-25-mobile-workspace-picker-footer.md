# Agent Note: Pin the iPhone workspace add action below its list

Status: implemented

## Problem

On an iPhone, the workspace sheet painted “添加工作区…” between folder rows, including the next folder visibly crowded against it. The same Host footer was correct on iPad. Mobile already relied on a max-height flex menu and a scrolling middle presentation region, but the short bottom sheet did not give those regions a strong enough track constraint.

## Decision

Short bottom sheets now use a three-row CSS grid: automatic header height, a `minmax(0, 1fr)` scrolling workspace list, and an automatic pinned footer. The rule applies only below 768 px wide or 600 px high. The existing middle-region overflow and footer divider remain in place.

The iPad branch keeps its existing flex layout and centered geometry. Host menu structure, workspace data, search filtering, add action, selection callbacks and directory flow are unchanged.

## Alternatives considered

**Force every workspace sheet to 75dvh.** A definite height would constrain flex children but leave mostly empty sheets for users with few workspaces. Grid preserves intrinsic height until the maximum is needed.

**Apply the grid at every viewport.** The iPad layout was already correct, so the new display mode is scoped to the short bottom-sheet branch only.

**Move the add action into the search header.** This would discard the Host's footer ownership and make filtering and long titles harder to lay out. The fix keeps the existing operation in its intended footer.

## Consequences

Only the workspace list scrolls. “添加工作区…” stays below it with its own divider and spacing instead of sharing the folder overflow region. Short preset menus and the iPad workspace presentation do not change.

Mobile builds and all 202 tests pass, with three environment-dependent tests skipped. The regression pins the short-screen media query, explicit grid tracks, scrolling region, footer divider, and absence of the new display mode from the iPad media query. A real-browser geometry fixture at 390×844 measured the last folder bottom and list viewport bottom at 752 px, with the footer starting at 760 px; at 1366×1024 the menu remained flex with its previous 720 px maximum and centered transform. Actual iPhone WebKit acceptance remains a device check, not something claimed from Chromium.

## Related

The [hero picker alignment note](2026-11-24-mobile-hero-picker-alignment.md) owns horizontal alignment with the composer. This note owns vertical separation inside the workspace picker sheet.
