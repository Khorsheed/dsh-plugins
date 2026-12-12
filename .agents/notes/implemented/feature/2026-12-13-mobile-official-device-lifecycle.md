# Agent Note: Mobile official device lifecycle

Status: implemented

English | [中文](2026-12-13-mobile-official-device-lifecycle.zh.md)

## Problem

Mobile had a second connection page and a reusable process-token QR flow, while host 0.3.0-alpha.1 already provides one-use QR invitations, owner approval, per-device revocation, and browser presence. Replacing Mobile's presentation, tunnel supervision, or iOS shell along with that old flow would remove behavior the official capability does not cover. Simply hiding the old page on every host would also regress older-host login.

## Decision

Use the official remote connection and Device Hub for new pairing and device management. `settings.remoteConnection.extensions` hosts a single Remote tunnel section after the official device directory. When that capability is absent, the existing Connect phone section and login-link host route remain the legacy fallback, so the two connection pages never appear together.

The mobile handshake reports `devicePairing: true` and `official-device-hub` only when both official Host services are available. Host discovery checks `remoteConnection` and `deviceHub` directly; `remote.remoteConnection` and `remote.deviceHub` are browser-only proxies. It never treats a QR invitation as a native iOS pairing credential. The App still uses browser authentication and does not implement Keychain pairing or push. Documentation describes the two lifecycle paths instead of claiming that per-device management does not exist.

The tunnel section keeps the existing tunnel supervisor and its off/starting/ready/recovering/error/unsupported states. It uses semantic rows with the existing mobile panel tokens and no panel-kit dependency, matching Mobile's independence check. Loading failures are retryable, starting and recovering poll only until settling, and reads stop when the component unmounts. The host does not start a tunnel during acceptance.

The old QR encoder, Connect phone component, and login-link host route remain as compatibility code during migration. Their removal is a later baseline/retirement decision after user acceptance, not a prerequisite for using the official capability.

## Alternatives considered

- **Keep two connection pages.** Rejected: it duplicates login state and confuses which QR and revocation owns the device.
- **Delete all legacy login code now.** Rejected: older hosts would lose their existing login fallback. The fallback stays mounted only when official remote connection is absent.
- **Replace the mobile presentation or tunnel supervisor.** Rejected: official pairing does not provide an adaptive layout, Quick Tunnel/named-tunnel supervision, APNs, or an iOS bridge.
- **Import the complete official settings component tree.** Rejected: narrow local Slot declarations avoid pulling renderer, resource, and CSS dependencies into Mobile. The optional remote-connection package remains a peer capability, not a new runtime fork or required UI replacement.

## Consequences

New hosts use official one-use QR, approval, per-device revocation, and browser presence, with tunnel controls in the same settings page. Older hosts retain the prior login path. The mobile layout, room integration, directory flows, and native shell remain unchanged. No production deployment, publication, real cloud tunnel, or physical-device acceptance is implied by this change.

## Testing

Mobile builds and all 41 test files pass: 250 tests pass and 3 existing conditional tests skip. Coverage includes tunnel controls, failure retry, invalid responses, polling teardown, and both handshake states. The acceptance instance uses an isolated DSH_HOME and a scaffold-trusted hostname that resolves to loopback; no public tunnel is started. Browser pairing, approval, revocation, and fallback behavior are recorded separately from physical-device acceptance.
