# Agent Note: Hide the duplicate Room members tab on Mobile

Status: implemented

## Problem

A wide mobile viewport can show the Room members tab alongside the Mobile member shortcut. Mobile previously opened the Room editor by clicking that tab, which also failed when the host placed the tab in its overflow menu.

## Decision

Room offers its existing member editor as an optional client service. Mobile folds the duplicate visible tab only when the shortcut and that service are both available. The host tab markup exposes a label, so Mobile uses the checked Room labels in the conversation tab list. Desktop presentation restores the tab.

## Alternatives considered

Removing the Room registration can cause the collaboration plugin to add its standalone members tab. The Room registration also owns the embedded people slot. Hiding only the visible duplicate keeps that slot available and lets Mobile invoke the editor directly.

## Consequences

Editing from the shortcut works without a visible tab. Older Room builds retain the existing tab and editor route. The invitation action continues to use Room's existing entry.
