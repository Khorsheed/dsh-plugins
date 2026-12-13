# Agent Note: Reader removes its dead SideChat Remote

Status: implemented

English | [中文](2026-12-14-reader-retire-dead-sidechat-remote.zh.md)

## Problem

The [community SideChat retirement](2026-11-30-retire-sidechat.md) left Reader's optional `reader.quoteToSideChat` path in place. It probed `ctx.sideChat.openWith`, but no package provides that service. The Remote method, `hasSideChat` capability field, client adapter, examples, and test doubles therefore described a bridge that could never succeed.

Article quotation already has a supported path: the [community vertical Quote menu composes official SideChat](../feature/2026-12-14-community-quote-official-sidechat.md), preserving Reader's declared article title and locator without a second Host Remote or conversation store.

## Decision

Remove Reader's `quoteToSideChat` service and Remote methods, the `hasSideChat` capability, client contract and adapter, `SideChatSeam`, compact-example fields, and corresponding test doubles. Remove the old capability from compatibility and developer documentation rather than presenting it as a degradable feature.

Reader keeps its own entry-level Quote button, article bodies, notes, and all unrelated behavior. Article-to-side-conversation delivery belongs to the community Quote overlay and official Sidechat, which uses the declared `data-quote-source` and `data-quote-ref` rather than Reader's retired `openWith` adapter. This does not restore the old generic prompt, tool, canvas, or pending-ref contracts.

## Alternatives considered

- **Keep the probe for a future provider.** Rejected: no supported provider exists, and a permanent `unavailable` response is not graceful degradation. The supported Quote path is already available.
- **Adapt Reader's Remote to official `sidechat.fork`.** Rejected: it would duplicate the new community Quote composition, including attribution and reference-chip behavior, without adding capability.
- **Keep `hasSideChat: false` for wire compatibility.** Rejected: it would falsely imply a live capability negotiation. Removing the unused field and method makes the API boundary truthful.

## Consequences

Reader is smaller and no longer exposes a guaranteed-failing SideChat API. Users select article text and choose Quote to side conversation in the same community menu used for Chat and files; official SideChat owns the resulting Session and history. Reader's Host Remote remains for its actual reading, source, body, translation, note, and cache contracts.

No data migration or deletion is needed because Reader never owned SideChat Sessions. There is no baseline-wide merge, production deployment, npm publication, or push implied by this cleanup.

## Testing

Scoped typert generation and a clean Reader build pass against host 0.3.0-alpha.1. All 614 Reader tests pass, including host boot and Remote capability checks without the retired field. A repository-wide source scan finds no remaining `ctx.sideChat`, `reader.quoteToSideChat`, or `openWith` integration call. The old endpoint is absent from the regenerated Remote types and build outputs.
