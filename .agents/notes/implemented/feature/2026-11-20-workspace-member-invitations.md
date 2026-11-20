# Agent Note: Invite people to a workspace or a conversation

Status: implemented

## Problem

A host could let someone prompt its Agent while that person's Files tab failed to read the working directory. Every new plugin brought another checkbox into the invitation form.

## Decision

The host compiles workspace membership, individual session invitations and administrative permissions directly. New and existing members use the same editor. The version-one storage reader imports identities, administrative grants and explicit roles. Old operation flags never confer membership. The next save writes version two. A workspace membership enables supported collaborative actions and scoped file previews. A session invitation grants conversation access, persistent human feedback and previews tied to that conversation. Game verifies the session binding when serving a published build.

## Alternatives considered

Implicitly converting old grants would give read-only invitees new powers. A version selector in every plugin would duplicate workspace navigation and would need separate semantics for external stores.

## Consequences

Owners can register another Git worktree as a separate workspace. Git only versions files in its repository. Members using the same workspace edit the same resources. Local file previews check the current grant and open ordinary files without following symbolic links. Session image previews use stored message attachments. Agent operations still follow the host's tool execution policy.
