# Agent Note: Discover projects and conversations from Personal Agent

Status: implemented

## Problem

A writing project could be open while the user asked for exercises from a textbook. The [desktop providers](2026-12-20-workbench-project-surface.md) ran in a browser, and a quote only described one object. A conversation title did not identify an unbound textbook or establish what chapter two covered.

## Decision

Expose a separate, optional host registry for read-only mode contributions. Seven providers list display metadata and links. Library resolves a specific book's outline on demand. The browser can be closed. The personal preset sees two tools. Only an active direct owner prompt with an RPC identity can use them. The current quote is a hint. Assignment remains a separate explicit action.

Use the host conversation list across owner workspaces, excluding personal, archived, side and subagent sessions. Filter index hits by that list, then extract user and assistant text from the current surface. Never pass index snippets, traces, reasoning, tool arguments or attachments through. Rank indexed hits first and page over recent conversations too, since SQLite unicode61 can miss words inside a Chinese sentence. Bound the number of conversations examined on each page and recheck archive status after reading.

## Alternatives considered

**Inject the entire catalog and history.** Most turns need neither, and this repeatedly sends unrelated private material to the model.

**Rely on the mention picker.** It exposes candidates without granting read authority and cannot resolve projects without a chat.

## Consequences

Retrieved text enters the personal conversation and its model context. There is no persistent memory index in the plugin. Session summaries and message search depend on host services. A lookup can require more pages or clarification. The [isolated scripted model](../../../../scripts/workbench-m0/discovery.mjs) verifies the tool loop and returned data, not a particular model's choice to invoke the tools.
