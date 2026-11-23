# Agent Note: Count native DSH and search member working directories

Status: implemented

## Problem

The members usage breakdown omitted the native DSH main agent and hid its separate statistics whenever an external CLI coordinated the room. The invite dialog also buried the working-directory override under Advanced, listed every hidden directory, and offered no way to find a saved Workspace or filter a large directory. Users had to remember and type complete host paths even though the host already exposes Workspace and directory data.

## Decision

The members chip now includes a native DSH row derived from the room session's existing `sessionStats` and `tokenUsage` projections. Its model comes from the same `RoomModelDirectory.current` selection used by the official main-agent picker, and its occupancy comes from `contextPressure` with the provider-reported pressure or projected next-request figure and route capacity. CLI rows continue to use execution readings. Native execution records are not added a second time, and `membersOnly` hides only the separate room summary when an external coordinator is active, never the native member row. A native coordinator also keeps the occupancy meter at the composer footer.

The working-directory field stays in the main invite/edit form. The directory dialog offers saved Workspaces with title/path-fragment search and a browse view. Browsing hides hidden entries by default, provides a show-hidden toggle, and filters the current level; a dot-led filter reveals matching hidden entries without requiring the toggle. Manual paths remain a fallback, and a missing Workspace service removes only the saved-Workspace view.

The implementation consumes the host's public Workspace snapshot and directory-listing APIs. It neither imports the host's internal directory component nor creates a Workspace merely because a member needs a path. Host 0.2.2-rc.5 supports these APIs without raising the package's minimum host version.

## Alternatives considered

**Keeping native DSH only in the separate session summary.** That still loses native spend from the member total under an external coordinator. Reusing the existing projections includes it without introducing another usage store.

**Importing the host directory browser or adopting `workspace.picker` wholesale.** The browser is not a public component API, and the Factory adopts a picked path as a Workspace before reporting it. The first-stage requirement is path selection, so the public data APIs provide the needed behavior without that side effect.

**Recursive filesystem search, `/cwd`, and changing a bound member's directory.** Recursive search is outside this stage's bounded current-level filter. Slash/natural-language shortcuts and deriving a new session in another directory remain deferred; resume-cwd invariants are unchanged.

## Consequences

Native and CLI spend now sum to one member total in either coordinator configuration. Users can select a known Workspace by a title or path fragment and browse without typing a full path. Hidden-entry filtering is client-side and bounded by the host's current-level listing; truncated listings retain their warning. Older compositions without Workspace data keep directory browsing and manual path entry.

Room's 64 test files and 753 tests cover the new native-total, model/context and directory flows alongside the existing suite. Second-stage session derivation and third-stage invite shortcuts were intentionally not changed.
