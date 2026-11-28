# Agent Note: Overlap Canvas sidebar catalog and binding reads

Status: implemented

## Problem

A fresh Canvas sidebar waited for the complete catalog before asking which board the session bound. The host read individual board files serially. Unbound header chips also requested the catalog before the user opened the menu.

## Decision

The sidebar starts the binding lookup alongside the catalog. It still selects the bound live board or the same recent fallback after both results arrive, and explicit tab selection takes precedence. The host reads board files in batches of eight and retains the same sort order. Reporting the tool focus does not invalidate the open board. The header chip reads the catalog when its menu opens or to resolve a bound title.

## Alternatives considered

Opening a board directly from the binding can flash an archived or deleted board before the list checks it. Unbounded parallel file reads would make load scale with the entire catalog. Bounded reads and overlap preserve the current selection behavior.

## Consequences

The binding lookup leaves the serialized opening path. Existing board and binding files keep their format.
