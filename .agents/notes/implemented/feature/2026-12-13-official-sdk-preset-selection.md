# Agent Note: Official SDK presets and selection ownership

Status: implemented

English | [中文](2026-12-13-official-sdk-preset-selection.zh.md)

## Problem

Host 0.3.0-alpha.1 supplies a preset-composed SDK runtime, native message quotation, and extension points for selection actions. Local Agent previously provisioned custom headless compositions for every preset experiment. Quote hid the official Chat quotation action while duplicating selection and insertion. Replacing either whole plugin would discard behavior the official capabilities do not provide.

## Decision

`local-agent-dsh` accepts an explicit `sdkPreset` naming one shipped official preset. The new driver uses `@deepseek-ai/dsh-sdk-client` and `sdk-preset`, creates a caller-named Session, and restores it through the SDK on a later process. The launch patch contains no credentials; the existing model route and disk mirror remain in force. The default native headless/live driver is unchanged.

The SDK driver currently accepts API-key routes, official permission rows, and ordinary exec delegation. It does not offer per-call preset selection, prompt cancellation, a resident driver, member-message bridging, account-sign-in forwarding, custom headless launch arguments, or custom Messages search. Those paths stay on native headless/live or fail explicitly rather than silently degrading. Evaluation records report `officialPreset`.

Quote leaves selection and insertion inside official `data-text-interaction-source` regions to the official Quote interaction. It contributes only Copy to `conversation.chat.selection-actions`. That interface supplies text and a Session, not file or line offsets, so Chat extensions never derive source locations from the DOM. Outside those regions the community arbitrary-selection overlay retains attributed quote chips, formula projection, copy, and third-party actions. If the official action seat is absent, the old overlay remains available everywhere. The [follow-up official-Sidechat integration](../simplification/2026-12-13-quote-official-sidechat.md) removes the legacy side-chat bridge rather than presenting a second side-conversation implementation.

Message Tools retains in-place editing, model selection, recovery, and withdrawal. The SDK serve/interrupt path also remains because the official protocol cannot cancel one prompt independently.

## Alternatives considered

- **Replace the native driver with the official SDK provider.** Rejected: the official provider deliberately keeps a fresh process and child transcript per run and has no prompt-level cancel; it does not preserve Local Agent's live member contract.
- **Ship two Chat quotation menus.** Rejected: users cannot tell which insertion owns the selection. Only arbitrary text outside the official interaction regions keeps the community menu.
- **Infer a line number or file path from selection DOM.** Rejected: the official action exposes no such fact. Chat actions pass only text and a Session.

## Consequences

New official capabilities are opt-in where their lifecycle differs. No baseline upgrade, production deployment, or publication is implied. Legacy code is retained only for its documented capability or older-host fallback, not as an always-active second implementation.

## Testing

The provider creates a real official `ptc` Session against a local model fixture, receives only `run_code` in the first model request, and restores the same Session in a second process with its history intact. Unit tests cover SDK creation/resume, cancellation, and secret-free launch patches. Local Agent, native DSH provider, and headless suites pass. Quote tests cover registration order, official-action preservation, invalid selections, action disposal, arbitrary-text fallback, and the prohibition on fabricated source locations. Browser acceptance and repository gates are recorded in `docs/acceptance/sdk-preset-selection-2026-12-13.md`.
