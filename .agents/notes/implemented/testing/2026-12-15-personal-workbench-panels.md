# Agent Note: Verify workbench navigation in the original Web panels

Status: implemented

## Problem

A project shortcut can look correct while a different Session owns the visible panel. Opening the wrong paper can trigger a retake, and the game reads its project from the Session binding. A static prototype cannot establish whether drafts, parameter changes and layout survive a round trip.

## Decision

[The development probe](../../../../scripts/workbench-m0/README.md) starts an isolated Web profile on loopback. It pins four synthetic Sessions with local fixed replies because a blank Session can acquire the default preset on first load. The collaboration game fixture supplies an empty optional-service lookup to the real game store. The host creates the candidate through the ordinary commit path.

A disposable client checks the current binding before switching Sessions and ignores superseded replies. It waits for the mounted Session and registered tab, issues one public open command, and lets the original panels own their data. The browser checks visible content, assessment stream cancellation within each document, network writes and final service state.

## Alternatives considered

**A second quiz and game UI.** Separate editors and players would miss the lifecycle and persistence behavior under test.

**Relying on the destination project ID alone.** A stale game shortcut can point to another project. Rebinding would conceal the failure and change what the next agent turn edits.

## Consequences

The probe can exercise delayed navigation and stale destinations without changing a production profile. It depends on a built harness, its mock provider and a Chromium browser. Candidate selection stays explicit. A game restarts on re-entry. The test covers a single docked column and simulated viewport changes. It provides no evidence about physical keyboards, stylus handling, other devices or arbitrary split layouts.
