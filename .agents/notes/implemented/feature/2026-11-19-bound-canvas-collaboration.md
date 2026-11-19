# Agent Note: Share the text cards bound to a session

Status: implemented

## Problem

A deployment owns its canvases. Listing all boards in an invited conversation would disclose independent projects. A shared workspace already has a membership workflow and an ordinary session can point at one canvas.

## Decision

Members open the native Canvas tab in a directly granted session or a session registered in a granted workspace. Conversation read and the explicit canvas read permission expose the title and kept text cards on the session's durable binding. A separate edit permission allows replacing card text through the existing store and session file policy. The write names the board the editor saw and compares the original text inside each version-guarded mutation attempt.

## Alternatives considered

**Expose the existing canvas catalogue.** It is deployment-wide and includes personal boards. **Use the last board the owner viewed.** Browsing would silently change the board shared with other people. The explicit binding already gives the owner control over that choice.

## Consequences

Changing the binding changes the board that members see. Polling refreshes edits and removes an unavailable board. Members can open an existing workspace invitation. The member projection omits attachments, manuscript files, archived cards, source metadata and board administration. Concurrent edits to one card require the later editor to review its current text.

The member adapter supplies the same Canvas tab, card grid, detail page and Markdown editor used on the owner host. Operations and tabs are selected from the member's grant. Browser acceptance creates a new card on the owner and reads the member's edit back from that store.
