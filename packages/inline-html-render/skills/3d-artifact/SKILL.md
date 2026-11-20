---
name: 3d-artifact
description: Generate a sandbox-runnable interactive 3D / digital-twin standalone HTML file and open it in the available file preview. Load for 3D visualization, simulation, digital twins, WebGL scenes, and real 3D models. Do not use a ```dsh-card fence or paste HTML, GLB, or Base64 into the assistant reply; build the file with tools and keep the reply to a short preview link or path.
---

# 3d-artifact — generating sandbox-runnable interactive 3D / digital-twin HTML

## When to load

Load this skill when the task asks for **3D content as a standalone HTML artifact** — visualizations, simulations, digital twins, WebGL scenes, or real 3D models (three.js, etc.) — that must run inside a sandboxed file-preview iframe under a strict CSP.

## Delivery — HTML file, not an inline card

1. **Create one standalone `.html` file in the workspace with tools.** It is the deliverable even when the user asks only for a sample, draft, or quick preview.
2. **Open that file through the available session-artifact / file-preview flow.** Finish with a short description and the supported preview link, path, or navigation line. Do not paste the HTML document, model bytes, or Base64 into the assistant reply.
3. **Do not use a ` ```dsh-card ```` fence for this skill.** A request to "see it", "preview it", or "show me" does not change the delivery route. If no preview surface is available, provide the file path; never fall back to streaming a large artifact through chat.
4. **Assemble binary data programmatically.** Generate, convert, compress, and Base64-encode model files in build scripts from their paths. Never print model/Base64 output for the model to copy, never copy chunks between tool results and the reply, and validate the stored file rather than a hand-copied variant.

## Fidelity before size

- Preserve the requested structures, shapes, proportions, relative positions, and motion. Size and performance optimizations must not change the subject being presented.
- For scientific, anatomical, industrial, or other realistic content, use an appropriate real mesh or dataset. Do not replace requested real structures with spheres, tubes, generic primitives, or invented approximations for reliability or size.
- Use procedural geometry for abstract visuals or explicitly schematic explanations. Label every approximation or signal path as schematic; never present it as anatomically or physically exact.
- The size limits below are ceilings, not targets. Reduce mesh detail only when the requested features remain intact and verify the result visually.

## Runtime contract

1. **One HTML artifact.** Keep application JS/CSS inline and images as `data:` URIs. No external stylesheets or fonts.
2. **No runtime data requests.** No `fetch` / XHR / WebSocket / EventSource, and never `loader.load(url)`. The only permitted network traffic is initial static ESM library loading from `https://cdn.jsdelivr.net` through an inline `<script type="importmap">`. Do not call this mode offline or zero-network; if offline use is required, bundle every dependency into the file with build tools and remove CDN imports.
3. **Inline model bytes in the HTML file.** Models MUST be GLB Base64 decoded by hand: `atob` → `Uint8Array` → `GLTFLoader.parse(arrayBuffer, ...)`. Generate that Base64 with a script, not in the assistant reply.
   - **Never** embed a `.gltf` JSON whose buffer uses a `data:...` URI. three.js's GLTFLoader resolves `data:` URIs through `fetch`, which the sandbox CSP (`connect-src 'none'`) blocks — verified against three r152.
   - Do not use models that require external decoder, transcoder, WASM, or worker downloads unless every required resource is bundled and the actual parse path passes in the sandbox. Prefer ordinary GLB mesh buffers and inline textures over introducing a decoder stack.
4. **Use only the CDN allowed by the CSP**: `https://cdn.jsdelivr.net`. Use pinned ESM URLs and never derive a resource URL from user/data input at runtime.
5. **Embed this Tier1 CSP meta tag** in `<head>`:

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'; upgrade-insecure-requests; block-all-mixed-content">
```

6. **Size and performance.** GLB ≤ 6 MB raw (≈8 MB Base64); total page ≤ 16 MB. Base64 inflates ×4/3. Cap `renderer.setPixelRatio` (≤2), prefer `InstancedMesh` for repeated objects, defer heavy DOM, and merge small geometries where that does not lose required detail. Measure actual load and interaction performance in the preview instead of promising a fixed startup time.

## Recommended stack

Use three.js ESM + OrbitControls through the importmap pattern:

```html
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.152.2/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.152.2/examples/jsm/"}}</script>
```

For this version, use `renderer.outputColorSpace = THREE.SRGBColorSpace`; do not copy older `renderer.outputEncoding` examples without checking the API.

## Acceptance before delivery

- [ ] The final `.html` file — not a separately copied variant — opens in the actual sandboxed file preview with scripts enabled and no console errors.
- [ ] The real model finishes parsing and rendering; camera, controls, labels, animation, and requested interactions are exercised.
- [ ] Requested real structures and their proportions/relative positions are preserved; every schematic approximation is labeled.
- [ ] Application code makes no `fetch` / XHR / WebSocket / `loader.load(url)` call, and the running page issues no request beyond the pinned jsDelivr modules or an explicitly bundled decoder path.
- [ ] Any model is GLB Base64 decoded via `atob` → `parse(arrayBuffer)`; all Base64 was generated programmatically in the file.
- [ ] The only external resource URLs are pinned jsDelivr ESM imports in the importmap, and the Tier1 CSP above is present.
- [ ] Page + inline assets ≤ 16 MB, and measured preview performance is reported honestly.
- [ ] The reply contains only a short summary and preview navigation/path — no `dsh-card`, full HTML, model bytes, or Base64.

## Authoring tips

- Match lighting and composition to the subject. For scientific or anatomical content, prioritize neutral lighting, readable labels, and structural clarity over cinematic effects.
- ACES filmic tone mapping + sRGB output can improve realistic rendering; check that materials and colors remain distinguishable.
- For outdoor / digital-twin scenes, layered composition (hero object, midground, background, atmosphere) can add depth. Use warm directional light only when it suits the requested scene.
- Add DOM overlays and in-scene markers only when they clarify the content; avoid covering or replacing the model itself.
