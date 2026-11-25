# Agent Note: Opaque Mobile composer menu surfaces

Status: implemented

## Problem

The Room coordinator switch and other composer or Hero menus inherited the host's translucent menu material after Mobile repositioned them as floating sheets. Inside the glass composer, conversation text showed through the menu in both light and dark themes, making the options hard to read. Desktop Web does not have this Mobile positioning and glass treatment.

## Decision

The shared Mobile menu rule keeps the floating geometry and touch sizing while rebinding `--dsw-menu-surface-fill` to the opaque, theme-owned `--mobile-face`. It disables the menu's additional backdrop filter and gives the card an opaque background, theme foreground, border and shadow. The rule applies to the existing composer and Hero menu seats, so Room keeps the same component and behavior on every platform. No color is hardcoded for either theme.

## Alternatives considered

**Patch only Room's coordinator menu.** Rejected because the defect comes from the shared Mobile composer-menu rule and affects other menus in the same seats. A Room selector would duplicate the fix without correcting that class.

**Keep the translucent material and add more blur.** Rejected because nested mobile glass surfaces remain difficult to read and add another backdrop dependency. Mobile sheets use the existing opaque mobile face instead.

**Use fixed light and dark colors.** Rejected because the host already owns the light and dark palette; the menu must follow theme changes and custom aliases.

## Consequences

Mobile composer and Hero menus trade their translucent material for a readable opaque surface. Desktop rendering, Room coordinator transitions, Remote calls and menu selection behavior are unchanged.

## Testing

Mobile builds successfully and has 203 passing tests with one environment-dependent skip. New style cases verify the complete light and dark token chains, the fixed floating position, and opaque menu/material declarations with backdrop filtering disabled. A real Chromium composition also verifies matching opaque menu/material colors in both themes, with no page errors. The real Workspace picker browser case passes as well.
