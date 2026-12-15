# Agent Note: Context Lens attributes a room round to its whole collaboration tree

Status: implemented

## Problem

Room round 114 in a real session showed only the directly addressed member even though that member delegated work to another agent and later resumed with its report. The room journal recorded all three executions and their links. Context Lens created rounds only from human dispatches and attached only runs whose dispatch seq equaled the human root's seq. Nested coordinator and report dispatches neither joined the root round nor received their own numbered rounds, so their requests and decisions disappeared from the room-dimension view. Naively adding those runs to the existing scope map would also overwrite earlier executions of the same member and could double-count requests.

## Decision

- A human dispatch still defines one numbered room round. Non-human dispatches supply message text and collaboration links without adding round numbers. `parent` and run-resolving `reportFor` edges connect descendant work, while `releases` connects through the held dispatch's `reportFor`. Traversal is record-driven, cycle-safe, and never falls back to time proximity. Unresolvable external markers such as cross-room help ids are not forced into the tree.
- Round construction shares one collaboration-tree walk with decision attribution. Legacy logs without links reduce to the existing direct-run behavior, and unrecorded rounds keep their fallback rather than inventing request ownership.
- Scopes merge repeated executions of the same child: requests are chronologically ordered and deduplicated, compactions are claimed once, and usage is summed once. Multiple execution facts remain available through the additive `executions` field; the existing singular `execution` field remains for single-execution compatibility.
- Each member keeps one tab. The request rail groups requests by run and shows the current cause in the detail pane. Readers can expand legacy execution facts with no request mapping.
- Each entry in `runs` lists the request sequences for a delivery in the full room overview. Messages retain recipient edits, batches and released reports. A source link opens the first visible request of the recorded source run. Scoped reads and the session map omit these message bodies. Comparison uses the member's full request order.
- The run picker offers adjacent steps and a searchable dropdown. A number selects a run, `#` plus a request number opens that request, and other text matches the sender or message. The popup uses `tabIndex={-1}` so the sidebar recognizes its entire scrollable area as a control during pointer capture. This keeps focus in the search field until selection and adds no extra Tab stop.
- A round with no agent scopes and at least one room decision selects the 房间决策 tab by default. This reading fallback does not move requests or decisions between rounds; rounds with agent scopes keep their existing default.

## Alternatives considered

**Replace the rail with a run directory.** This adds a mode switch each time someone compares neighboring runs. The dropdown keeps the reading position and the arrows step directly.

**Give every coordinator or report dispatch its own numbered round.** This would expose some missing work but split one user-visible collaboration into implementation details, renumber every later human round, and still fail the expectation that the root round shows all participants.

**Attach only the immediate child delegation.** That fixes the two-tab screenshot but drops the report-driven resumption and its requests. The tree must include both `parent` and `reportFor`, with `releases` preserving the held-report path.

**Keep one scope per execution.** Duplicate member tabs would complicate aggregation and request navigation. Merging by child scope preserves one participant view, provided requests and execution facts are both deduplicated and lossless.

**Infer descendants from elapsed time.** Rejected for the same reason as the earlier execution-record decision: concurrent and long-running members cannot be attributed honestly without following the journal's explicit links.

## Consequences

Only the selected run opens in the reader, keeping header height independent of run count. A delivery link identifies the source run but cannot by itself establish which model request sent the message.

The root round now contains the complete recorded collaboration, including nested decisions and compactions, without changing subsequent human ordinals or duplicating token totals. Repeated member executions no longer overwrite one another. Older logs and runs without explicit links behave exactly as before; work outside a resolvable run tree remains unassigned rather than being guessed into a round.

A human steer round whose only recorded work is task classification now opens on that decision instead of an empty main scope. The latest human round remains selected; its requests are neither duplicated nor pulled away from their owning collaboration root.

## Testing

Regression coverage drives human → A → B → report A with execution-backed child logs, checks both member tabs, repeated A executions, nested decisions, request/token deduplication, and unchanged human ordinals. A second case pins held-report releases, cycle termination, and rejection of unrelated help markers. The original room log is replayed read-only to verify round 114 and the following human round. Panel coverage pins the decision-only landing: the latest room round selects 房间决策, renders its detail, and never shows the empty-scope state.

## Related

- [Context Lens room rounds](../feature/2026-10-24-context-lens-room-rounds.md) — the human-rooted round model this change retains.
- [Context Lens reads execution records](../simplification/2026-11-05-context-lens-reads-execution-records.md) — the record-driven ownership rule extended here from direct runs to their collaboration tree.
