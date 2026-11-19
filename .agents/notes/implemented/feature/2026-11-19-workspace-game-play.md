# Agent Note: Play games from a granted workspace

Status: implemented

## Problem

A development host can hold projects for several teams. The ordinary Game catalog lists all of them, including private projects. Members need one workspace invitation to open a published game and optionally tune its live parameters.

## Decision

Collaboration grants the scoped Game reads for sessions directly registered in a granted workspace with workspace and conversation read access. Tuning requires the separate game.tune operation. A bare session grant or inherited Room child does not convey the workspace. Game resolves each project against the target’s registered workspace paths. The most specific workspace owns nested projects. The member tab exposes project titles, published builds and parameter values, and reuses the ordinary sandbox player and parameter store. Each write compares the displayed parameter value under the slider lock. Two members in separate sessions can play the same project.

## Alternatives considered

Exposing the existing catalog and project-only RPCs would include host-wide project metadata. Duplicating the game or requesting a second invitation would introduce a separate project lifecycle.

## Consequences

Each visible member tab refreshes its authorized catalog on a two-second interval and drops the player on failed access. Published assets already delivered to a browser cannot be recalled. The owner workbench remains available with Game alone. The isolated browser fixture uses two entry accounts and a target with Game and runs without a model credential. Public login, cross-network routing and other plugins require their own acceptance.

The member workspace catalogue feeds the ordinary Game play view, including the versioned stage and parameter drawer. Member reads and tuning go through the target's scoped operations. Authoring, unpublished builds and release actions stay on the owner workbench.
