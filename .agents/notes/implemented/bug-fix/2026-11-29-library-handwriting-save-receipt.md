# Agent Note: Confirm a handwritten answer with a small receipt

Status: implemented

## Problem

The host recorded individual answers even when an iPad still said Submitting. The old write response included the complete sitting and the changed answer. The client could wait indefinitely for a reply after a successful write, and reopening a local draft could mask an identical saved answer.

## Decision

The Library client uses a small receipt containing the revision and save time. The host delegates to the existing sitting write. The submitting UI uses the document it holds and releases its busy state when the save deadline expires. When reopening a paper, an intact restored draft matching the saved handwriting can accept that saved revision. Later edits retain their local precedence.

## Alternatives considered

**Keep the whole sitting in the acknowledgement.** This repeats increasingly large documents and still requires a separate recovery path when the host writes successfully but the reply is interrupted. The existing read path can restore prior answers.

## Consequences

The older write endpoint and durable format remain available. Saved answers can reappear after reopening without submitting again. The client regression covers a withheld receipt, draft preservation and final handover after recovery.
