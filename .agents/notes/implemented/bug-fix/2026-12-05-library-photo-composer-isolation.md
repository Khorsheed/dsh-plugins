# Agent Note: Isolate library photo messages from composer attachments

Status: implemented

## Problem

Library photo gestures replaced the composer's text and appended the new photo to its existing attachment ids. A staged macOS pasteboard webarchive therefore rode along with a handwritten-answer PNG even though the grading prompt needed only that image and its text. Single-question and whole-paper review shared this path; the latter looked different only because the earlier successful submission had cleared the composer.

## Decision

`sendPhoto` is asynchronous and uses `createDrafts` plus `ConversationController.sendSession`, passing only the newly created draft ids and the live Session resolved through `sessions.binding`. It does not read or mutate the composer's input facade, so existing text and attachments stay pending for the learner. The result is true only after host acceptance; refused or failed sends release the new drafts. Photo-page, single-question and whole-paper gestures all use this contract, and the message still appears in the conversation as the learner's own submission.

## Alternatives considered

**Remove existing attachments, submit, then restore them.** This mutates state the learner owns and introduces failure and restoration races around an in-flight submission. Direct delivery of the new draft ids needs no such mutation.

**Keep appending to the composer.** That preserves the accidental inclusion and also replaces any text the learner had drafted.

**Clear the composer before every plugin photo send.** This would prevent the extra attachment by discarding unrelated user work.

## Consequences

Generated photos no longer carry unrelated composer attachments, and existing composer text survives as well. The chat keeps the ordinary pending submission and durable user message rather than hiding recognition in a background model call. Missing conversation capabilities still degrade to false. `tests/send-photo.spec.ts` covers exact attachment selection, acceptance, refusal, send failure and missing capabilities; existing client tests cover all three gestures with the asynchronous contract.
