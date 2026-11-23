# Agent Note: Shared handwriting with single-content consumers

Status: proposed

## Problem

The library needs handwritten answers without hiding the question, and the canvas needs a better full handwriting editor. Their business semantics differ: a quiz answer chooses one input form, while a canvas card is deliberately single-content after the user rejected the existing text/drawing/image block editor. The current lightweight canvas pad has fixed geometry and low stroke caps, and its mixed block UX makes creation and editing harder rather than richer. No real handwritten card files need migration.

On iPad, the product is still the Web library inside DSH Mobile's sidebar, not a separate native answering application. A native workspace and toolbar would create a second answering experience without serving that scenario.

## Proposal

Build `@khorsheed/dsh-client-ui-handwriting` as a private source-plane package, not an installable plugin or a runtime service. Consumers inline the editor and document model into their own client bundles. The kernel owns a versioned document, pressure-aware strokes, long pages, image objects, erasing, undo/redo and SVG/PNG rendering. It does not own attachments, persistence, quizzes, grading, cards or navigation.

The same Web editor runs in desktop browsers and the iPad Mobile sidebar. WebKit supplies Pointer Events from Apple Pencil; the editor reads real pen pressure and coalesced samples, while mouse or unavailable pressure uses a fixed value. Touch contacts never become strokes. There is no native provider, bridge or second toolbar. Physical-pencil latency and palm rejection require device acceptance rather than an assumption of native-equivalent behavior.

The library adds handwriting only to free-response questions through a compact keyboard/handwriting switch. Keyboard remains the default and keeps its existing whole-paper flow. Switching replaces the answer input rather than reserving two answer areas or opening a native workspace; the question stays in the same sidebar page. Unsubmitted handwriting lives as vector JSON in localStorage, never PNG base64.

Submitted handwriting first saves a PNG in the attachment store, then a durable Sitting answer under `sittings/<assessmentId>.json` with its document, attachment reference and per-question revision. The same PNG goes to the coach. `library_assess` with `question + revision` records feedback and a verdict only: no cards, mastery or completion. A new answer revision invalidates the old review. `finishSitting` verifies the Sitting is unchanged under the project lock, then calls the existing `putAttempt` cascade exactly once. Attempts retain answer snapshots and whitelisted attachment references; the active Sitting is removed after settlement.

The canvas will use `TextContent | HandwritingContent`. Creation chooses the type on the board, at both the top action and the bottom create tile. The editor offers no type conversion. Mixed blocks, multiple drawing ids, `draw://` ordering and the old lightweight pad will be removed after the shared kernel is verified. Existing text cards and text images stay readable; there is no legacy handwriting migration.

## Alternatives considered

**One installable handwriting plugin.** Rejected because it creates runtime inter-plugin dependencies and makes either consumer fail when the companion is absent.

**Reuse the current lightweight canvas pad.** Rejected because fixed 600×400 geometry and low stroke/point caps do not fit long derivations or full handwritten documents.

**Keep mixed blocks behind a simplified UI.** Rejected because hiding their ordering, insertion and conversion semantics does not remove them. Single-content cards are a deliberate product simplification; future mixed layouts will be designed from observed scenarios rather than preserved as a hidden branch.

**A native PencilKit workspace or toolbar.** Rejected after the iPad scenario was clarified as the same Web sidebar used on desktop. It would require a second toolbar and answering flow. The uncommitted native experiment, provider protocol and shell capability were removed rather than left as unused infrastructure. A future native scenario must justify its own implementation; no dormant provider is retained for it.

## Acceptance criteria

- Document normalization, long-page handling, pressure-aware rendering and precision/whole-stroke erasing have tests.
- Component tests prove that pen-typed Pointer Events store pressure in the document and that touch contacts do not create strokes.
- The Web editor supports per-tool color slots, pen styles, pressure, two eraser forms, undo/redo, paper settings and optional image objects.
- Library service tests cover stale-review rejection, no early station completion, one final Attempt, answer snapshots and whitelisted image reads. Component tests cover keyboard default, draft restoration, submission, coach feedback and revision invalidation.
- Later canvas acceptance keeps creation and editing free of type conversion.

## Risks

The shared Web kernel and library integration are implemented; the canvas consumer remains a future milestone. Physical Apple Pencil latency, palm rejection and sidebar scrolling still need device acceptance. PNG is a derived artifact and must not become a second source of truth. PencilKit, image movement/resizing, lasso, shape recognition, infinite canvas and mixed blocks are out of scope.
