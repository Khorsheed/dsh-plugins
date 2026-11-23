# Agent Note: Explicit Messages search with request-only observability

Status: implemented

[中文](2026-11-23-explicit-messages-search.zh.md) | English

## Problem

Host 0.2.2-rc.5 offers DeepSeek Messages search, but delegated dsh profiles deliberately stayed on the Search API during compatibility adaptation. Adopting Messages needed an explicit, auditable choice rather than an accidental default change. The official auxiliary request event also stopped at the sub-dsh boundary, so neither the child transcript nor Context Lens could show which Messages request ran.

## Decision

`local-agent-dsh` adds optional `messagesSearch` configuration with `baseURL`, `apiKeyEnv`, `model`, `maxTokens` and `maxUses`. Absence preserves the headless Search API plus local HTTP pin. Presence patches the sub-profile to official `deepseek-official` Messages search, retaining local HTTP fetch; an empty object selects all official defaults. Only explicitly supplied provider fields are written. The nested schema object is explicitly optional so an omitted row cannot be materialized as `{}` and mistaken for an opt-in. The option requires rc.5 and does not raise the default path's `minHost`.

No endpoint or credential is inferred from the conversation model. The official default API-key/account chain remains intact. A custom environment-style `apiKeyEnv` is resolved by the parent credential service and forwarded through the existing explicit environment layer to live, exec and container children. Literal keys are not accepted in configuration. Custom key material joins the resident runtime's in-memory fingerprint; only its reference name is persisted.

Non-secret Messages settings enter `effectiveSettings` only when configured, leaving existing condition hashes unchanged. Changing them requires a new evaluation run and apparatus baseline.

Both mirror transports copy `web/deepseek-search-llm-request` verbatim, with the same prefix count in live push and file reconciliation. It produces no answer delta, model request or usage total. Context Lens captures the same event live, from child logs and during backfill, and renders a separate Messages-search facts area with endpoint, API version, model, limits and exact request body. The UI says explicitly that response and usage are absent; it never estimates cost.

## Alternatives considered

**Adopt the host's automatic search selection.** Rejected: delegated runs and evaluations need an opt-in apparatus change, not a silent provider switch during compatibility work.

**Derive auxiliary search routing from the chat gateway.** Rejected: official Messages search has independent endpoint and credential semantics. A working chat route proves neither the Messages endpoint nor permission to use it.

**Show the auxiliary call as an ordinary model request, or estimate its token cost.** Rejected: the event is request-only and has no response usage. It remains separate from request numbering, cache and token aggregates. Exact cost requires an upstream response/usage record.

**Add a literal-key convenience field.** Rejected: configuration and provisioned profiles must stay secret-free. Parent-side credential resolution already supplies a safer path.

## Consequences

Users who configure nothing retain the compatibility baseline. Users who explicitly opt in on rc.5 can replace the underlying search provider without changing `web_search`, `web_fetch` or the delegation tool. The official web-search package is an optional peer used for its Session event types; older hosts without it keep the default route and must not configure `messagesSearch`.

The child log and Context Lens now preserve request evidence. They do not prove search success, response content, exact token use or production endpoint reachability. Those facts remain unrecorded rather than inferred.

## Testing

Provisioning tests cover absence, defaults, withdrawal, every explicit field and invalid values. Launch tests cover custom credential forwarding, missing credentials and fingerprint rotation. Mirror tests cover live/file parity, dedupe, no text delta, no usage and released-log validation. Context Lens tests cover real Session events, backfill, child-scope dedupe and the rendered request facts. A real-composition regression parses an omitted row through `Config` and checks both the provisioned patch and `effectiveSettings`, so schema materialization cannot silently opt in. Package builds/tests and repository-wide acceptance gate the delivered batch.

## Related

- [Host 0.2.2-rc.4 and rc.5 adaptation](../process/2026-11-22-host-022-rc5-adaptation.md)
- [Subagent refusals stay model outcomes end to end](../bug-fix/2026-11-23-subagent-refusal-outcomes.md)
