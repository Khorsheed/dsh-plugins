# Agent Note: Give the personal desk a dedicated conversation

Status: implemented

## Problem

[Pinning an existing conversation](2026-12-15-personal-workbench-chat.md) also selects its role, permissions and project history. A pin in browser storage cannot carry the same personal conversation to another device.

## Decision

The follow-up [explicit task handoff](2026-12-15-personal-workbench-assignments.md) adds one conditional Room tool to the personal preset. The no-dispatch scope below describes the initial release.

The plugin registers the optional dsh-personal preset with the host registry. It contributes a persona and no project tools. The owner's first explicit open checks the roster and requests a fresh authorized Session list. Only a successful lookup with no eligible root permits creation. Creation specifies the preset alone. The title is cosmetic. Previously pinned IDs are ignored.

The desk and full chat render the same Session through the native conversation factory. Closing the desk pane releases its reference. Project cards offer a removable label. Only explicit insertion copies mode and project name into the editable draft. Nothing submits a prompt on open. Project conversations and their grants stay separate.

## Alternatives considered

**Adopt the last chat or match a title.** Project conversations can share a title or change roles. A display string is not an identity.

**Create on an empty browser snapshot.** A startup refresh can be incomplete. Rapid reload in the fixture produced a duplicate before the authoritative lookup was added.

## Consequences

Concurrent opens share a promise and use Web Locks where available. Independent devices do not share an atomic creation lock. An existing history wins over blanks. If only blanks exist, a stable ID order breaks ties. Multiple histories require explicit archival of the extras. Archiving the only chat permits a fresh start. The preset appears in the host roster. No Room dispatch or automated project access is added.

Tests cover eligibility, failures, concurrency and a cold client. The isolated Web check exercises two tabs, an old browser pin, two mock turns, reference insertion, full chat, rapid reloads, a fresh browser context and a phone viewport.
