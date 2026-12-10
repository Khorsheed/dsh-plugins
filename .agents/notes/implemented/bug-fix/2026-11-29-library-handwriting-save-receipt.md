# Agent Note: Confirm a handwritten answer with a small receipt

Status: implemented

## Problem

The host recorded individual answers even when an iPad still said Submitting. The old write response included the complete sitting and the changed answer. The client could wait indefinitely for a reply after a successful write, and reopening a local draft could mask an identical saved answer.

## Decision

The Library client uses a small receipt containing the revision and save time. The host delegates to the existing sitting write. A submission can also confirm through sitting sync when the saved document matches the attempted document and the local draft still refers to that submission. After a missing receipt, the client reads the sitting with a separate four-second budget. A manual retry checks a pending submission before sending another. When reopening a paper, an intact restored draft matching the saved handwriting can accept that saved revision. Later edits retain their local precedence.

The generated getSitting contract declares the optional caller signal used by confirmation. Ordinary opening and background sync call the method with the request alone.

The chapter overview keeps the current paper openable while its saved progress is unknown. An initial slow or failed read shows that progress is syncing. Only a confirmed empty sitting shows an unanswered paper.

The paper restores the host answer over a blank local canvas or whitespace-only text. Opening the handwriting editor can persist a blank canvas for its mode and paper settings. Only a draft with text, strokes, or images is restored as a local edit. During the open page, handwriting takes local precedence once a stroke or image exists, or when the learner explicitly reopens an answer for editing.

Once an answer is restored, its saved input type controls the question display. A text answer is visible even when the other device had opened handwriting mode with an empty canvas.

The assessment stream sends the current versions after each reconnect. The client compares them with the last successfully loaded sitting and attempt versions, reading each entity only when its version changes. Closing the view disposes its supervised stream even while waiting for a frame.

The open paper delays background answer reads and application of the returned data until the pen has paused for 400 ms. Loading a paper initially and explicitly submitting an answer use their existing request paths. A changed sitting can carry megabytes of ink, and merging or painting it can interrupt an active stroke.

The host accepts up to eight million JSON characters per handwritten answer. A page of several hundred strokes can exceed the previous two-million-character limit because the document stores each sample’s coordinates and pressure. The larger limit also applies when reading sittings and attempts. Dense answers written under the new limit require a host build that recognizes it when reopening them.

## Alternatives considered

**Keep the whole sitting in the acknowledgement.** This repeats increasingly large documents and still requires a separate recovery path when the host writes successfully but the reply is interrupted. The existing read path can restore prior answers.

## Consequences

The client can recover an acknowledged-by-content submission on the open page. A failed confirmation leaves the local draft available. Regression coverage exercises lost replies with live sync and explicit confirmation, a later edit with an older saved version, final handover after recovery, and a full paper with an empty local draft obscuring one of its saved answers.
