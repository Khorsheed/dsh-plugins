# Agent Note: Resume linked Library projects through an optional personal workbench

Status: implemented

## Problem

People remember a book or project while Web navigation starts with Sessions. A project can have multiple conversations, a stale binding can lead to a different book, and the Mobile conversation drawer covers the normal desktop entry. The [panel probe](../testing/2026-12-15-personal-workbench-panels.md) depended on preselected fixture addresses.

## Decision

The personal-workbench package contributes one global main panel and sidebar entry. Its optional client service accepts provider registrations tied to plugin lifetime. The first owner of an ID wins. Mobile watches the same service to expose the picker from its drawer and release the chat toolbar while the picker is active.

The picker supplies ordinary listed, nonblank, unarchived Session IDs. Library applies its existing visibility criterion and reads the binding index once per list, returning current project and book labels for requested IDs only. This is an owner Web workflow. Client filtering does not confer permissions. Only the host's existing authenticated access boundary applies.

Library remembers the open paper ID locally by Session and project while the picker is installed. Its action checks the binding again and verifies the assessment and book scope. It opens the existing paper through the same navigation function as the original panel, without the retake gesture. Superseded or missing papers fall back to a fresh choice. Dispatch waits for the Session and registered tab and checks for superseding navigation.

## Alternatives considered

**A permanent toolbar with fixed destinations.** Fixture shortcuts cannot discover installed providers or survive rebinding safely. They stay in the isolated probe.

**Query every Session separately.** The binding lookup reads the same index repeatedly. One metadata query avoids a series of requests and skips quiz contents until the user selects a paper.

**Desktop entry alone.** In the Mobile presentation the conversation drawer covers that path. The optional button gives the user a direct route without installing Mobile as a workbench dependency.

## Consequences

Uninstalling the picker leaves Library and its original storage intact. A browser with no paper pointer opens the linked book or project. The shortcut resumes a paper, with no promise about a specific scroll position or another device. The registration shape is internal and provisional. [Browser checks](../../../../scripts/workbench-m0/README.md) use separate profiles with and without each side, including a real unbind between render and click.
