# Agent Note: Recover an uncommitted iOS WebView

Status: implemented

## Problem

The physical app could remain on about:blank with only its native connection strip. A fresh navigation on that device returned HTTP 401. Rejecting that response generated a second WebKit policy error which overwrote the actionable login explanation. Both Reload buttons cleared the error and called WKWebView.reload(), which cannot navigate an uncommitted blank view to the configured Host.

## Decision

The original fix used one BrowserState reload action to refresh an existing same-origin document or load the configured login URL from a blank view. It preserved the authentication rejection through the policy-cancellation callback and introduced a 30-second navigation deadline with recovery actions. Completion, error, dismantle and WebContent termination canceled the deadline. Debug lifecycle diagnostics omitted URLs, tokens and cookies.

A validated same-origin, main-frame mobile `ready` bridge message also cancels the load deadline and clears a previous timeout. This lets the app recognize a usable page while WebKit still waits for slow subresources. An explicit authentication rejection remains visible. A new navigation resets the old error. Regression acceptance covers readiness with a stalled resource, readiness arriving after the deadline, genuinely stalled navigation and rejected login.

## Alternatives considered

Repeatedly restarting the Host would not repair the native retry action. Automatically clearing all website data would discard a usable login and unrelated app preferences. An unconditional reload loop could keep repeating an expired login without giving the user a way to replace it.

## Consequences

This requires a native app update, not a Host source change. A genuinely expired or missing official login still needs a valid session; the fix does not bypass authentication or issue credentials. A native load deadline is distinct from the subsequent plugin/large-conversation loading time. Physical evidence and remaining checks belong in the acceptance record.

## December 2026 follow-up

An iPad could scan and confirm a working public login URL, then time out at a blank page. The 30-second watchdog previously stopped WebKit even after a document had committed, cutting off the same slow resources that could eventually signal readiness. A repeated confirmation of an identical QR code also reused the same SwiftUI view identity, so it could skip the login request entirely.

Allow a single retry of the confirmed login GET when the initial navigation has yet to commit and either reaches the deadline or reports a transient network failure. Once a page commits, or once the retry is used, the deadline shows the recovery actions and lets WebKit finish. A finish or trusted readiness signal clears the banner. Keep the authentication error on HTTP 401. Use a fresh view identity for each explicit connection confirmation, and use WebKit's current history item to distinguish manual refresh from recovery of a blank page.

## Host restart recovery

A process change can trigger a reload inside a previously connected client. A main document receiving 503 then leaves the native error page outside the web connection loop. Manual recovery could refresh stale history.

Use foreground retries after 2, 4, 8, 15 and then every 30 seconds. Request only the confirmed clean root using the default website data store. Pause in the background and during sheets. Cancel on host changes, readiness, authentication rejection or certificate errors. The first retry policy also replaced committed pages after a second deadline. Device traces showed HTTP 200 followed by repeated committed timeouts. A reload could discard the very download it was waiting for. Cancel queued recovery on commit and leave resource caching to WebKit. After 30 seconds show a nonblocking loading notice with manual reload. Only a real failure can restart that navigation automatically. Manual recovery replaces the view without clearing website data or replaying writes or invitations. Healthy documents retain official connection recovery.

Policy tests cover backoff, rejection and late readiness. An iPad simulator page reloaded through two consecutive 503 responses and recovered to 200 with its test cookie intact. A separate 403 stopped recovery. Simulator checks cannot establish the availability of the public route.
