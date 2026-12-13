# Agent Note: retire the unpublished community SideChat before host migration

Status: implemented

## Problem

The community `@khorsheed/dsh-sidechat` maintained its own agent sessions, journal projection, quotation references, sidebar and floating dock. The official 0.2.3 alpha line now ships a Sidechat capability for ordinary conversation forking, making a second basic side-chat surface a continuing compatibility cost rather than a useful default.

The official feature does not establish the community package's broader contract: an opaque reference protocol across arbitrary plugin contexts, per-turn caller-supplied prompt sections and tools, and canvas-specific surfacing. Replacing those contracts by assumption would silently change Quote, Reader and Canvas behavior. The package was never published to npm, so there is no published package line that needs a deprecation release.

## Decision

On 2026-11-30 the user chose to delete the community package and replan the general contextual-conversation capability separately, rather than migrate it onto the official Sidechat implementation.

- Remove `packages/sidechat`, its workspace entry, typert registration and generated package/release rows. Existing SideChat session journals and state outside the source tree are not deleted.
- Remove the retired package from Quote and Reader's manifest references and Quote's user-facing package documentation. Their optional capability probes stay non-mandatory and hide the relevant gesture when no compatible service exists; they do not claim compatibility with the official Sidechat service.
- Close the local side-chat proposal as superseded for the basic scenario. Canvas's future general-context chat is explicitly left for replanning rather than presented as an existing integration commitment.
- Do not migrate Context Lens or remove any of its capabilities in this change.

The implementation notes for [M1](../feature/2026-09-16-side-chat-m1.md), [M2](../feature/2026-09-16-side-chat-m2.md), [M3](../feature/2026-09-16-side-chat-m3.md), [agent options](../bug-fix/2026-09-17-side-chat-agent-options.md) and [persistence and projection](../bug-fix/2026-09-17-side-chat-fs-deferred-preset-projection.md) remain historical decision records; their shipped package is removed by this note.

## Alternatives considered

- **Migrate the existing package to official Sidechat.** Rejected: the official basic fork is not evidence of support for the community package's generic context, tools and reference contracts. A rename would hide a product and contract redesign.
- **Keep the package dormant until a replacement is designed.** Rejected: it would still require host migration, tests and release bookkeeping for a surface the user has decided to retire. Git retains the implementation for the later design review.
- **Remove all optional side-chat branches from Quote and Reader.** Deferred to the replacement design. Keeping a capability probe does not mount another plugin or add a dependency, and avoids prematurely choosing the next integration's contract.

## Consequences

There is no community SideChat package to install, build or migrate. The official Sidechat can serve its own basic conversation-fork scenario without a duplicate community surface. At this package retirement Quote and Reader kept their independent optional probes. The [later official-Sidechat integration](2026-12-13-quote-official-sidechat.md) removed Quote's defunct bridge. The [final community Quote UI](../feature/2026-12-14-community-quote-official-sidechat.md) composes official SideChat, and [Reader's cleanup](2026-12-14-reader-retire-dead-sidechat-remote.md) removes its dead Remote as well.

What is given up for now is the general cross-context reference chat, its canvas integration and its custom transcript/dock presentation. Those capabilities need a new requirements and official-API review before reintroduction. No existing journal or state data is rewritten or deleted by this source change.

The ignored local `proposals/` workspace is not part of the Git commit; its closure records the product decision without turning local planning files into public package documentation.

## Testing

- Against host 0.2.2-rc.5, Quote and Reader builds passed, followed by 110 Quote tests and 600 Reader tests.
- `pnpm test:scripts` passed 414 tests (two unrelated cases skipped); package-map, plugin-independence, Agent Note format and all 1,003 bilingual sidecars passed.
- The generated package map and release status contain 50 packages and no SideChat row. The npm registry returned 404 for `@khorsheed/dsh-sidechat`, confirming there is no published version to deprecate.
