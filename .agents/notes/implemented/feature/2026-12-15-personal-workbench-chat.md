# Agent Note: Separate a pinned chat from project navigation on the personal desk

Status: implemented

## Problem

[Linked projects](2026-12-15-personal-workbench-games.md) can span conversations. Returning to the current chat, visiting a project's chat and continuing a personal conversation have different destinations. A restored full-screen panel can also obscure the intended chat.

## Decision

The [dedicated personal assistant](2026-12-15-personal-workbench-assistant.md) supersedes the manual main-chat pin described below. Current chat, project chat and recent-project navigation remain in effect.

The global desk offers three routes. Back to chat preserves the host selection. A manually pinned main chat opens an existing ordinary Session from the current eligible list. Project chat re-reads the provider for the chosen Session and requires the same row and object before opening the host conversation. A superseding navigation cancels that lookup. Explicit chat jumps collapse the destination panel after mount. Back retains docked panels on wide screens.

The browser stores a main Session ID separately from the last successful project shortcut and each object's preferred conversation. The shortcut resolves only against fresh rows and uses the provider's first action. The desk retains no titles, messages or authorization. It neither creates Sessions nor calls a model.

## Alternatives considered

**Use the latest project chat as the main chat.** Switching to a coach would silently change the destination of the next personal message.

**Invoke a panel action to check the chat link.** A stale quiz could prevent access to a valid conversation. The provider can check the project binding separately.

## Consequences

The user chooses an existing conversation in each browser. Pinning leaves the Session's preset, tools and permissions unchanged. Missing main chats require a new choice and missing projects lose the shortcut. A browser without storage can still open project chats.

Tests cover independent preferences, cancelled navigation, stale bindings and missing storage. The [isolated Web fixture](../../../../scripts/workbench-m0/README.md) also supports manual checks by pinning a chat, switching projects, returning to that chat and reloading.
