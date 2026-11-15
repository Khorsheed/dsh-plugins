# Agent Note: Make the participant acceptance entry match ordinary browser use

Status: implemented

## Problem

The protocol acceptance passed by navigating directly to the owner's launch URL and addressing `@Builder`. The delivered local HTML link instead crossed from a file origin into a Strict-cookie login redirect and showed 401. Ordinary Room messages selected the unconfigured native DSH coordinator. The generated local-agent home was also too deep for a macOS Unix socket, silently disabling the member coordination channel.

## Decision

The development runner serves the private acceptance document from a loopback HTTP page behind a random capability path. The local file links to that document; owner authentication still uses the host's normal launch URL and cookie. No fixed public route exposes owner credentials, and no authentication rule is relaxed.

The fixture selects its configured Kimi member through Room's existing coordinator handoff. A short repository-owned symlink points to the same private local-agent home so its socket fits the platform limit. Startup refuses to announce readiness when diagnostics or coordinator preparation fail. `--official --resume` preserves the existing project, Sessions and official share state while reattaching diagnostics; it does not reseed files or invite another member.

The browser regression follows the delivered file entry using two fresh cookie stores, reloads the owner page, and sends ordinary unaddressed messages as Alice and Bob. It checks completed real Kimi turns, shared replies, the same child identity, author attribution and unchanged project files.

## Alternatives considered

**Tell users to paste the launch URL or always type `@Builder`.** That preserves the gap between automated verification and the delivered interaction, and leaves ordinary sending broken.

**Relax the host cookie policy or give participants owner credentials.** Neither is needed for this fixture; both change authorization to hide an entry problem.

**Add DSH model credentials to make the fixture pass.** Only Kimi is configured for this acceptance. Room already supports an external coordinator, so the fixture should use it explicitly.

## Consequences

This repairs the local participation fixture without changing production Room routing or upstream authentication. Its identities are still simulated. Opening standalone official shares does not complete the intended journey from each participant's own collaboration-enabled instance. The [entry-owned participant journey](../feature/2026-11-15-participant-entry-journey.md) now covers that gate locally while preserving selected-share authority. Production account handoff remains unavailable.
