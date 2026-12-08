# Agent Note: Share the session binding chip across four modes

Status: implemented

## Problem

Canvas and Library each maintained a session-header binding chip with duplicated menus, CSS, polling and request handling. Game and Studio already had session bindings but no header control. A shared runtime manager would couple otherwise independent plugins, while four full copies would spread lifecycle bugs such as stale reads and menu-close cancellation.

## Decision

`@khorsheed/dsh-client-ui-panel-kit` owns `SessionBindingChip`, a source-plane component for the common presentation and request lifecycle: offered-state subscription, target and option reads, bind/unbind, optional open, visible-page fallback reads, write notifications, failure labels and stale-request disposal. Closing the menu does not invalidate an in-flight bind; changing sessions does.

Canvas, Library, Game and Studio keep thin adapters and their own Remote, translations, candidate filtering, preset visibility and header order (40, 50, 60, 70). The kit has no business-plugin import, slot registration or runtime service. Every consumer inlines it into its own client bundle.

Game and Studio expose lightweight binding overviews so a closed chip does not read a full project, media toolchain or transcription models. While an older host half lacks those verbs, the browser adapters fall back to Game's existing `state` and Studio's existing `bound + overview`; the first failed probe disables the new verb for the rest of that page lifetime instead of producing a 404 on every read. Studio's binding Remote accepts null for unbind. Its pane follows subsequent binding changes and returns to the project list on unbind, without overriding an explicit navigation merely because the pane opened.

The icon generator accepts both the current `src/client/icons` and legacy `src/icons` harness layouts and emits React's `vectorEffect` property for current artwork.

## Alternatives considered

**A central runtime capsule manager.** Rejected: it would probe every business Remote, make adding a mode change a shared manager, and create install order and optional-dependency problems.

**A separate session-binding package.** Rejected for this scope: all four consumers already depend on panel-kit, whose only official runtime import is the same `Menu` primitive the chip needs. Another package would add manifest and build edges without reducing runtime coupling.

**Merge every client-ui capability kernel into one package.** Rejected: agent navigation, content preview, handwriting and voice input have distinct protocols and dependencies. Only generic UI belongs in the kit.

**Reuse the full panel state reads.** Rejected: the chip's fallback refresh must stay cheap even while the sidebar is closed.

## Consequences

The four modes have the same binding gestures and failure behavior while remaining independently installable. Each client bundle carries its own small copy of the kit, and consumers rebuild when it changes; that duplication is the cost of avoiding a runtime shared plugin.

## Testing

Panel-kit tests cover picking, open, unbind, read retry, closed-menu title resolution, update notifications, stale session reads and the fallback timer. Canvas and Library build and full suites pass after migration. Game and Studio adapter tests exercise real user selection through their Remote result shapes, and service tests cover lightweight overviews and unbind. The icon generator's spec covers React attribute emission, and a real alpha.4 generation verifies the current source layout.

A test-browser-only module substitution against the real 3080 composition verified Library's real project catalog and idempotent reselection, Canvas's real catalog, reselection and open, and Game's real project catalog through the legacy fallback. Studio had no existing session to enter; its coverage is the component and real service/Remote suites rather than a full session-browser check. No model request or production deployment was made. Two blank sessions created during acceptance were archived afterward.
