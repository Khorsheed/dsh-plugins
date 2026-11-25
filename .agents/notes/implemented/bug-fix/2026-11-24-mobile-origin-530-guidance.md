# Agent Note: Explain a stale public entry after a host 530

Status: implemented

## Problem

After Quick Tunnel rotates to a fresh domain, a phone still using the old origin receives Cloudflare 530 responses. The previous Mobile UI repeatedly showed “Connecting” and offered only a retry action, leaving users without the one action that could restore access: scanning the new QR on the computer.

## Decision

While Mobile layout is active, a small origin-recovery source observes same-origin fetch responses. A 530 publishes a changed-entry state and replaces both the retry banner and the connection text in settings with “公网入口已更换，请重新扫码” plus desktop instructions. A healthy response clears the state, so a transient Cloudflare failure does not leave a permanent rescan warning. Disposal restores the original fetch and clears listeners.

Only the current origin participates: a third-party 530 stays with its owner. The wrapper does not alter reconnection, heartbeat, cookies or login URLs, and never trusts or follows a new origin. Browser WebSocket errors do not expose an HTTP status, so same-origin fetch responses provide the signal rather than a claim to detect every possible tunnel failure.

The 530 alert occupies one centered, global notice at the top of the viewport, including while the session library is open. It no longer shrinks into the session-title area. Only in this changed-entry state is the guard's generic disconnected retry notice hidden; ordinary disconnection and restart notices keep their existing behavior.

On a native shell that declares `scan`, the same alert also provides a “扫码连接电脑” button. It invokes the existing native scan action and opens `ScanConnectionView` directly, rather than leaving the user stranded on the failed page. Browsers and older shells without that capability retain the desktop instructions and get no inert scan button.

## Alternatives considered

**Automatically follow the new origin.** A dead old entry cannot tell the phone the new one, and accepting an unauthenticated replacement would create a credential-phishing risk. Automatic replacement requires a separate trusted channel, not a 530 handler.

**Tune the heartbeat first.** The observed failure is an HTTP 530 from Cloudflare, not evidence of a missed Pong. Changing timing would hide the actionable stale-origin problem without solving it.

**Show a global error on every request failure.** Network errors and third-party failures are not proof that the public entry changed. The prompt remains specific to the current origin's 530 response.

**Keep separate Mobile and guard retry notices.** Two locations and two recovery actions compete with each other. The specific rescan action takes precedence only when a same-origin 530 supports it.

## Consequences

Users now see the recovery action instead of an indefinite retry loop, without losing session-list space or seeing a second contradictory retry banner. Quick Tunnel continues to rotate and recover on the Host, while phones still rescan when the address changes; there is no automatic origin transfer and no new background channel. Temporary 530 recovery clears the prompt automatically and restores the ordinary disconnected presentation.

Package build and tests pass with 198 passing and two skipped tests. Coverage includes repeated same-origin 530 responses, healthy-response clearing, third-party isolation, transport-error propagation, fetch restoration, replacement of both the retry banner and settings connection text, and one centered global notice with only the matching guard retry hidden.

## Related

The [foreground session recovery note](2026-11-24-mobile-foreground-session-recovery.md) owns list reconciliation and errored-follow reopening after a successful physical recovery. This note only explains a failed public entry and never changes that recovery path.
