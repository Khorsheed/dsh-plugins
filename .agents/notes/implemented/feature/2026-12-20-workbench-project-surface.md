# Agent Note: Open provider-owned projects in the personal desk

Status: implemented

## Problem

The [previous adapters](2026-12-15-personal-workbench-modes.md) treated each conversation as the entry point. Opening a project replaced the main chat and the desk could miss objects with no conversation. Devices and rooms occupied the same filter group as work modes.

## Decision

Panel Kit exposes a small optional registration helper. Each mode lists its own objects and names a session-scoped factory for its original body. Canvas shares one owner for the novel child slots across both surfaces. Library shares its persisted store handle, keeping quiz drafts isolated by Session. Eval registers its deployment-wide launcher. Rooms and device management live under collaboration controls.

The desk keeps the main Web selection intact and retains the project Session within the panel. It checks the live provider, object and Session before resolving a destination. On explicit first open of an unbound object, recheck under a browser lock, allocate the matching preset, name the conversation, ask the provider to bind it and verify the result. Never send a prompt to initialize a project. Only a conversation action opens Web chat.

## Alternatives considered

**Expand the existing right column.** That still switches the active Web conversation and removes the desktop context.

**Make a new editor for each mode.** Two copies would diverge on draft handling, mobile layout and plugin extensions.

## Consequences

The registration contract is documented in the [isolated acceptance project](../../../../scripts/workbench-m0/README.md#community-modes). An unavailable preset prevents allocation. A failed binding can leave an unused conversation. A browser lock coordinates tabs on this origin, not simultaneous opens on separate clients. Existing Web-only contributions can still open their original destinations.
