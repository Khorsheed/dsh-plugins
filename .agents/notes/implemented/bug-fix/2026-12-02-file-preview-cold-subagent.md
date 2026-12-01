# Agent Note: read cold subagent Sessions without resuming them

Status: implemented

English | [中文](2026-12-02-file-preview-cold-subagent.zh.md)

## Problem

Opening an HTML file produced by a subagent could fail with `session … is owned by subagent routing`. `panelSession` handled attached subagent Sessions, but a cold Session fell through the generic TyperT session lookup, whose resume path refuses subagent-owned identities.

## Decision

Keep the attached-session fast path. For a cold Session, use the official `sessionQuery.observeSession` read with projections disabled, then create a detached `Session` from the exact header and events. This reads the log without publishing a Session, resuming an Agent, or claiming subagent routing. The observation lease is disposed after the detached copy is created. If `sessionQuery` is absent, keep the legacy ordinary-session lookup and its errors.

The dependency is on the host's optional `sessionQuery`, not local-agent. No local-agent API, manifest reference, service call, or package dependency is introduced; file-preview and local-agent remain independently installable.

## Alternatives considered

**Catch the routing refusal and call local-agent.** Rejected: it would create the exact cross-plugin coupling the plugin boundary forbids and would not cover native subagents.

**Silently return no file.** Rejected: a real produced file would remain invisible and the routing defect would be hidden.

**Use the generic resume for every cold Session.** Rejected: it intentionally claims subagent routing rather than providing a read-only view.

## Consequences

A subagent's HTML and other produced files can be previewed after their Session is no longer attached. Ordinary cold Sessions use the same official observation path when available. No writes or runtime ownership changes occur, and older compositions retain the legacy fallback.

## Testing

The routing spec proves attached reads, detached `sessionQuery` recovery, lease disposal, no call to the refused generic lookup, and the no-`sessionQuery` fallback. Existing file-preview composition and real large-HTML browser tests continue to cover normal Sessions and the read-only surface.
