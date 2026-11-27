# Agent Note: Limit Mobile sidebar work during startup

Status: implemented

## Problem

Mobile creates an optional sidebar observer on every page. When a sidebar session is mounted, unrelated DOM mutations can trigger a document query and a sidebar state read during startup, including in desktop mode.

## Decision

The sidebar observer runs while mobile layout is active and the optional sidebar service reports a mounted session. Service subscriptions still report session and tab changes. DOM callbacks reconcile only when a batch changes a sidebar panel or can add or remove one. Older hosts and a panel rendered after its session is published still resolve through the checked DOM anchors.

## Alternatives considered

**Observe only the current panel subtree.** A host can publish the session before inserting that panel, and replacing the panel can remove the node under observation. The gated observer follows both additions and removals.

**Rely exclusively on the sidebar service.** The service reports the session and tab inventory, while the DOM supplies the Dockkit anchor that the mobile panel needs before taking over navigation.

## Consequences

In a simulated DOM comparison, 100 batches of unrelated startup mutations triggered 100 sidebar reads before the change and zero after it. Both versions recognized a sidebar inserted after its session was published. This measures sidebar work in isolation. End-to-end iPad startup time still needs device measurements.
