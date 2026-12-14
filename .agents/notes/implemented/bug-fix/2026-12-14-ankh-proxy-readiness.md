# Agent Note: Keep supervised readiness local behind an HTTPS proxy

Status: implemented

## Problem

Setting WebApp publicUrl changes the printed startup address. A supervised loopback listener needs its own official entry for a real cookie exchange. The watchdog only consumes and redacts the listener's exact authority.

## Decision

Enable loopbackReadiness explicitly in a private deployment with WebApp printUrl and openBrowser disabled. After Loader settlement, a supervised process requests the listener's own entry through webserver/entry-url. Only a private, owner-only boot capture matching stdout can receive the line. The handoff keeps the local entry when a browser requests a public login link. Other deployments keep the default behavior.

## Alternatives considered

**Use the advertised URL for readiness.** That would depend on an external proxy and would not attest the supervised listener. Existing ownership, login, cookie, redaction and canary checks remain mandatory.

## Consequences

Without a matching provider or private capture there is no new startup line. An isolated CLI boot verified the local 303 exchange and authenticated 200 while the public entry stayed out of captured output. Public reachability needs a separate check.
