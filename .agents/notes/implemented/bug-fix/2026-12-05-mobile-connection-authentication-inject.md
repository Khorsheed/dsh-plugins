# Agent Note: mobile declares Connection authentication beside Connection

Status: implemented

## Problem

On host 0.2.3-alpha.3, Settings → 连接手机 could read the tunnel status but `/api/mobile/connect` answered an empty 400. The route called `connection.admit()` from a scope that injected only `connection`; Cordis rejected the nested `connection.authentication` read with `cannot get property "connection.authentication" without inject`. Existing unit fixtures and direct `HostConnectionService` tests bypassed that scoped proxy, so they stayed green while the real composition failed.

## Decision

The mobile Host entry injects `connection.authentication` alongside `connection` before registering its routes. The acceptance coverage boots the full official Web and Token composition, exchanges the launch URL for a Cookie, and exercises both the connection-information GET and the login-link POST over HTTP. A direct official-registry test also covers trusted and untrusted public origins.

## Alternatives considered

- **Catch the route failure and return a structured error**: rejected as the repair. It would improve the message but leave connection information and QR generation unavailable.
- **Restore the removed `requestRejection` API locally**: rejected. `admit` is the current host seam; the caller was missing the nested service declaration, not using the wrong method.
- **Change the upstream Connection service**: rejected. The caller-scope injection is the host's existing ownership rule and needs no upstream change.

## Consequences

The mobile route now declares every service its admission call reads. The full-composition test fails on the previous built artifact with the original 400 and passes after rebuilding, including official login-link generation; hand-built mocks alone are no longer the only admission coverage.

## Testing

`tests/client-reload.host.spec.ts` proves GET and POST through real Token Cookie authentication. `tests/host.spec.ts` covers current `Connection.admit` trust decisions. Package build and test, hygiene, and the production deploy acceptance gate are required before delivery.
