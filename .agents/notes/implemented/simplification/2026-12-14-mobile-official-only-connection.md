# Agent Note: Mobile removes the legacy connection fallback

Status: implemented

English | [中文](2026-12-14-mobile-official-only-connection.zh.md)

## Problem

The [official device-lifecycle migration](../feature/2026-12-13-mobile-official-device-lifecycle.md) retained `ConnectPhone`, `/api/mobile/connect`, and a local QR generator as the old-host fallback. Once the deployment baseline is host 0.3.0-alpha.1, that path is unreachable in normal use but still ships source, translations, tests, and `qrcode-generator`. Retaining it would repeat the retired-SideChat problem: an old interface remains visible in the repository after its only valid backend has moved on.

The public tunnel is not legacy. Its supervisor, reachability checks, same-origin action guard, mobile layout, and iOS shell remain community capabilities that the official device lifecycle does not replace.

## Decision

Require host 0.3.0-alpha.1 for Mobile. Official remote connection and Device Hub own QR pairing, approval, per-device revocation, and presence. Register only the official remote-connection settings extension; remove the legacy settings page, `/api/mobile/connect`, browser QR generation, their locale strings, `qrcode-generator`, and the tests that exercised the old behavior.

Delete `src/connect.ts`, `ConnectPhone.tsx`, and `login-qr.ts`, but preserve `reachability.ts` and move `sameOriginAction` into the tunnel supervisor, which still uses it. Keep the three current Host routes: `/api/mobile/tunnel`, `/api/mobile/directories`, and `/api/mobile/handshake`. Handshake remains read-only discovery and does not create credentials.

Tests now prove the official handshake and browser-session authentication and explicitly return 404 for the retired endpoint. Documentation and compatibility metadata describe only the official remote-connection path. Mobile layout and iOS retain their existing real-device limitations; no native Keychain pairing or push is claimed.

## Alternatives considered

- **Keep the old-host fallback.** Rejected: the new minimum host provides the official lifecycle, and the user explicitly asked for unused pre-deployment paths to be removed rather than preserved indefinitely.
- **Delete every connection-related module.** Rejected: it would remove the still-active tunnel supervisor and its origin checks. Only the legacy pairing implementation is retired.
- **Keep QR generation for the iOS shell.** Rejected: the shell uses browser authentication and official pairing; there is no native Keychain pairing flow that needs the deleted generator.

## Consequences

Mobile has one connection entry: official remote connection, with community tunnel controls attached to it. The package no longer installs a QR dependency or carries an alternate login UI. Older hosts must remain on an earlier Mobile release instead of receiving a hidden legacy path in this release line.

No baseline-wide merge, production deployment, npm publication, or push is implied by this package cleanup. Existing official device Sessions and pairings are not migrated or deleted.

## Testing

A clean Mobile build passes. All 211 Mobile tests pass, with three pre-existing conditional skips. Real host composition returns official `devicePairing: true`, `official-device-hub`, and `authentication: 'official-browser-session'`, while `/api/mobile/connect` returns 404. The tunnel's same-origin guard and reachability suites remain green. The lockfile removes only `qrcode-generator`.

## Related

[Browser-only Mobile](../simplification/2026-12-14-mobile-browser-only.md) retires the remaining tunnel and HTTP endpoints.
