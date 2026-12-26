# Agent Note: Prioritize the Library's first sidebar view

Status: implemented

## Problem

The conversation header fetched the full project catalog for an unbound chip. The Today view requested complete due cards for a count it already received in its project summaries. The activity feed re-read the same roadmap for each historical change, and KaTeX shipped in the startup script.

## Decision

The header fetches the catalog on menu opening or when resolving a bound title. Today loads project summaries first and uses their due counts. Activity reads follow the first project result. One summary reads each active roadmap once, and one activity request reuses the roadmap for all changes in the same resource. The client loads KaTeX through the revisioned chunk loader when a paper with math arrives or a formula appears and displays the source while loading.

## Alternatives considered

A combined startup response would hold the project cards behind the slowest activity section. Persisting a summary index would add a new source of state to keep consistent with older stored projects. Reusing the existing reads within each request removes the duplicate work.

## Consequences

The project list is usable before the activity feed completes. Review still gets its cards from the existing review endpoint. After a failed math download all mounted formulas share two delayed retries. A paper offers one retry button, and reconnecting or returning to the foreground can recover the mounted formulas in place. Neither a failed nor a successful retry replaces the answer editor.
