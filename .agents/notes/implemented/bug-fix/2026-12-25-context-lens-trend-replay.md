# Agent Note: Replay a completed turn in the Context Lens trend test

Status: implemented

## Problem

After the [session panel change](../feature/2026-12-25-context-lens-session-context-section.md), the real-composition trend check timed out waiting for Request inspector. With no replay provider the scaffold recorded a failed turn, which has no final assistant action. This blocked the repository gate.

## Decision

Use the harness lifecycle-chrome replay for one completed turn in both scaffold configurations. Keep all trend and browser assertions. Only the test changes.

## Alternatives considered

Opening the session panel on a failed turn also left the details action unavailable.

## Consequences

For the Context Lens owner to review, the test now uses the per-message action and depends on the upstream lifecycle fixture. It compares trend data and the rendered chart, without comparing the entire session to an unrelated scenario.
