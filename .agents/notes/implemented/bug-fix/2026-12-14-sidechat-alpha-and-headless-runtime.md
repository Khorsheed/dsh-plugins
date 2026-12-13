# Agent Note: Pin SideChat to the accepted alpha and preserve headless runtime dependencies

Status: implemented

English | [中文](2026-12-14-sidechat-alpha-and-headless-runtime.zh.md)

## Problem

The combined acceptance instance exposed two packaging failures that unit tests and the smaller Quote fixture did not catch.

Quote's optional Sidechat peer used `^0.3.0-alpha.1`. The registry then supplied `0.3.0-rc.1` alongside the alpha Host, and the compatibility gate disabled Sidechat because its Agent and Session peers required rc.1. No Sidechat client or Remote loaded, so the community side-chat row correctly stayed hidden.

The headless `startup.js` imports `commander` directly, but `pack-dist` drops ordinary runtime dependencies unless `dsh.runtimeDependencies` keeps them. The tarball therefore omitted `commander`, and the combined profile's headless startup and runner stayed inactive.

## Decision

Pin the optional Sidechat peer to `0.3.0-alpha.1` while the client composition mirrors that alpha's contracts. Do not silently resolve a newer release with a different API and Session lifecycle. A future host upgrade must review and move the peer deliberately.

Declare `commander` in the headless manifest's `dsh.runtimeDependencies`, so `pack-dist` retains it for installation. No runtime source behavior changes are needed in either package.

## Alternatives considered

- **Force-enable the incompatible Sidechat package.** Rejected: the official compatibility gate correctly prevents mixing rc.1 Agent and Session contracts into the alpha Host.
- **Raise the host to rc.1 to make the warning disappear.** Rejected: the target is the reviewed alpha. An unreviewed baseline jump is not a packaging fix.
- **Patch only the acceptance installer with a commander symlink.** Rejected: that hides the real tarball defect instead of fixing the consumer's installation.
- **Leave the peer floating for forward compatibility.** Rejected: the adapter depends on the exact reviewed behavior. A floating optional integration is not proof of compatibility with an unseen release.

## Consequences

The combined composition resolves the same Sidechat version as the accepted Host, and the official client can load without bypassing compatibility admission. A standalone headless installation receives its direct `commander` dependency rather than relying on an unrelated package to hoist it.

The changes affect packaging and dependency resolution only. No baseline-wide merge, production deployment, npm publication, or push is implied.

## Testing

Quote's 112 tests and headless's 63 tests pass after the manifest changes. The lockfile resolves Sidechat only to `0.3.0-alpha.1`, not `0.3.0-rc.1`. `pack-dist` retains `commander` under the headless runtime dependency contract. The corrected combined instance verifies official Sidechat activation and headless startup rather than only rendering the home page.
