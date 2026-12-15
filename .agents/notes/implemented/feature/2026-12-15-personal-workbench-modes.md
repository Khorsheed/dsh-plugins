# Agent Note: Writing, video, development and shared views on the personal desk

Status: implemented

## Problem

The project picker already serves Library and Game. Other installed panels own their editors, navigation state and visibility. Room even needs a log inspection to identify a cold conversation.

## Decision

Register optional adapters for existing Web services with the same registry. Resolve writing and video bindings in their respective modes. Group development sessions by workspace and working directory, and asset sessions by ledger. Revalidate before navigation. Canvas restores its saved position and Video opens a specific project and tab.

Load Room only on an explicit visit and check sixteen matching conversations per page. Open the evaluation lab and connection manager directly. Do not read financial records, promote conversations or request model work to populate the desk.

A switch may replace an untouched automatic reference in the same composer. Protect user edits and attachments.

## Alternatives considered

**Reimplement editors inside the desk.** That would duplicate draft and permission handling. The host can already open each original panel.

## Consequences

Optional entries leave with their services. Unknown modes can still contribute a provider. The adapters use bounded concurrent lookups on hosts with individual binding reads. Search Rooms by chat title. The connection manager does not delegate work across machines.
