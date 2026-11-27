# Agent Note: Load the Mobile login QR encoder on demand

Status: implemented

## Problem

The Mobile entry includes the QR encoder on every page load. Only the operator generating a login QR needs it.

## Decision

Mobile imports the encoder after an explicit generation request returns a validated login URL. The shared client preset has an opt-in path for package-local lazy chunks. Each chunk uses the official loader registration shape, and the preset maps compiled CJS imports to the loader's revisioned asynchronous API, which the Mobile compatibility floor already supports. It rejects an emitted static dependency on a package-local chunk because synchronous module-table lookup cannot fetch it.

The browser keeps the rendered QR geometry and origin in component state. Closing or hiding the page while the chunk loads cancels the pending presentation. An asset failure uses the existing retry state. The configured origin, official login request and local encoding policy are described in the [QR login note](../feature/2026-09-23-mobile-web-login-qr.md).

## Alternatives considered

**Load on settings entry.** Checking connection status is a common reason to open the page. The generation action is the point that needs the encoder.

**Encode in the host's login response.** That would change the response contract and move browser-owned presentation into a route that already provides the required data.

## Consequences

The entry drops from about 304 kB to 255 kB before compression and from 68.7 kB to 58.7 kB with gzip. The first successful QR action loads a separate chunk, which the client module system reuses. A loader smoke test verifies zero chunk requests when the settings page opens, retry after a failed chunk load, and reuse after a successful load. This measures the bundle and its loading path; device startup timing remains unmeasured.
