# Agent Note: Opaque Mobile composer menu surfaces

Status: implemented

## Problem

The Room coordinator switch and other composer or Hero menus inherited the host's translucent menu material after Mobile repositioned them as floating sheets. Inside the glass composer, conversation text showed through the menu in both light and dark themes, making the options hard to read. Desktop Web does not have this Mobile positioning and glass treatment.

The first correction was deployed but scoped the selector to `data-composer-card`. Room's `conversation.composer` takeover renders outside that official InputBar card, elsewhere under the shared `data-composer-seat`, so the real coordinator menu remained translucent. The first browser probe was inserted under the official card and therefore missed the takeover branch.

## Decision

The shared Mobile menu rule keeps the floating geometry and touch sizing while rebinding `--dsw-menu-surface-fill` to the opaque, theme-owned `--mobile-face`. It disables the menu's additional backdrop filter and gives the card an opaque background, theme foreground, border and shadow. The rule uses the Host's existing `data-composer-seat` anchor, which contains both the official InputBar and elected composer takeovers, plus the existing Hero seats. Mobile does not depend on Room or change either Host or Room source. No color is hardcoded for either theme.

## Alternatives considered

**Patch only Room's coordinator menu.** Rejected because the defect comes from the shared Mobile composer-menu rule and affects other menus in the same seats. A Room selector would duplicate the fix without correcting that class.

**Target every `[role=menu]` in the document.** Rejected because unrelated session, panel and plugin menus own different geometry and material decisions. The official composer seat covers the affected floating menus without a document-wide override.

**Keep the translucent material and add more blur.** Rejected because nested mobile glass surfaces remain difficult to read and add another backdrop dependency. Mobile sheets use the existing opaque mobile face instead.

**Use fixed light and dark colors.** Rejected because the host already owns the light and dark palette; the menu must follow theme changes and custom aliases.

## Consequences

Mobile composer and Hero menus trade their translucent material for a readable opaque surface. Desktop rendering, Room coordinator transitions, Remote calls and menu selection behavior are unchanged.

## Testing

Mobile builds successfully and has 216 passing tests with one environment-dependent skip. Style cases fail against the old card-only selector in both themes before passing against the composer-seat rule. The browser acceptance mounts Mobile and Room in an isolated Host, promotes a real Room, adds a second member, opens the actual coordinator switch, and verifies that it is outside `data-composer-card` but inside `data-composer-seat`. Menu and material colors match and are opaque in both themes, backdrop filtering is disabled, and no page errors occur. The real Workspace picker browser case passes as well.
