# Agent Note: Session panel external activities and source lines

Status: implemented

English | [中文](2026-12-12-session-panel-external-activities.zh.md)

## Problem

The 0.3.0-alpha.1 Session panel supplies native job and subagent activities, but its external subagent entries are deliberately static: they do not know the local-agent run registry or its stop channel. Room has richer queue and question states than a native Agent can report. File Preview also claims file addresses ahead of the official document preview, so the new `sourceLines` navigation otherwise never reaches the renderer that implements it.

## Decision

- **Reuse the official native activities.** TaskPilot's existing job and subagent dock remains for comparison, but no second native-job or native-subagent activity is registered. Local Agent owns the `local-agent-runs` supplement, and Room owns `room-runs`. Their ids do not collide with `background-jobs` or `subagents`.
- **Project only external member runs.** Local Agent reads external catalog leaves and caller-delivered subagent descendants, confirming family membership through the existing `MemberContextStore`. Native summaries and token usage stay with their existing owners. A missing member record does not fabricate an active run, context occupancy is not presented as billing usage, and missing timing is left unknown rather than inferred from creation time. Navigation uses `uiWorkspace.openSession`; stop returns the actual `stopMember` result.
- **Project Room's execution records.** The existing `executionRows` supplies member, task, provider, usage, and timing. Queued work is waiting, pending review and a pending question linked by an explicit run id are attention, completed work is done, and failed/uncertain work is failed. Questions without that linkage do not mark every row as attention. Navigation to a question stays in the Room; a member run opens its child session. Only running work offers `remote.cancel`, whose transport result reaches the panel. Room preset visibility remains in force.
- **Delegate only supported source-line navigation.** File Preview forwards a positive, explicit line for a same-session, known-workspace file only when the selected official renderer declares `sourceLines` with `text-pages` loading. It opens the official `text` kind through `sidebarRight.openResource` and closes the temporary File Preview tab through its owner action. Markdown, unsupported or missing renderers, unknown or outside-workspace paths, and refused handovers retain the full custom detail and diff history.
- **Keep optional lifetimes.** Activities register through deferred `ctx.inject` and scoped effects; absent panel services change nothing on older hosts. Local Agent shares the existing member-context subscriptions, and Room shares `RoomStore`; neither adds an interval or cross-package runtime dependency. Every observation releases its listeners and member watches.

## Alternatives considered

- **Register every TaskPilot row again.** Rejected: the official jobs and native-subagent activities already cover those rows and their native stop channels. Another copy would add duplicate native work without adding a capability.
- **Move external-run ownership into TaskPilot.** Rejected: Local Agent owns the run and cancellation facts. Duplicating them in TaskPilot would create the same external entry in two new sections and encourage a cross-package dependency.
- **Replace the custom file detail wholesale.** Rejected: durable bash-write collection, cold history, outside-workspace reads, editing, and per-change diffs are not supplied by official source-line navigation.
- **Infer a selected quote's source line from DOM offsets.** Rejected: the current quote payload has no trustworthy line metadata. Quote selection and backlinks remain in Wave 3 rather than presenting a guessed line as a source fact.
- **Retire the existing surfaces now.** Rejected: migration acceptance needs the old controls and detailed views for comparison. The official static external entry and the new live supplement are therefore a temporary comparison surface, not a commitment to two permanent UIs. Final convergence or an upstream filtering request is evaluated after the five waves.

## Consequences

Older hosts retain their existing member, Room, and file-preview surfaces without the new optional sections. On alpha.1, native activities are not duplicated; the official static external catalog entry can coexist with the new live supplement during acceptance. No package, durable format, stop authorization, or minimum host floor changes.

The change covers only the first wave. It does not migrate Mobile, SDK presets, Quote selection, capability-catalog policy, remote execution, IM, Office, or Inspector, and it does not authorize deployment or publication.

## Testing

- Local Agent activity specs cover external-only projection, nested catalogs, usage, navigation, stop results, memoization, missing membership, and subscription release; the real Cordis client registration also proves disposal.
- Room specs cover queue, attention, terminal, failure, cancellation, missing question linkage, and stable snapshots. A real Cordis composition drives the registered item through `uiWorkspace.openSession` and `remote.cancel`.
- File Preview specs cover renderer ranking, optional registry disposal, supported source-line handover, Markdown, outside-workspace paths, and a refused handover. Package suites pass with 651 Local Agent, 799 Room, and 250 File Preview tests; one pre-existing conditional File Preview test remains skipped.
- The independently launched alpha.1 instance supplies the user acceptance evidence. It is separate from production 3080 and does not imply npm publication.
