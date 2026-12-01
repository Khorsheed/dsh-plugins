# Agent Note: Write game desk events as official plugin records

Status: implemented

## Problem

After the host 0.2.3-alpha.3 migration, game desk opens and writes still called `Session.append()` with the bare custom types `room/desk-opened` and `room/desk-wrote`. Room's own facts had moved to ignorable plugin records, but the game writer had not. A single game open therefore made the whole room history unreadable: the strict host reader encountered an unknown, required event and refused to reconstruct the session.

## Decision

- `announceDeskOpen` and `announceDeskWrite` use `appendPluginRecord()` with `plugin:room/desk-opened` and `plugin:room/desk-wrote`. Their established room payload, including the game owner and run id, is unchanged; the persisted records carry `ignorable: true` and stay outside the model surface.
- The game client accepts both the legacy bare events and the official records. A `plugin:` record must carry `ignorable: true`; an unmarked lookalike is not claimed. Rows, member-card attachments and navigation all use the same reader.
- Existing v4 logs use the repository's explicit offline migration, which preserves their frames, sequence numbers, timestamps and payloads and reopens the result through the real host reader. The source fix performs no startup rewrite.
- Game declares only the host Session API. It does not import Room or add an inter-plugin dependency.

## Alternatives considered

- **Keep bare room events because Room owns their payload vocabulary.** The alpha.3 persistence reader validates the event envelope independently of that business ownership, so the old write path recreates the outage on every new desk event.
- **Add only `ignorable: true` to the old bare events.** This would make a one-off log readable but perpetuates a second encoding outside the official plugin-record namespace and its readers.
- **Import Room's append helper.** That would couple independently installable plugins. The official Session helper already provides the required boundary without a Room dependency.

## Consequences

New game desk activity no longer makes its room unreadable by a strict host, and migrated records retain their existing presentation and navigation. Historical data still requires an explicit, stopped-writer migration; installing the fix alone does not alter user logs. The change is limited to the game writer implicated by this incident.

## Testing

The host desk tests run against real Session objects and pin the official record names and `ignorable: true` envelope for both opens and writes. Client tests cover legacy events, valid plugin records and rejection of an unmarked plugin-record lookalike. The existing offline migrator tests cover compressed v4 logs and independent host-reader acceptance.
