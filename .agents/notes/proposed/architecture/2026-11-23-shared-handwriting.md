# Agent Note: Shared handwriting with single-content consumers

Status: proposed

## Problem

The library needs handwritten answers without hiding the question, and the canvas needs a better full handwriting editor. Their business semantics differ: a quiz answer chooses one input form, while a canvas card is deliberately single-content after the user rejected the existing text/drawing/image block editor. The current lightweight canvas pad has fixed geometry and low stroke caps, and its mixed block UX makes creation and editing harder rather than richer. No real handwritten card files need migration.

On iPad, the product is still the Web library inside DSH Mobile's sidebar, not a separate native answering application. A native workspace and toolbar would create a second answering experience without serving that scenario.

## Proposal

Build `@khorsheed/dsh-client-ui-handwriting` as a private source-plane package, not an installable plugin or a runtime service. Consumers inline the editor and document model into their own client bundles. The kernel owns a versioned document, pressure-aware strokes, long pages, image objects, erasing, undo/redo and SVG/PNG rendering. It does not own attachments, persistence, quizzes, grading, cards or navigation.

The same Web editor runs in desktop browsers and the iPad Mobile sidebar. WebKit supplies Pointer Events from Apple Pencil; the editor reads real pen pressure and coalesced samples, while mouse or unavailable pressure uses a fixed value. Touch contacts never become strokes. There is no native provider, bridge or second toolbar. Physical-pencil latency and palm rejection require device acceptance rather than an assumption of native-equivalent behavior.

The library will add handwriting only to free-response questions through a compact keyboard/handwriting switch. Keyboard remains the default and non-handwritten questions keep their existing interactions. Switching replaces the answer input rather than reserving two answer areas or opening a native workspace; the question stays in the same sidebar page. Per-question reviews are stored without cascading, and only finishing the sitting creates the attempt and updates mastery or completion.

The canvas will use `TextContent | HandwritingContent`. Creation chooses the type on the board, at both the top action and the bottom create tile. The editor offers no type conversion. Mixed blocks, multiple drawing ids, `draw://` ordering and the old lightweight pad will be removed after the shared kernel is verified. Existing text cards and text images stay readable; there is no legacy handwriting migration.

## Alternatives considered

**One installable handwriting plugin.** Rejected because it creates runtime inter-plugin dependencies and makes either consumer fail when the companion is absent.

**Reuse the current lightweight canvas pad.** Rejected because fixed 600×400 geometry and low stroke/point caps do not fit long derivations or full handwritten documents.

**Keep mixed blocks behind a simplified UI.** Rejected because hiding their ordering, insertion and conversion semantics does not remove them. Single-content cards are a deliberate product simplification; future mixed layouts will be designed from observed scenarios rather than preserved as a hidden branch.

**A native PencilKit workspace or toolbar.** Rejected after the iPad scenario was clarified as the same Web sidebar used on desktop. It would require a second toolbar and answering flow. The uncommitted native experiment, provider protocol and shell capability were removed rather than left as unused infrastructure. A future native scenario must justify its own implementation; no dormant provider is retained for it.

## Acceptance criteria

- Document normalization, long-page handling, pressure-aware rendering and precision/whole-stroke erasing have tests.
- Component tests prove that real pen Pointer Events store pressure in the document and that touch contacts do not create strokes.
- The Web editor supports per-tool color slots, pen styles, pressure, two eraser forms, undo/redo, paper settings and optional image objects.
- A consumer can persist the document and render a PNG without a plugin runtime dependency.
- Later acceptance keeps single-question review separate from final sitting settlement, and canvas creation/editing involves no type conversion.

## Risks

The shared Web kernel is implemented; both consumers remain future milestones. Physical Apple Pencil latency, palm rejection and sidebar scrolling still need device acceptance. PNG is a derived artifact and must not become a second source of truth. PencilKit, image movement/resizing, lasso, shape recognition, infinite canvas and mixed blocks are out of scope.
