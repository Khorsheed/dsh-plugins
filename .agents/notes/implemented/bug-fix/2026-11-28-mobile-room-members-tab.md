# Agent Note: Hide the duplicate Room members tab on Mobile

Status: implemented

## Problem

A wide mobile viewport can show the Room members tab alongside the Mobile member shortcut. Mobile previously opened the Room editor by clicking that tab, which also failed when the host placed the tab in its overflow menu.

## Decision

Room offers its existing member editor as an optional client service. Mobile folds the member tab in the conversation header for both Room and the standalone Collaboration members view. The host tab markup exposes a label, so Mobile checks that label in the main conversation tab list. The composer tools offer a Members action when that tab exists and forward to its original view. An empty strip collapses vertically and keeps its measured width for the host’s overflow calculation. Desktop presentation restores the tab.

## Alternatives considered

Removing the Room registration can cause the collaboration plugin to add its standalone members tab. The Room registration also owns the embedded people slot. Folding the visible tab preserves that slot and the underlying view. A roster-dependent rule misses ordinary sessions and the standalone Collaboration view.

## Consequences

Editing from the shortcut works without a visible tab. Older Room builds keep their editor route. The composer action preserves access to the full view, including collaboration members. The invitation action continues to use Room's existing entry.
