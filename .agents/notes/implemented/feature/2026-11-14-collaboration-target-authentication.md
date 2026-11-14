# Agent Note: Authorize native targets from the development-machine entry

Status: implemented

## Problem

An entry-owned address registry cannot authenticate a target or make a participant into its administrator. The next development slice needs real target-issued credentials before remote page composition can replace the lab policies. Targets must not need a second collaboration installation.

## Decision

The native Plugins manager accepts an explicit target startup login URL for an entry owner's own development machine. The URL must match the saved target origin, root path and single `token` parameter. The server performs the target's ordinary browser login exchange with redirects disabled, accepts only its expected same-origin clean redirect and browser cookie, then verifies a correlated native Session-list response. A public 200 page is not proof of authentication. Login URLs and target errors never appear in the registry, returned diagnostics or browser storage. The password field is cleared when submitted.

Only the target-issued cookie, its origin and expiry are retained as an opaque grant through the entry's native credential provider under `collaboration/machine-*`. The launch token is not stored. Each operation resolves the destination from the entry registry and binds the grant to its exact origin. The authenticated Connection exact Fetch route rejects non-owners before invoking this code. The operation queue serializes entry mutations and target authentication within this plugin instance. Before removing a destination, delete its credential; a failed deletion leaves the destination recoverable. Metadata write failure after deletion may leave an address requiring authorization again. Do not run multiple entry processes against this same state directory: the metadata lock does not make the multi-store authentication sequence a distributed transaction.

The UI distinguishes authenticated access from a fully integrated workspace. It explicitly describes this as administration of one's own host, including sessions, files and settings, not a Room invitation. Disconnect deletes this entry's credential copy, without claiming to revoke other browser logins or remove remote data. An expired or rejected credential requires authorization again; a network failure preserves the stored credential for retry. The original target's authentication remains authoritative. A missing credential provider leaves native UI and registry reads available while authorization and destination removal report unavailable.

The isolated runner now also supports port 4297 (`COLLABORATION_DEV_TARGET=1`), loading only the official base and web-app bundles. Neither the target nor upstream source receives a collaboration/probe patch. Port 4296 remains the development entry. Production 3080 and retained composition demos are unchanged.

## Alternatives considered

**Use the native `/connect` API identity for everything.** The audited host successfully issues an independent owner API identity, but that cookie receives 401 on the native index. It also has a socket-owned lifecycle. It cannot alone supply the original page required by this design. Use the native browser login exchange for this owner-administration path instead; no cookie signing or synthetic owner is implemented.

**Store the startup link in the destination registry or browser preferences.** That exposes a reusable credential where names and addresses are meant to be readable. The entry credential service owns the target-issued grant separately.

**Grant the demonstration participant unrestricted remote operations.** That would erase the distinction between a shared Room member and the owner of a development machine. Neither target access policies nor participant privileges are changed here.

## Verification

Six target-access unit cases cover origin/path/query pinning, redirect refusal, restart restoration, separated secret persistence, false-positive login responses, expiration versus network failure, safe diagnostics, deletion recovery and credential origin binding. Together with the existing registry/client tests, 25 package tests pass.

The original five browser groups still pass. Four additional browser/native-host groups pass: Plugins authorization without browser secret storage; refresh with a persisted grant and native HTML from a target without the collaboration package; native Session creation plus disposable non-provider credential set/unset using that actual grant; and disconnect removing the grant without deleting target state or pretending to globally log out. The test reads only its isolated entry's credential file to verify the grant's native operations; no secret-read browser endpoint exists. A test callback initially shadowed the browser's `document` with its YAML variable; renaming that variable resolved the harness timeout, with no product workaround.

## Consequences

Target authorization is a formal implementation slice, not a complete same-window delivery. Current address navigation still opens the target's own page and does not carry the entry extension or use this stored grant for the browser. Remote native page/module/stream composition, target isolation and real-model conversation are the next integrated gate in the [development plan](../../proposed/architecture/2026-11-14-shared-project-native-journey.md#delivery-and-user-acceptance). No user acceptance invitation, production deployment or publication occurs at this stage. Root-mounted native hosts are supported for authentication; path-mounted deployments, shared-member authorization, public Relay and Desktop remain pending.
