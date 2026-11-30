# Agent Note: arXiv RSS entries fetch their versioned HTML text

Status: implemented

## Problem

The [single-link ingest decision](../../implemented/feature/2026-09-20-reader-link-ingest.md) upgrades pasted `/abs/` and `/pdf/` links to arXiv's LaTeXML HTML, but its feed counterpart was deliberately deferred. Consequently RSS entries still fetched `/abs/` and displayed only an abstract even when a full HTML paper existed. The RSS `<link>` is unversioned while its `<guid>` carries the exact version (`oai:arXiv.org:2611.35423v1`). Simply storing the upgraded URL also breaks the next `getEntryBody` call, which asks by the RSS URL; storing only the RSS URL loses the correct base for relative resources and leaves no safe way to migrate old summaries once.

## Decision

- **Reuse the single-link policy with the feed version.** `fetchEntryBody` passes the stable entry id's guid to `arxivHtmlUrl`. An OAI guid or arXiv URL guid supplies the version only when its unversioned id matches the entry link; a malformed or different-paper guid cannot redirect the fetch. The versioned `/html/` page is tried first. Only a bare 404 falls back to `arxivAbsUrl` for the SAME version; an input already at `/html/` is fetched directly and never downgraded, even on 404. Other refusals and transport failures remain failures rather than being hidden behind another page.
- **Separate cache identity from document identity.** `entryUrl` is the RSS/saved-link URL used by `getEntryBody`; `url` remains the actual fetched document URL used for extraction and relative resources. Both travel through `fetchEntryBody`, the persisted raw record and `getRawBody`. `ReaderEntryBody` keeps the entry URL in `url` and records the actual document in `fetchedUrl`. The direct, raw-sweep and rendered-capture store paths all preserve the pair.
- **Version the cache independently of its source URL.** The host writes `cacheVersion: 2` on every new body, including feed-provided content that has no meaningful `fetchedUrl`. An arXiv `/abs/` cached body without that field is stale on read, so legacy abstracts enter the normal open/backfill path and remain stale until a current body is written (the existing failure backoff still applies). New HTML, ABS-fallback and feed-provided bodies all carry the current cache version and remain fresh; `fetchedUrl` stays a document fact, not a migration flag.
- **Accept the transfer cost explicitly.** The earlier deferral was based on avoiding multi-hundred-KB HTML downloads from automatic backfill. The user now explicitly requires full text for RSS entries. Existing entry limits, two-worker backfill and body caps remain the guards rather than silently serving only abstracts.

## Alternatives considered

**Always use the unversioned `/html/<id>` address.** Rejected: the unversioned and `v1` responses currently match for `2611.35423`, but the unversioned address may name a later version tomorrow. The feed's guid is the publisher's version declaration. A guid for another paper is ignored.

**Keep one URL throughout.** Rejected: using only the fetched HTML URL makes every later cache lookup miss, while using only the entry URL resolves relative figures against the wrong document.

**Expire every arXiv `/abs/` body on every read, or infer the cache version from `fetchedUrl`.** Rejected: a paper without an HTML version would be fetched again forever, and feed-provided content has no document fetch URL to infer from. A host-owned `cacheVersion` covers every storage path. Legacy entries stay stale only until a current write succeeds, not forever after a failed attempt.

## Consequences

- RSS entries with an HTML version show the paper, not just its abstract. Entries without one retain the corrected abstract extraction and existing PDF limitation.
- Returning to an upgraded entry uses the cached full text rather than fetching again, including file-backed bodies over 256 KiB. A stored raw payload interrupted before extraction preserves the same URL pair, while a legacy raw record without `entryUrl` falls back to the entry link.
- HTML downloads are materially larger than abstract pages (measured `2611.35423v1`: 243,796 raw characters and 120,326 extracted characters versus 1,782 for the abstract). This is now an intentional cost of reading full papers through feeds.

## Testing

- Pure guid/version matching, including different-paper and malformed-guid rejection.
- Host fetch: versioned HTML first, same-version 404 fallback, existing `/html/` fetched directly even on 404, 403 without fallback, raw-payload URL preservation, and subsequent inline and file-backed cache hits by the RSS URL.
- Browser raw sweep: entry URL and fetched document URL both reach `storeEntryBody`; a legacy raw record falls back to the entry link, and existing rendered-capture tests stay green.
- State normalization: consecutive reads leave legacy `/abs/` stale until replacement, while `/html/`, new `/abs/` fallback and feed-provided bodies keep their expiry and current `cacheVersion`.
- Real-network end to end on `2611.35423v1`: HTML fetched, Introduction extracted, then the same full text read twice through the unversioned RSS `/abs/` identity.
