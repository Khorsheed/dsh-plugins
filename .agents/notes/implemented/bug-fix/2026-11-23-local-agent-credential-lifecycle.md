# Agent Note: resident CLI credential lifecycle and truthful credential status

Status: implemented

## Problem

A room member's Codex rounds failed twice with the upstream response `401 token_expired`, but the child session hid that fact behind `the live round did not complete` and the coordinator reduced the provider's boolean status to advice to run `codex login`. Quota alone could not explain or repair the failure. The settings card also said `未登录` while an API key was present.

The lifecycle had three additional defects. Codex, Kimi, and Claude resident processes read endpoint credentials only at spawn, so a later key rotation could leave the old process using the old key. Codex and Kimi live auth failures lost their named scope, while Claude live auth failures never reached the registry at all. Finally, users had no safe way to tell which configured key was involved.

## Decision

Codex, Kimi, and Claude now resolve the endpoint on every round and compare an in-memory SHA-256 fingerprint of its URL and credential fields. A changed fingerprint retires only that member's resident process; the next process resumes the same native CLI session. An unchanged credential reuses the process, and an in-flight round is not interrupted. The dsh provider already had this launch-fingerprint behavior and is unchanged.

Live failures retain their bounded diagnostic in both `SubagentResult` and the child turn boundary instead of replacing it with generic text. Codex and Kimi report auth-shaped failures against the round's actual scope; Claude now reports them too. Transport failures such as an HTTP 502 do not become credential rejections.

Credential state remains a real readiness signal rather than being deleted: delegation and room admission still need it. The presentation now distinguishes absent, configured-but-unverified, verified, and endpoint-rejected credentials instead of calling all of them logged in or logged out. The room's model-visible unavailable-provider field is `credentialUnavailable`, and its invitation copy points to endpoint configuration rather than a login command.

The endpoint read face may include a host-generated hint containing only the first three and last four characters for credentials at least 16 characters long. Shorter credentials have no display hint. The settings card does not expose the internal SHA-256 fingerprint: it is useful for process lifecycle decisions, but an unexplained hexadecimal suffix is not a useful user-facing credential label. Raw credentials and complete JWTs still never cross the Remote, enter logs, or reach the model. A relay's `token_expired` response can describe its own upstream token rather than the configured key, so the UI says the endpoint rejected the credential rather than claiming to know which side expired.

## Alternatives considered

**Retire every resident process when the card saves a credential.** Rejected: per-round fingerprints also cover direct file and profile edits, avoid needless restarts on unrelated saves, and preserve the rule that rounds already in flight are undisturbed.

**Treat a configured key as authenticated regardless of observed failures.** Rejected: it would erase the useful distinction between presence and an endpoint rejection and would invite immediate retries into a known auth failure. The rejection remains observable without being mislabeled as a missing login.

**Delete the legacy login machinery from the family core.** Not part of this fix. The shipped endpoint-key providers do not use it, but the core registry still exposes that extension capability to other harnesses. Removing a public extension path is a separate breaking change, not a prerequisite for correcting these labels.

**Echo the raw key, show only its prefix, or append a short fingerprint.** Rejected: the raw key is never necessary for diagnosis, a prefix alone often identifies only the key format, and a fingerprint exposes an implementation detail users cannot interpret. The bounded mask alone distinguishes common long credentials without exposing the credential.

## Consequences

Each live round now pays one endpoint resolution and a small hash. Credential rotation can cost one process restart, but it no longer silently pins the member to stale credentials; native conversation state survives the restart. Users and coordinators can see the actual bounded 401 diagnostic and the relevant scope instead of inferring the wrong remedy.

The Remote schema gains optional hint fields, which older clients can ignore. The room's unavailable-provider JSON field changes from `loggedOut` to `credentialUnavailable`, so its model-facing vocabulary now matches endpoint authentication.

## Testing

Package builds and suites cover unchanged-credential reuse, rotation with native-session resume, scoped auth-failure reporting, diagnostic preservation, masked hints, and the revised status copy. Passing counts: local-agent 619, Codex 281, Kimi 403, Claude 299, and room 753. These are deterministic driver and UI checks; they do not claim that a relay's own upstream token has recovered.
