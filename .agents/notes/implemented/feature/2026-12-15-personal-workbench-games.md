# Agent Note: Combine conversations by object and resume Game in the workbench

Status: implemented

## Problem

The [learning picker](2026-12-15-personal-workbench-learning.md) exposed a card per conversation. Several conversations can discuss the same game. A title is neither unique nor stable, and restoring a stale conversation can take the user to another project.

## Decision

The provider supplies an optional object ID. Game uses its project ID and Library uses the project and resource together. Cards group within each provider and store the last successfully opened conversation ID in this browser. Selection resolves only against fresh eligible rows. A refused action refreshes the list.

Game lists requested bindings once, checks the manifest identity and reads each game's live and candidate labels once. Its owner-only contribution rechecks the binding before calling the existing navigation function. The original panel remembers the last section per game. Collaborating members retain the existing restricted play surface. No shared access grant is extended.

## Alternatives considered

**Show one card for every Session.** This duplicates the same game and makes a conversation a required first choice.

**Restore the most recent build automatically.** The newest version can be an unconfirmed candidate. Opening Play leaves the choice with the user.

## Consequences

With multiple conversations the user can change the selection before opening. Book drafts remain in Library. The game restores its tab, without preserving frame state or an element selection. [The cross-mode check](../../../../scripts/workbench-m0/README.md) covers delayed return to the quiz, a candidate preview and removal of the preferred and final bindings.
