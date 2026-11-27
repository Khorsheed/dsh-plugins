# Agent Note: Workspace for incoming machine tasks

Status: implemented

## Problem

An owned remote development machine needs a local destination for requested work. Existing machine records predate incoming tasks.

## Decision

The receiving entry stores an optional workspace ID on each owned machine record. An absent ID leaves intake disabled. Only a local administrator can select a registered workspace with a directory. Renaming a machine preserves the choice. Removing the machine removes its setting.

## Alternatives considered

**Use the sender's working directory.** A path supplied by another machine may refer to a different project on the receiver.

## Consequences

The task admission layer must resolve the workspace again before accepting work because a workspace can be removed after setup. This setting describes a working directory. The execution provider owns process isolation.
