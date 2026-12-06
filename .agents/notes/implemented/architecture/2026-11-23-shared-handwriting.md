# Agent Note: Shared handwriting with single-content consumers

Status: implemented

## Problem

The library needed handwritten answers without hiding the question, and the canvas needed a better full handwriting editor. Their business semantics differ: a quiz answer chooses one input form, while a canvas card is deliberately single-content after the user rejected the existing text/drawing/image block editor. The old lightweight canvas pad had fixed geometry and low stroke caps, and mixed blocks made creation and editing harder rather than richer. No real handwritten card files needed migration.

On iPad, the product is still the Web library inside DSH Mobile's sidebar, not a separate native answering application. A native workspace and toolbar would create a second answering experience without serving that scenario.

## Decision

`@khorsheed/dsh-client-ui-handwriting` is a private source-plane package, not an installable plugin or runtime service. Consumers inline the same versioned document, pressure-aware strokes, long pages, image objects, erasing, undo/redo and SVG/PNG rendering into their own clients. Attachments, persistence, quizzes, grading, cards and navigation stay with those consumers.

The same Web editor runs in desktop browsers and the iPad Mobile sidebar. WebKit supplies Pointer Events from Apple Pencil; the editor stores real pen pressure and coalesced samples, falls back to a fixed value for mouse or unavailable pressure, and never turns touch contacts into strokes. The PencilKit experiment, provider protocol and native shell capability were removed rather than left as unused infrastructure. Continuous numeric nib widths replace three tiers, with legacy labels normalized to 5 / 10 / 18. Pressure sensitivity is a 0–1 slider interpolated around the uniform 0.7 stroke and defaults to 0.30, with a 3 px default pen nib; zero disables variation and legacy booleans migrate. Existing saved preferences remain authoritative instead of being reset to new defaults. Fresh dark-theme documents use #20242b paper and #f5f5f5 default ink, with dark grid and ruled lines. Choosing dark paper for a blank document changes only the default black ink to light ink, never existing strokes. Tool selection uses a translucent theme-accent background instead of a white active fill. Clicking another tool selects it without opening settings, while clicking the active tool opens them immediately; a 450ms long press remains an alternative. Each tool or page adjustment writes immediately to localStorage and broadcasts to editors on the same page. If the browser refuses the write, new questions on the open page read the latest in-memory preferences. The next successful write persists them. Blank documents inherit the latest paper settings while existing content keeps its own. The interactive area suppresses selection and callouts, and popovers close on outside pointer down or Escape. On iOS 17.5+, the shell uses `UIPencilInteraction` to forward a versioned double-tap event only for a same-origin page whose system action is Switch Eraser or Switch to Previous Tool. The active editor toggles between eraser and its previous non-eraser tool, with mounted-editor fallback and cleanup. Older systems, older App versions and desktop browsers retain toolbar controls; this is a small native bridge, not PencilKit or a second workspace.

The library adds handwriting to fill-in and free-response questions through a compact keyboard/handwriting switch. Keyboard remains the default; typed fill-in answers keep their immediate local judgment and the whole-paper flow stays intact. Unsubmitted handwriting is vector JSON in localStorage, never PNG base64. Per-question submission only writes a durable `sittings/<assessmentId>.json` answer with its document, host-normalized PNG / JPEG / WebP attachment and revision; it never sends a conversation message automatically. An explicit per-question review sends one image, while finishing sends one contact sheet for the whole paper. A new revision invalidates old feedback. `library_assess` with `question + revision` records feedback only; whole-paper coach verdicts settle the existing Sitting once through the `putAttempt` cascade. Attempts retain answer snapshots and whitelisted attachment references, and the active Sitting is removed after settlement. The shared `useSittingSync` hook follows assessment versions over a baseline-first Remote stream, reads only the entity whose version changed, and falls back to a 3-second poll on stream failure. It shows unanswered / in-progress x of total / awaiting review / settled without reloading the course. A disconnected refresh keeps the last confirmed state, and unsubmitted local edits win over remote reconciliation. Local drafts survive a same-origin reconnect only; an origin change, site-data clear or App reinstall can hide them, while submitted answers remain durable on the host.

While at least one question is actively editing handwriting, the quiz body — never the whole application — suppresses text selection and callouts, uses `touch-action: manipulation` to disable double-tap zoom without blocking ordinary scrolling, cancels iOS gesture start/change and multi-touch moves, and clears a stale selection on activation and pen contact. Single-touch scrolling and toolbar operation remain available. Active editors are tracked per question: the guard remains while another editor is open and releases when the last one switches to keyboard, submits or unmounts.

