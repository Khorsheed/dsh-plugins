# Agent Note: Agent and task activity groups

Status: implemented

English | [中文](2026-12-13-agent-task-activity-groups.zh.md)

## Problem

The first external-activity implementation treated Local Agent and Room as exclusive section names. A Room member running through Local Agent appeared as two Agents, once in each section, while caller-delivered members without an official catalog label fell back to their workspace name. Provider and caller are independent facts, not mutually exclusive Agent types. The user selected an Agent/task information model with aggregation through the host interface.

## Decision

Local Agent reports external member identities through the `subagents` activity group, and Room reports work through the `background-jobs` group. Their source ids stay `local-agent-runs` and `room-runs` for item Slots and disposal. On hosts with the proposed group interface, native and external members share Agent, while native jobs, shared tasks, and Room work share Tasks. On current alpha.1, the unknown metadata is ignored and the same sources fall back to separate Agent and task sections without hiding their existing member or Room management views.

Local Agent rows carry `mergePriority: 10`, so the host's live external-member record wins over the native static external entry for the same child Session. No Room member is removed from Local Agent's full member inventory: filtering applies only to duplicate presentation entities, not to ownership.

`LocalAgentMemberContext` can now carry the latest durable `label` and admitted `caller`. The activity row prefers that descriptor label and records Room as secondary context. The facts come from child events already read for live or cold member context; no polling or durable record type is added. Missing fields retain catalog, session-title, harness-name, and id fallbacks rather than presenting a workspace as the member's name.

The upstream candidate adds generic `group`, `mergePriority`, and `sourceActivityId` semantics to the host's activity registry. It preserves native section ids, source-specific Slots, and source lifetimes. The interface is described in [the upstream proposal](../../../docs/upstream-proposals/2026-12-13-session-activity-groups.md); [the first activity note](2026-12-12-session-panel-external-activities.md) continues to own raw projection and source-line behavior.

## Alternatives considered

- **Exclude every Room-created member from Local Agent.** Rejected: that would make the complete member inventory incorrect and confuse provider ownership with caller attribution.
- **Rename the sections without changing identity.** Rejected: a new label alone would leave duplicate Agent counts and static/live disagreements intact.
- **Aggregate inside a community plugin.** Rejected: the public host service cannot replace or merge native sections without a group contract, and a central plugin would duplicate ownership and create package dependencies.
- **Require the upstream prototype for every plugin.** Rejected: optional metadata preserves older-host behavior. Only the prototype instance demonstrates native merging; no production host fork is introduced.

## Consequences

Users see two external Agents in the acceptance scenario, one directly delegated and one created by Room, plus one Room task and any native jobs. The Room execution's presence in both Agent and Tasks describes its worker and its work, not two Agents. Static external entries and live member state no longer compete when the host groups them.

The current official host keeps its compatibility baseline and needs no new package dependency. The upstream worktree is an isolated proposal, not a modification to the tracked host checkout, an accepted upstream release, or authorization to deploy or publish.

## Testing

The host's focused activity-group and browser-plugin tests pass, including duplicate resolution, removal, direct observation, legacy behavior, and invalid collisions. Host `build:artifacts` passes. Plugin tests cover group metadata, durable presentation facts, activity projection, and existing stop/navigation behavior. A replay-backed browser instance verifies the combined presentation and source-line navigation without real model calls.
