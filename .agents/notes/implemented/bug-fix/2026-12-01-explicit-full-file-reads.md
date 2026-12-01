# Agent Note: explicit complete reads for large-file preview and editing

Status: implemented

English | [中文](2026-12-01-explicit-full-file-reads.zh.md)

## Problem

File Preview rejected a 6.6 MiB HTML game at its 4 MiB automatic HTML cap. This was not a missing editor or an off-host browser: the oversized placeholder prevented editing because a partial file cannot be saved safely. Users had no way to inspect or edit a legitimate large document inside the preview.

## Decision

Keep bounded automatic reads: 512 KiB for ordinary text and 4 MiB for HTML. Add an explicit `readFull` Remote method, invoked only by the pane's “Load complete file” gesture. Complete text and HTML reads use `fullMaxReadBytes`, 16 MiB by default and configurable. A file still above that limit keeps its placeholder and directs the user to an IDE; no unbounded read is exposed.

A successful full read can be edited on the host. Save and subsequent reloads continue through the full-read path, so they neither discard the full-file baseline nor return to the small preview cap. The existing version-guarded write and conflict/overwrite choices remain mandatory. Other consumers of the shared pane are unchanged unless they supply the optional callback.

A new method avoids changing the existing `read` Remote method's parameter count and preserves its behavior for current consumers.

## Alternatives considered

**Remove the size cap.** Rejected: unbounded RPC payloads and browser DOM rendering can exhaust the host or tab.

**Raise the automatic HTML cap only.** Rejected because it moves the same problem to the next file and loads large documents without an explicit user choice.

**Edit a truncated file.** Rejected because saving it could destroy the unread suffix.

## Consequences

Large generated HTML games and documents within the configured full-read limit can be previewed, edited, and saved. Memory use remains bounded, and ordinary small-file behavior is unchanged. The extra RPC happens only on request.

## Testing

Host tests cover ordinary-cap refusal, explicit full reads, the full-read ceiling, and saving beyond the ordinary HTML cap. Browser tests cover the gesture, a file still above the ceiling, the new Remote methods, and the complete load → edit → save → full reload chain. Dictionary tests cover every consumer of the shared pane. A real Web composition additionally opens a roughly 6.6 MiB HTML product in Chromium, loads it fully, edits and saves it, and verifies both the on-disk content and the rendered source.
