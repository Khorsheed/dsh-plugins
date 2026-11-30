# Agent Note: arXiv abstract pages keep the paper's abstract, not arXivLabs

Status: implemented

## Problem

An arXiv RSS subscription parsed correctly, but opening an entry showed the generic arXivLabs description instead of the paper. The `/abs/` page carries both the abstract (`#abs blockquote.abstract`) and the bibliographic/arXivLabs panel (`#labstabs`). The generic paragraph scorer preferred the panel's three paragraphs and cached them as the article. A fresh cache then hid the mistake for up to 24 hours even after the extractor was corrected.

## Decision

- **Name the abstract and reject the panel, only on arXiv `/abs/` URLs.** `#abs blockquote.abstract` is added to the named roots and `#labstabs` to the pre-scoring noise only when `baseUrl` is `arxiv.org` or `www.arxiv.org` under `/abs/`. The named root selects the actual abstract; the noise rule also prevents a short abstract from falling back to arXivLabs. Full-text `/html/` pages and other hosts keep the generic rules even if they carry the same DOM ids.
- **Expire only the known bad cache.** State normalization marks a cached body stale when its URL is an arXiv `/abs/` page and its whole visible text exactly matches the three-paragraph arXivLabs boilerplate. The existing stale-body and backfill paths then fetch it again. A paper that merely mentions arXivLabs, or the same text on another site, keeps its original expiry.
- **Pin the behavior with the real page.** The regression fixture is the complete arXiv response for `2611.35539`, captured through the reader's HTTP provider. Tests cover the real abstract, the short-abstract fallback, the same DOM on `/html/` and another host, and the exact-cache match plus its two negative controls.

## Alternatives considered

**Scoring tweaks alone.** Rejected: they would tune one page's paragraph counts without encoding the stable distinction between the paper's abstract and site furniture. The noise-only version also left the selected wrapper to chance.

**A one-off cleanup of the current state file.** Rejected: it would repair one installation while leaving every other existing cache wrong until TTL or a manual refetch. Exact-match expiry is repeatable and avoids touching valid bodies.

## Consequences

- An arXiv `/abs/` entry without an HTML version now yields the paper's abstract, not full paper text. Feed entries with an HTML version subsequently gained the [versioned HTML upgrade](2026-11-30-reader-arxiv-feed-html.md); full-text `/html/` extraction is unchanged, and papers without an HTML version retain the existing PDF limitation.
- Previously cached arXivLabs placeholders become stale on read and are replaced through the normal open/backfill fetch path. No bulk state rewrite or manual cache deletion is needed.
