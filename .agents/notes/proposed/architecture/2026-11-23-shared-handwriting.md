# Agent Note: Shared handwriting with single-content consumers

Status: proposed

## Problem

The library needs handwritten answers without hiding the question, and the canvas needs a better full handwriting editor. Their business semantics differ: a quiz answer chooses one input form, while a canvas card is deliberately single-content after the user rejected the existing text/drawing/image block editor. The current lightweight canvas pad has fixed geometry and low stroke caps, and its mixed block UX makes creation and editing harder rather than richer. No real handwritten card files need migration.

## Proposal

Build `@khorsheed/dsh-client-ui-handwriting` as a private source-plane package, not an installable plugin or a runtime service. Consumers inline the editor and document model into their own client bundles. The kernel owns a versioned document, pressure-aware strokes, long pages, image objects, erasing, undo/redo, SVG/PNG rendering and an optional provider protocol. It does not own attachments, persistence, quizzes, grading, cards or navigation.

The provider protocol carries a request id and done/cancelled/error responses. An iOS PencilKit provider is optional; older shells and browsers use the Web editor. Native work is a provider implementation, not a second document format. The bridge accepts only same-origin, main-frame messages and grants no file or command privileges.

The library will add handwriting only to free-response questions. Keyboard remains the default, the full paper remains visible until the user chooses handwriting, and the iPad workspace keeps question and answer side by side (stacked when narrow). Per-question reviews are stored without cascading; only finishing the sitting creates the attempt and updates mastery or completion.

The canvas will use `TextContent | HandwritingContent`. Creation chooses the type on the board, at both the top action and the bottom create tile. The editor offers no type conversion. Mixed blocks, multiple drawing ids, `draw://` ordering and the old lightweight pad will be removed after the shared kernel is verified. Existing text cards and text images stay readable; there is no legacy handwriting migration.

## Alternatives considered

**One installable handwriting plugin.** Rejected because it creates runtime inter-plugin dependencies and makes either consumer fail when the companion is absent.

**Reuse the current lightweight canvas pad.** Rejected because fixed 600×400 geometry and low stroke/point caps do not fit long derivations or full handwritten documents.

**Keep mixed blocks behind a simplified UI.** Rejected because hiding their ordering, insertion and conversion semantics does not remove them. Single-content cards are a deliberate product simplification; future mixed layouts will be designed from observed scenarios rather than preserved as a hidden branch.

**Full-screen PencilKit for answering.** Rejected because the learner must see the question while writing. The workspace may fill the window, but the canvas cannot monopolize it.

## Acceptance criteria

- Document normalization, long-page handling, pressure-aware rendering, precision/whole-stroke erasing and provider correlation have tests.
- The Web editor supports per-tool color slots, pen styles, pressure, two eraser forms, undo/redo, paper settings and optional image objects.
- A consumer can persist the document and render a PNG without a plugin runtime dependency.
- Later acceptance keeps single-question review separate from final sitting settlement, and canvas creation/editing involves no type conversion.

## Risks

The first milestone implements only the kernel; PencilKit and both consumers remain future milestones. Perfect-freehand output and PencilKit strokes are not guaranteed to be visually identical. PNG is a derived artifact and must not become a second source of truth. Image movement/resizing, lasso, shape recognition, infinite canvas and mixed blocks are out of scope.
