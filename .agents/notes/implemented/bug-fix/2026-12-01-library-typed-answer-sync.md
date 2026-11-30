# Agent Note: Synchronize typed quiz answers across devices

Status: implemented

## Problem

Only handwritten answers were saved to and restored from the host Sitting. Choice and keyboard answers stayed in one browser's local draft, so a paper opened on another device showed handwriting but omitted every other submitted answer.

## Decision

Every submitted answer now uses the existing `saveSittingAnswer` path. The host accepts text for choice, fill and free-response questions, requiring a choice answer to match a stored option; handwriting remains unavailable for choices. The paper merges all Sitting answers, recomputes choice and fill judgments locally, and preserves an unsubmitted reopened edit instead of reviving the older host revision. Settlement uses `finishSitting` whenever a Sitting exists, retaining its revision check and answer snapshots.

## Alternatives considered

**Synchronize browser localStorage.** Browser storage is device-local by design and cannot provide a shared host-backed Sitting.

**Only restore text already present on the host.** That helps free responses written through the API but leaves the sidebar's own choice and keyboard submissions device-local.

## Consequences

Choice, fill, free-response and handwritten answers resume together across devices. Unsubmitted typing and handwriting remain local drafts; submitted typed answers also appear in attempt snapshots. Service tests cover durable typed answers and choice validation, while client tests cover submission, live restoration, local judgments and Sitting settlement.
