# Agent Note: Read session header data from its owning session

Status: implemented

## Problem

The Library chip displayed the unbound label while fetching a full catalog to resolve one title. The Worktrees badge and tab fetched the visibility inputs separately. The badge could show a repository while its preset was still being read, or retain the previous session's branch during a switch.

## Decision

The Library header reads the current binding and title in one call. The picker fetches the catalog on open. A pending read, an unavailable title, a failed read and a confirmed empty binding have distinct labels. The header remounts its read state with the session and ignores superseded responses.

The Worktrees tab and header read the same visibility store. A known preset waits for the relevant answer before starting Git reads. Compatibility fallback applies when the answer is unavailable. Header summary requests are scoped to the session and latest refresh.

## Alternatives considered

**Remember the last rendered label.** It would reduce visible churn but could show stale metadata after a session switch and preserve the unnecessary catalog and Git reads.

## Consequences

A closed Library chip no longer summarizes the whole shelf. A preset that disallows Worktrees triggers no badge summary. Tests cover the single binding read, delayed preset answers and a late summary after switching sessions.
