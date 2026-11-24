# Agent Note: Shared handwriting with single-content consumers

Status: implemented

## Problem

The library needed handwritten answers without hiding the question, and the canvas needed a better full handwriting editor. Their business semantics differ: a quiz answer chooses one input form, while a canvas card is deliberately single-content after the user rejected the existing text/drawing/image block editor. The old lightweight canvas pad had fixed geometry and low stroke caps, and mixed blocks made creation and editing harder rather than richer. No real handwritten card files needed migration.

On iPad, the product is still the Web library inside DSH Mobile's sidebar, not a separate native answering application. A native workspace and toolbar would create a second answering experience without serving that scenario.

## Decision

`@khorsheed/dsh-client-ui-handwriting` is a private source-plane package, not an installable plugin or runtime service. Consumers inline the same versioned document, pressure-aware strokes, long pages, image objects, erasing, undo/redo and SVG/PNG rendering into their own clients. Attachments, persistence, quizzes, grading, cards and navigation stay with those consumers.

The same Web editor runs in desktop browsers and the iPad Mobile sidebar. WebKit supplies Pointer Events from Apple Pencil; the editor stores real pen pressure and coalesced samples, falls back to a fixed value for mouse or unavailable pressure, and never turns touch contacts into strokes. The PencilKit experiment, provider protocol and native shell capability were removed rather than left as unused infrastructure. Continuous numeric nib widths replace three tiers, with legacy labels normalized to 5 / 10 / 18. Tool and page preferences persist across editor instances through localStorage and a same-page event; blank documents inherit the latest paper settings while existing content keeps its own. The interactive area suppresses selection and callouts, and popovers close on outside pointer down or Escape. Apple Pencil double-tap is not exposed to Web JavaScript; supporting it requires a small UIPencilInteraction bridge in the iOS shell and an App update, not PencilKit.

The library adds handwriting to fill-in and free-response questions through a compact keyboard/handwriting switch. Keyboard remains the default; typed fill-in answers keep their immediate local judgment and the whole-paper flow stays intact. Unsubmitted handwriting is vector JSON in localStorage, never PNG base64. Submission exports a PNG preview for the conversation and saves it through the attachment service, accepting the PNG / JPEG / WebP reference that host normalization actually returns, then writes a durable `sittings/<assessmentId>.json` answer with its document, attachment reference and per-question revision. `library_assess` with `question + revision` records feedback only. A new revision invalidates the old review. `finishSitting` verifies the Sitting under the project lock, then calls the existing `putAttempt` cascade exactly once. Attempts retain answer snapshots and whitelisted attachment references; the active Sitting is removed after settlement.

The canvas uses `TextContent | HandwritingContent` for create/edit requests. Existing text cards keep their `text`; a new handwriting card stores the shared `handwriting` document and always has empty text, so the two never mix. Creation chooses the type at the top action and bottom create tile. Read/edit/source show a handwriting preview, the shared editor and structured JSON respectively. There is no editor-level type conversion. Type briefs are plain Markdown. `text-blocks.ts` handles only text images and filters legacy `draw://` pointers; `blocks.ts`, `raster.ts`, `client/draw.ts`, `BlockEditor`, `CardPad`, `DrawFigure`, multiple drawing ids and mixed-block behavior were deleted without a legacy handwriting migration.

## Alternatives considered

**One installable handwriting plugin.** Rejected because it creates runtime inter-plugin dependencies and makes either consumer fail when the companion is absent.

**Reuse the old lightweight canvas pad.** Rejected because fixed 600×400 geometry and low stroke/point caps do not fit long derivations or full handwritten documents.

**Keep mixed blocks behind a simplified UI.** Rejected because hiding ordering, insertion and conversion semantics would preserve the complexity. Single-content cards are the deliberate simplification; future mixed layouts must be designed from observed scenarios.

**A native PencilKit workspace or toolbar.** Rejected after the iPad scenario was clarified as the same Web sidebar used on desktop. It would require a second toolbar and answering flow. No dormant provider is retained for a hypothetical native future.

**Keep legacy request and mixed-block compatibility.** Rejected because the user explicitly wanted one clean implementation. Existing text and text images remain readable, but old handwriting is not migrated and mixed-block write paths are not retained.

## Consequences

One Web toolbar and one document model now serve desktop and iPad without a second native experience. The library cannot pass a station from a single reviewed question: mastery, cards and completion move only on final settlement. Revision checks stop stale coach feedback being applied to a changed answer.

Canvas creation and editing no longer offer block mixing or type conversion. Existing text cards and text images continue to work, while old `draw://` pointers are filtered rather than treated as a live drawing format. This intentionally gives up mixed layouts and old lightweight raster editing; any future mixed design must justify its own content model.

GoodNotes integration, PencilKit, image move/resize, lasso, shape recognition, infinite canvas and mixed blocks are out of scope. PNG remains a derived artifact, never the source of truth. Physical Apple Pencil latency, palm rejection and sidebar scrolling still require device acceptance; browser and component evidence is not presented as physical-device proof.

## Testing

- Shared handwriting: build and 24 tests green, including pen pressure, touch rejection, continuous nib migration, popover dismissal and cross-document preferences.
- Library: build and 264 tests green, covering fill/free handwriting, typed-fill local judgment, host-normalized WebP submission, stale reviews, one final Attempt, answer snapshots, whitelisted image reads and draft restoration.
- Canvas: build and 578 tests green, covering single-content persistence, outer text/handwriting creation, previews, source editing and text images.
- Repository scripts: 396 tests green; independence, package-map, hygiene, panel and Agent Note checks green.
- Real browser acceptance covered selection suppression, outside/Escape dismissal, a continuous 13px nib, restored page preferences, drawing and submission. The only console error was the fixture's missing favicon. Physical Apple Pencil acceptance remains open.
