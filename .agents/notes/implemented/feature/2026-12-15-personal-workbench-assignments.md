# Agent Note: Delegate an explicit desk request through Room

Status: implemented

## Problem

The [personal conversation](2026-12-15-personal-workbench-assistant.md) can discuss a project label. An existing coach has its own state and tools. An independent task needs a fresh conversation. Neither a label nor model output identifies an approved destination.

## Decision

The desk distinguishes a draft reference from a confirmed assignment. For an existing project it rechecks the provider, object, selected Session, title and visibility before submission. New work names an installed community preset other than the personal preset. The browser queues a human prompt on the personal Session and binds the choice to its request ID. A retry of unchanged text in the same form uses the same receipt.

Only the personal preset grants the optional companion. Its zero-argument tool accepts one owner assignment in the current turn, rejects ordinary or ambiguous inputs and ignores model-supplied addresses and text. It reads the exact target from the receipt and the task from the submitted message. A new task creates a Session with only the requested preset. The Session controller is resolved at execution time because it may still be starting when the preset activates.

The tool checks an exact local candidate, promotes the personal Session through Room and calls its help service. Room retains its own consent, queue, replies and durable history. The desk reads the Room state on demand, refreshing pending work while the task list is visible. A jump to the underlying conversation is explicit.

## Alternatives considered

**Send a prompt directly to the project.** That omits Room's consent and return path. The personal conversation would have to reconstruct the outcome.

**Give the model an arbitrary recipient and free-form task.** A quoted project could become a dispatch and unrelated personal history could leave the chat. The approved text and recipient must stay fixed.

## Consequences

Submission to the assistant is not a delivery receipt. The model must call the tool. First contact may ask for approval. A declined new task can leave a blank Session because its identity must exist before consent. The first handoff makes the personal Session a Room. This release has no automatic delegation of normal chat and no machine selector.

Unit tests cover receipt ownership, repeated calls, missing bindings, stale destinations, aborts and preset changes. Isolated Web checks use a scripted local model and real Room, including a new learning Session, a selected game conversation on a phone, refusal, reload and an installation without Room.
