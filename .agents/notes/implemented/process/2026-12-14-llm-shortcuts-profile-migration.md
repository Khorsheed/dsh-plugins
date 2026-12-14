# Agent Note: Migrate the production LLM and shortcut profile overrides

Status: implemented

English | [中文](2026-12-14-llm-shortcuts-profile-migration.zh.md)

## Problem

Two custom profile override rows were being skipped by the Host's module-name guard. `llm-deepseek` named the older provider module instead of the current API-key implementation, and `ui-shortcuts` named the retired community package. The DeepSeek catalog also used the removed `imageMaxBytes` field, while the shortcut override targeted a `toggleSidebar` mouse configuration that no longer exists.

## Decision

Keep `id: llm-deepseek` and all four explicit model aliases, change its `name` to `@deepseek-ai/dsh-llm-deepseek-api-key`, and migrate `imageMaxBytes` to `imageTargetBytes` at 1 MiB. The new field is an encoded-byte target, not a promise that the old source-byte ceiling has identical behavior. Preserve `inputModalities`, `imagePixelBudget`, and `systemPromptUpdate`.

Delete the `ui-shortcuts` override instead of renaming it. The current official shortcut reference exposes `sidebar.left.toggle` and `sidebar.right.toggle`; the existing sidebar button and Shift-Command-B remain available, with custom keyboard bindings edited through the official shortcut editor. No replacement mouse binding is invented and no compatibility shim or second provider implementation is retained.

The production patch is backed up under `$DSH_HOME/state/config-migrations/` before editing. No plugin package, credential, default model selection, or unrelated profile setting is changed.

## Alternatives considered

- **Only rename both modules.** Rejected: the old mouse setting is absent from the official shortcut package, so a rename alone would leave a valid-looking but ineffective override.
- **Drop the custom model catalog and follow the official listing.** Rejected for this migration: the user asked to preserve current model aliases. The custom catalog deliberately remains a fixed list rather than an automatically refreshed catalog.
- **Restore the old mouse behavior through another compatibility path.** Rejected: it would preserve an obsolete configuration contract instead of moving to the official shortcut model.

## Consequences

The four aliases remain in the configuration, the API-key row is the current official implementation, and the two name-mismatch warnings are gone. The old mouse override no longer pretends to control a sidebar. Users who want a different keyboard binding can set it in the official editor. The custom model catalog still does not follow future models added by the official listing; choosing that listing later is a separate product decision, not a hidden side effect of this fix.

## Testing

`dump-config` confirms the API-key module, all four aliases, both `imageTargetBytes` values, no remaining `imageMaxBytes`, the official shortcut row, and neither name-mismatch warning. The composition preflight passes, and the watchdog restart completes with `ready` and `canary: pass`.

A minimal headless inference attempt was not completed: the default Kimi route had no configured credential, and a DeepSeek-specific override had no `DEEPSEEK_API_KEY` in the launching shell. No credential file was read or changed, so a successful real model response is left for verification through the user's configured model page rather than claimed here.
