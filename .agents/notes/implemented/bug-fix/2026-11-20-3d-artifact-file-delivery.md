# Agent Note: 3D artifacts use file delivery and fidelity-preserving authoring

Status: implemented

English | [中文](2026-11-20-3d-artifact-file-delivery.zh.md)

## Problem

The inline-card skill treated nearly every request to see or preview a result as a reason to emit `dsh-card`, while the 3D skill allowed megabytes of GLB Base64. A real generation streamed tens of thousands of output tokens and corrupted the Base64 in the final reply twice; validating the source file did not protect the hand-copied response. The 3D guidance also contradicted itself by promising zero runtime network while allowing CDN modules, naming a second CDN absent from its CSP, recommending decoder-dependent compression without a decoder delivery path, and favoring procedural geometry even when the subject required real structures.

## Decision

- `inline-html-card` is scoped to lightweight UI. Its description and body route 3D/WebGL, standalone deliverables, model/binary assets, large Base64, and sizable libraries to file delivery. A request to preview or see something no longer implies an inline card by itself.
- `3d-artifact` creates one HTML file and opens it through the available file preview. It forbids `dsh-card`, full HTML/model output in the reply, and manual copying of Base64 chunks. Build scripts generate binary payloads from paths and validate the stored artifact.
- The 3D runtime contract permits static ESM imports only from jsDelivr, matching the existing Tier1 CSP in `packages/client-ui-content-preview`. It calls this module-loading network access rather than zero-network, and requires all other data requests to remain blocked. External decoder stacks are excluded unless fully bundled and exercised.
- Fidelity takes priority over size. Scientific, anatomical, industrial, and other realistic scenes use real meshes or datasets; procedural geometry is for abstract or explicitly schematic content. Size ceilings are not targets, and measured preview results replace fixed startup-time promises.
- The [HTML skill ownership note](../architecture/2026-09-12-html-skill-ownership-and-file-preview-handshake.md) still owns registration. This note changes delivery and authoring guidance, not the package boundary recorded there or in the historical [3D registration note](../feature/2026-08-21-3d-artifact-skill-registration.md).

## Alternatives considered

- **Keep large 3D inline and tell the model to copy carefully**: rejected because source validation already succeeded while two final replies introduced independent one-character defects, and every retained response also repeated input-token cost.
- **Move every lightweight card to an ID/attachment protocol**: deferred because it adds storage, lifecycle, export, and permission work without improving the simple few-KB case enough. The file-delivery decision does not require that new protocol.
- **Keep procedural geometry as the general default**: rejected because reliability and size do not justify replacing requested real structures with generic primitives.
- **Retain generic decoder and performance recommendations**: rejected because external decoders conflict with the sandbox unless explicitly bundled, and unmeasured startup promises encourage false acceptance claims.

## Consequences

- Lightweight cards keep their existing inline protocol and sandbox; no renderer or host runtime code changes.
- New 3D work avoids the final-response copy path and presents the actual HTML file as the deliverable, including for samples and previews.
- The two skills' descriptions now carry the routing decision before their bodies are loaded. Registration tests assert that split, the single-CDN CSP, and the fidelity rules so the old broad trigger cannot silently return.
- Model-generated HTML written as a tool argument can still occupy history during creation. This change removes final-response duplication and binary copying; a future attachment-reference protocol can address the remaining creation-time history separately.
