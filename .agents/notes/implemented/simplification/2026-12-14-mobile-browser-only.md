# Agent Note: Mobile owns presentation only

Status: implemented

## Problem

The [official login migration](2026-12-14-mobile-official-only-connection.md) left a [tunnel supervisor](../feature/2026-10-22-mobile-quick-tunnel-supervisor.md) and its [detached process](../architecture/2026-10-24-mobile-tunnel-detached-sidecar.md). A changing trusted host could reload active work while leaving the official QR address on loopback. Mobile also exposed a second directory service.

## Decision

The Loader entry is inert. Web owns addresses, login, pairing, presence and logout. Mobile removes the settings extension, network interception, sidecar, legacy deployment switches and all four historical HTTP paths. With an advertised browse picker, the touch flow consumes official listings including home, breadcrumbs and cancellation. Unknown or native backends retain the official flow.

## Alternatives considered

**Ship a separate tunnel.** Temporary domains still require coordinated changes to the advertised URL and trust. The deployment owner can supply a stable endpoint.

**Keep the directory endpoint.** It duplicates host access decisions and bypasses the host's backend selection.

## Consequences

Disable the old entry with idle agents before upgrading. Audit lingering temporary grants. Public ingress lives outside the package. A reachable non-loopback address and matching trust enable the official QR card. The updated [iOS shell](../bug-fix/2026-12-14-ios-official-invitations.md) understands these invitations. A native-only host cannot browse remote directories through Mobile.
