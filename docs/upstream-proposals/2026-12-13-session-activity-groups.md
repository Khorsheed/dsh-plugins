# Upstream proposal: Group Session activities by Agent and task

- **Status**: proposal with a tested reference branch
- **Base**: `dsh-v0.3.0-alpha.1` (`741a7ae1a55f`)
- **Owners**: `client/ui-session-panel`, `client/ui-subagent`, `client/ui-jobs`, `client/ui-agent-team`
- **Community consumers**: Local Agent and Room

## Problem

`sessionPanelActivities` gives every independently registered source its own section. That works when sources own disjoint work, but Local Agent and Room describe different facts about the same member: Local Agent owns the external CLI member and its live state, while Room owns an execution assigned to that member. Separate "Local Agent runs" and "Background agents" sections therefore count one member as two different Agents and use different names for it.

The host needs to unify presentation without taking ownership of external execution state, cancellation authorization, Room execution records, or job output. A plugin-only central aggregator cannot replace or merge native sections through the public service, and asking each plugin to hide another plugin's rows creates ordering races and dependencies.

## Proposal

Allow an activity to declare a shared presentation group while keeping its own source identity and observation lifetime:

```ts
interface SessionPanelActivityGroup {
  readonly id: string
  readonly title: () => string
  readonly order?: number
  readonly uncounted?: boolean
  readonly showOnIsland?: boolean
}

interface SessionPanelActivity {
  readonly id: string
  readonly group?: SessionPanelActivityGroup
  // Existing title, order, and observe fields stay unchanged.
}

interface SessionPanelActivityItem {
  readonly id: string
  readonly mergePriority?: number
  readonly sourceActivityId?: string
  // Existing item fields stay unchanged.
}
```

The first contributor to a group supplies its section metadata. Contributors must use the same order and island behavior. The shipped `subagents` group is titled Agent; `background-jobs` is titled Tasks. Existing section ids and icons remain, so persisted section order and native icon Slots do not need migration. Native subagents, background jobs, and shared tasks declare these groups. Local Agent joins `subagents`; Room joins `background-jobs`.

The hub keeps each source's registration, observation, disposer, and polling ownership. Only the projected section and item list are merged. Ungrouped activities keep their current behavior. A shared section cannot simultaneously have grouped and ungrouped owners.

Within one group, a repeated item id means the same entity. The highest `mergePriority` wins, zero is the default, and equal priorities retain the first source. This lets a live external-member record replace the native static external record without hiding native children or other external providers. Removing the live source exposes the static record again. Agent and task groups have separate entity spaces: a Room task may reference its assigned Agent without duplicating the Agent.

Merged rows carry `sourceActivityId`. Status, hover details, and expanded content still render through the owning source's keyed Slots, so job logs and shared-task content are not mistaken for rows owned by the first group contributor. Removing one source releases only that source's observations. Group observations retain stable snapshots between changes and release every source on teardown.

## Alternatives considered

- **Separate provider and caller sections.** Rejected: provider and caller are independent facts, not exclusive categories.
- **Move all activity production into a community aggregator.** Rejected: it would duplicate ownership and control paths, and cannot merge native sections through the current public service.
- **A generic hide/replace API.** Deferred: the current requirement is union with explicit duplicate resolution, not arbitrary suppression of another plugin's work.
- **Duplicate items by display title.** Rejected: titles are not identity. Group and item ids are explicit, and Agent/task identity spaces remain distinct.

## Reference implementation and acceptance

The reference branch is `proposal/session-agent-task-activities`, in a separate worktree; the tracked upstream checkout is unchanged. Its `packages/client/ui-session-panel/tests/activity-groups.client.spec.ts` covers native/external union, Agent/task identity separation, richer-source replacement, removal and disposal, direct group observation, deterministic ties, legacy activities, and invalid collisions. Focused group and browser-plugin tests pass, and the host's complete `build:artifacts` passes.

Community plugins attach optional metadata and retain their existing registration and raw-title fallback on older hosts. Full native merging takes effect only when this host interface or an equivalent lands in a released host. The reference branch is not a proposed production fork.
