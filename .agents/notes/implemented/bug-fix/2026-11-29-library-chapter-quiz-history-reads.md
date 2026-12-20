# Agent Note: Keep chapter quiz history readable on slow connections

Status: implemented

## Problem

The chapter quiz header reads a station's persisted pass record from its roadmap. The points and retake sections also need the project's graded history. That response included every historical handwritten answer. An unfinished or failed history read rendered empty arrays, so a settled station could show all points as untested and call a graded paper new.

## Decision

The library client asks for verdicts and attempt metadata on project and station history reads. The host honors the opt-out from answer snapshots and preserves the existing response for callers that omit it. The chapter quiz keeps the pass record visible while the two history reads are pending. It reports read errors with a refresh action before rendering history-dependent states.

## Alternatives considered

**Filter out attempts from other stations.** The mastery algorithm credits retakes to the original questions, including a retake covering several stations. Keep the complete verdict ledger for the computation and omit the answer snapshots it never reads.

## Consequences

The same mastery and retake rules apply to the light history. Reading a specific paper keeps historical answers available. The overview can distinguish a genuinely untested point from a missing history response.

Opening one paper now reads the assessment, template, pass ratio, unfinished sitting and latest grade together. Its version seeds the live subscription so an identical baseline does not redownload ink. Review fetches the exact historical answer set on demand. The original full-history API remains available. A bounded process-local grade index checks file identity, size and nanosecond modification and change times, returns copies and retains no handwriting. Shared load state offers refresh on failure or after twelve seconds. Tests exercise matching and changed baselines, lazy historical review and external ledger changes.

Opening and following a sitting can send per-question SHA-256 digests of submitted handwriting already on the device. Matching documents are restored before rendering. Text, attachment references, revisions and feedback always come from the current server read. A digest mismatch sends full ink and invalid reuse metadata triggers one full retry. Unsubmitted edits remain separate. The sitting version covers the complete stored paper.
