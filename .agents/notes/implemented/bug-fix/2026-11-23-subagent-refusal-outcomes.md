# Agent Note: Subagent refusals stay model outcomes end to end

Status: implemented

[中文](2026-11-23-subagent-refusal-outcomes.zh.md) | English

## Problem

The host can end a model turn with `CONTENT_REFUSED` and exposes subagent `stopReason: 'refusal'`, but both dsh delegation transports flattened it to an ordinary error. Stdout or the last assistant draft could then be attached to the parent's tool error as partial output, and eval spent its infrastructure retry budget on a refusal that new infrastructure could not change.

## Decision

Live dsh maps the native error code to `{stopReason: 'refusal', output: [], diagnostic}`. Exec reads the matching sub-dsh `turn/end` event after process exit and applies the same mapping; it never infers refusal from stderr or stdout. The native event and the parent-side child log retain the draft for audit, while the delegation result and family tool keep it out of the parent model's input. Other providers' refusal results receive the same no-partial-output treatment at the tool boundary.

The shared mirror closer writes refusal turns as native `error / CONTENT_REFUSED`, not `UNKNOWN`. Live and exec preserve the original refusal message and code in their own close paths. Server errors, missing output, cancellation and timeout keep their previous settlement behavior.

Eval recognizes `refusal` separately from every other non-completed result. It writes a `model-refusal` orchestrator annotation and a `refusal` report field, leaves the cell in the refusing stage, and does not call mission's infrastructure retry. A human can still retry with an explicit reason and category. A judge refusal writes `judge-refusal` and drops that sample without entering the parse-failure retry. Refused cells do not count as fully judged in lifecycle notices.

## Alternatives considered

**Treat refusal as an ordinary provider failure.** Rejected: it misleads the parent and eval, can replay the refused draft, and automatically repeats the same model outcome.

**Infer refusal from stderr text or process exit status.** Rejected: neither is a stable refusal contract. Exec consumes the native Session event; an unreadable or older log falls back to the previous error behavior.

**Synthesize a submission or verdict for the refused stage.** Rejected: no stage output exists to validate or judge. The run report records the model outcome honestly without advancing the state machine or forcing archive/release.

## Consequences

The behavior depends on the host's native refusal code and subagent stop-reason vocabulary, but requires no change to existing configuration or model tools. Older hosts without `CONTENT_REFUSED` retain the old error path. Eval run reports gain an optional field; existing reports remain readable. Manual retry semantics are unchanged.

## Testing

Regression coverage exercises live refusal with a refused draft, exec refusal from a real Session JSONL fixture, the family tool's no-partial-output boundary, native mirror error codes, and eval's refusal-versus-error retry split. Package builds and tests, the rc.5 runtime acceptance and the repository gate are recorded with the delivered batch.

## Related

- [Host 0.2.2-rc.4 and rc.5 adaptation](../process/2026-11-22-host-022-rc5-adaptation.md)
