# Agent Note: Restore the playtest conversation and preserve session replay

Status: implemented

## Problem

The demo appended a welcome message before the Agent created the first system message. The conversation appeared usable while live and failed native validation after a restart.

## Decision

Remove the demo hook that fabricated a first turn. Use the native workspace action to enter an empty conversation or the shared-session shortcut for a guest. Human feedback uses the host’s ignorable plugin record format.

## Alternatives considered

Relaxing native log validation would hide a broken event sequence.

## Consequences

The showcase host keeps its existing workspace, projects, account IDs and session ID. Bob joins the workspace and Alice joins the playtest conversation. Repairing an affected session requires a backup, native replay validation and correctly framed compressed storage. A content-bearing turn can then be opened through the same bookmarks after restart.