The canvas uses `TextContent | HandwritingContent` for create/edit requests. Existing text cards keep their `text`; a new handwriting card stores the shared `handwriting` document and always has empty text, so the two never mix. Creation chooses the type at the top action and bottom create tile. Read/edit/source show a handwriting preview, the shared editor and structured JSON respectively. There is no editor-level type conversion. Type briefs are plain Markdown. `text-blocks.ts` handles only text images and filters legacy `draw://` pointers; `blocks.ts`, `raster.ts`, `client/draw.ts`, `BlockEditor`, `CardPad`, `DrawFigure`, multiple drawing ids and mixed-block behavior were deleted without a legacy handwriting migration.

## Alternatives considered

**One installable handwriting plugin.** Rejected because it creates runtime inter-plugin dependencies and makes either consumer fail when the companion is absent.

**Reuse the old lightweight canvas pad.** Rejected because fixed 600×400 geometry and low stroke/point caps do not fit long derivations or full handwritten documents.

**Keep mixed blocks behind a simplified UI.** Rejected because hiding ordering, insertion and conversion semantics would preserve the complexity. Single-content cards are the deliberate simplification; future mixed layouts must be designed from observed scenarios.

**Keep palm guards inside the shared editor only.** Rejected because a palm can land on a neighboring question, outside the editor's own selection and touch-action boundary. The active handwriting lifecycle belongs to the quiz, while stroke-level touch rejection stays shared.

**Disable zoom globally through the viewport.** Rejected because it changes reading and accessibility behavior outside handwriting and does not reliably cover iOS Safari gestures. The guard is scoped to the quiz only while an editor is active.

**A native PencilKit workspace or toolbar.** Rejected after the iPad scenario was clarified as the same Web sidebar used on desktop. It would require a second toolbar and answering flow. No dormant provider is retained for a hypothetical native future.

**Keep legacy request and mixed-block compatibility.** Rejected because the user explicitly wanted one clean implementation. Existing text and text images remain readable, but old handwriting is not migrated and mixed-block write paths are not retained.

## Consequences

One Web toolbar and one document model now serve desktop and iPad without a second native experience. The library cannot pass a station from a single reviewed question: mastery, cards and completion move only on final settlement. Revision checks stop stale coach feedback being applied to a changed answer. During handwriting, text selection and browser pinch zoom are deliberately suspended within the paper; the editor's explicit page zoom remains, and leaving editing restores native behavior.

Canvas creation and editing no longer offer block mixing or type conversion. Existing text cards and text images continue to work, while old `draw://` pointers are filtered rather than treated as a live drawing format. This intentionally gives up mixed layouts and old lightweight raster editing; any future mixed design must justify its own content model.

GoodNotes integration, PencilKit, image move/resize, lasso, shape recognition, infinite canvas and mixed blocks are out of scope. PNG remains a derived artifact, never the source of truth. Physical Apple Pencil latency, palm rejection and sidebar scrolling still require device acceptance; browser and component evidence is not presented as physical-device proof.

## Testing

- Shared handwriting: build and 31 tests green, including Pencil double-tap tool toggling, single-event handling across mounted editors, active-editor fallback and cleanup, dark-theme defaults and light ink on blank dark paper.
- Library: build and 298 tests green, covering fill/free handwriting, cross-client Sitting and overview progress sync, no automatic per-question send, one contact sheet, whole-paper settlement, host-normalized WebP attachments, stale reviews, answer snapshots and baseline-first live state.
- Pen regression coverage exercises the 3 px nib and 30% pressure defaults, plus retention across different quiz papers when browser storage reaches its quota. Palm-guard coverage checks neighboring-question selection, iOS gesture cancellation, preserved single-touch scrolling, selection clearing on pen contact, multiple active editors, release on keyboard switch or submission, and restoration on reopening.
- Canvas: build and 585 tests green, covering single-content persistence, outer text/handwriting creation, previews, source editing, text images and baseline-first shared-board updates.
- Native iOS simulator build succeeded; HostAddress has 26 checks green. Physical Pencil event delivery and gesture recognition still require device acceptance.
- Repository scripts: 414 tests green; independence, package-map, hygiene, panel and Agent Note checks green.
- Real browser acceptance covered long-press settings, 50% pressure, selection suppression and one decodable 960×648 paper image: zero File objects on per-question save and exactly one on handover. The only console error was the fixture's missing favicon. Dark-theme browser acceptance confirmed #20242b paper, #f5f5f5 default ink and a 12%-opacity theme-accent selected-tool background. Physical Apple Pencil acceptance remains open.
