# Agent Note: Restore the library page across tab switches

Status: implemented

## Problem

Switching away from the library unmounts its tab body. A new body initialized its route stack at Today, so the learner lost the paper or station they had open. Reapplying the tab's last external navigation could also overwrite a newer in-pane destination.

## Decision

The library store persists its route stack and quiz settings per session through the client store's `dsh.library.pane` key. External navigation revisions are remembered per tab occurrence outside the body and forgotten when that occurrence aborts. A tab-switch remount therefore keeps the current route without consuming the old navigation again; a genuinely new navigation still lands normally.

## Alternatives considered

**Keep routes only in a module-level cache.** That handles a tab switch but loses the page on a browser reload and duplicates the client store's existing persistence mechanism.

**Always reapply navigation on mount.** This restores a card's destination but incorrectly sends a learner back to it after they have moved elsewhere inside the library.

## Consequences

The current library page and station quiz settings survive tab switches and browser reloads. Learning data remains host-side; closing a tab clears only its navigation marker. Regression coverage remounts the body with a fresh store instance and checks both route restoration and stale-navigation suppression.
