/**
 * The pure host-half logic: the daily-refresh clock, the payload classifier,
 * the URL policy, the state normalizer, and the ref formatting.
 *
 * None of these need a context, a filesystem or a network, which is exactly why
 * they live outside the service: the parts of the host half that decide
 * *behaviour* are testable without booting anything.
 */
import { describe, expect, it } from 'vitest'
import { classifyFetchFailure, classifyPayload, crossOriginRetarget, inspectPreview, MIN_PREVIEW_TEXT_CHARS, normalizeUrl } from '../src/service.ts'
import { arxivAbsUrl, arxivHtmlUrl, arxivLink } from '../src/arxiv.ts'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReaderStore, ReaderStoreError, boundAnnotations, boundPayloads, emptyStateDoc, normalizeStateDoc, serializeStateDoc } from '../src/store.ts'
import { delayUntilNext, isCatchUpDue, nextOccurrence, parseTimeOfDay, previousOccurrence } from '../src/schedule.ts'
import { formatReaderRef, mergedDraft, provenanceOf, relativeWhen, absoluteDate } from '../src/client/quote.ts'
import { isCookieHandshake, MAX_BODY_CHARS_PER_SOURCE, TRANSLATION_STORAGE_VERSION } from '../src/types.ts'

describe('schedule', () => {
  it('parses HH:MM and falls back on anything unusable', () => {
    expect(parseTimeOfDay('07:05', '10:00')).toEqual({ hour: 7, minute: 5 })
    expect(parseTimeOfDay('7:5', '10:00')).toEqual({ hour: 10, minute: 0 })
    expect(parseTimeOfDay('25:00', '10:00')).toEqual({ hour: 10, minute: 0 })
    expect(parseTimeOfDay(undefined, '09:30')).toEqual({ hour: 9, minute: 30 })
    expect(parseTimeOfDay(undefined, undefined as unknown as string)).toEqual({ hour: 10, minute: 0 })
  })

  it('gives the next occurrence later today, else tomorrow', () => {
    const morning = new Date(2026, 8, 17, 8, 0, 0)
    expect(nextOccurrence(morning, '10:00').getDate()).toBe(17)
    expect(nextOccurrence(morning, '10:00').getHours()).toBe(10)
    const evening = new Date(2026, 8, 17, 22, 0, 0)
    expect(nextOccurrence(evening, '10:00').getDate()).toBe(18)
  })

  it('walks across a month end through the local calendar', () => {
    const lastDay = new Date(2026, 8, 30, 23, 0, 0)
    expect(nextOccurrence(lastDay, '10:00').getMonth()).toBe(9)
    expect(nextOccurrence(lastDay, '10:00').getDate()).toBe(1)
  })

  it('gives the most recent occurrence for the catch-up comparison', () => {
    const morning = new Date(2026, 8, 17, 8, 0, 0)
    expect(previousOccurrence(morning, '10:00').getDate()).toBe(16)
    const evening = new Date(2026, 8, 17, 22, 0, 0)
    expect(previousOccurrence(evening, '10:00').getDate()).toBe(17)
  })

  it('catches up only when a slot was missed, and never on a first boot', () => {
    const now = new Date(2026, 8, 17, 22, 0, 0)
    // Never refreshed: the first run belongs to the next slot or a user action.
    expect(isCatchUpDue(undefined, now, '10:00', true)).toBe(false)
    // Ran yesterday before today's slot: today's slot is due.
    expect(isCatchUpDue(new Date(2026, 8, 16, 10, 0, 0), now, '10:00', true)).toBe(true)
    // Already ran after today's slot.
    expect(isCatchUpDue(new Date(2026, 8, 17, 10, 0, 0), now, '10:00', true)).toBe(false)
    // Disabled schedules never catch up.
    expect(isCatchUpDue(new Date(2026, 8, 16, 10, 0, 0), now, '10:00', false)).toBe(false)
  })

  it('caps the timer delay for far-future slots', () => {
    const now = new Date(2026, 8, 17, 9, 59, 0)
    expect(delayUntilNext(now, '10:00')).toBe(60_000)
  })
})

describe('classifyPayload', () => {
  it('recognises the feed documents feeds actually serve', () => {
    expect(classifyPayload('<rss version="2.0"><channel/></rss>')).toBe('feed')
    expect(classifyPayload('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"/>')).toBe('feed')
    expect(classifyPayload('<rdf:RDF xmlns:rdf="x"><channel/></rdf:RDF>')).toBe('feed')
    expect(classifyPayload('\n  <?xml version="1.0"?>\n<rss><channel/></rss>')).toBe('feed')
  })

  it('treats anything else as a page', () => {
    expect(classifyPayload('<!doctype html><html><body>hi</body></html>')).toBe('page')
    expect(classifyPayload('{"json":true}')).toBe('page')
    expect(classifyPayload('')).toBe('page')
  })
})

describe('normalizeUrl', () => {
  it('accepts http(s) with a host', () => {
    expect(normalizeUrl(' https://example.com/feed.xml ')).toBe('https://example.com/feed.xml')
    expect(normalizeUrl('http://example.com')).toBe('http://example.com/')
  })

  it('refuses other schemes and credentialed URLs', () => {
    expect(normalizeUrl('javascript:alert(1)')).toBeUndefined()
    expect(normalizeUrl('file:///etc/passwd')).toBeUndefined()
    expect(normalizeUrl('https://user:pw@example.com/feed')).toBeUndefined()
    expect(normalizeUrl('not a url')).toBeUndefined()
    expect(normalizeUrl('')).toBeUndefined()
  })
})

describe('state document', () => {
  it('round-trips through serialization', () => {
    const doc = emptyStateDoc()
    expect(normalizeStateDoc(JSON.parse(serializeStateDoc(doc)))).toEqual(doc)
    expect(serializeStateDoc(doc).endsWith('\n')).toBe(true)
  })

  it('walks a link saved as a challenge landing back to the article it guards', () => {
    const landing = 'https://mp.weixin.qq.com/mp/wappoc_appmsgcaptcha?poc_token=T&target_url=https%3A%2F%2Fmp.weixin.qq.com%2Fs%2FU5zH'
    const doc = normalizeStateDoc({
      version: 1,
      sources: [
        { id: 'w', url: landing, kind: 'link', label: 'mp.weixin.qq.com/wappoc_appmsgcaptcha', addedAt: '2026-09-24T00:00:00.000Z' },
        { id: 'named', url: landing, kind: 'link', label: '我起的名字', addedAt: '2026-09-24T00:00:00.000Z' },
        { id: 'feed', url: landing, kind: 'rss', addedAt: '2026-09-24T00:00:00.000Z' },
      ],
    })
    expect(doc.sources[0]).toMatchObject({ url: 'https://mp.weixin.qq.com/s/U5zH', label: 'mp.weixin.qq.com/U5zH' })
    // A label the reader chose survives; only the URL-derived default follows the URL.
    expect(doc.sources[1]).toMatchObject({ url: 'https://mp.weixin.qq.com/s/U5zH', label: '我起的名字' })
    // Feeds are not saved links: left alone.
    expect(doc.sources[2]?.url).toBe(landing)
  })

  it('keeps one source per id when an add race filed it twice', () => {
    const doc = normalizeStateDoc({
      version: 1,
      sources: [
        { id: 'link-x', url: 'https://example.com/a', kind: 'link', addedAt: '2026-10-04T08:21:30.734Z' },
        { id: 'link-x', url: 'https://example.com/a', kind: 'link', addedAt: '2026-10-04T08:21:30.048Z' },
      ],
    })
    expect(doc.sources.map(source => source.addedAt)).toEqual(['2026-10-04T08:21:30.734Z'])
  })

  it('re-files a cookie handshake saved as a login wall', () => {
    const handshake = 'cross-origin redirect to https://idp.springer.com is not followed automatically; retry against that URL directly'
    const doc = normalizeStateDoc({
      version: 1,
      sources: [
        { id: 's', url: 'https://link.springer.com/article/10.1140/x', kind: 'link', addedAt: '2026-10-04T00:00:00.000Z', failure: { code: 'login', message: handshake, at: '2026-10-04T00:00:00.000Z' } },
        { id: 'p', url: 'https://example.com/a', kind: 'link', addedAt: '2026-10-04T00:00:00.000Z', failure: { code: 'login', message: 'cross-origin redirect to https://login.example.com is not followed automatically', at: '2026-10-04T00:00:00.000Z' } },
      ],
      annotations: { e: { failureCode: 'login', error: handshake } },
    })
    expect(doc.sources[0]?.failure?.code).toBe('blocked')
    // A real login hop stays a login wall.
    expect(doc.sources[1]?.failure?.code).toBe('login')
    expect(doc.annotations.e?.failureCode).toBe('blocked')
  })

  it('expires only the arXivLabs placeholder cached by the old abstract-page extractor', () => {
    const labs = '<p>arXivLabs is a framework that allows collaborators to develop and share new arXiv features directly on our website.</p> '
      + '<p>Both individuals and organizations that work with arXivLabs have embraced and accepted our values of openness, community, excellence, and user data privacy. arXiv is committed to these values and only works with partners that adhere to them.</p> '
      + '<p>Have an idea for a project that will add value for arXiv\'s community? <a href="https://info.arxiv.org/labs/index.html"><strong>Learn more about arXivLabs</strong></a>.</p>'
    const future = '2027-01-01T00:00:00.000Z'
    const body = (html: string, url: string, fetchedUrl?: string) => ({ html, fetchedAt: '2026-11-30T08:00:00.000Z', expiresAt: future, url, ...(fetchedUrl === undefined ? {} : { fetchedUrl }) })
    const doc = normalizeStateDoc({
      sources: [],
      annotations: {
        bad: { body: body(labs, 'https://arxiv.org/abs/2611.35539') },
        paper: { body: { ...body(`<p>The paper's actual abstract, which is long enough to be a cached body and deliberately mentions arXivLabs.</p>${labs}`, 'https://arxiv.org/abs/2611.35539', 'https://arxiv.org/abs/2611.35539'), cacheVersion: 2 } },
        otherSite: { body: body(labs, 'https://example.com/abs/2611.35539') },
      },
    })
    expect(doc.annotations?.bad?.body?.expiresAt).toBe('1970-01-01T00:00:00.000Z')
    expect(doc.annotations?.paper?.body?.expiresAt).toBe(future)
    expect(doc.annotations?.otherSite?.body?.expiresAt).toBe(future)
  })

  it('keeps a legacy arxiv abstract stale until a current body is written', () => {
    const future = '2027-01-01T00:00:00.000Z'
    const abs = 'https://arxiv.org/abs/2611.35423'
    const html = 'https://arxiv.org/html/2611.35423v1'
    const body = (cacheVersion?: number, fetchedUrl?: string) => ({
      html: '<p>A real paper body that is long enough to cache.</p>',
      fetchedAt: '2026-11-30T08:00:00.000Z',
      expiresAt: future,
      url: abs,
      ...(cacheVersion === undefined ? {} : { cacheVersion }),
      ...(fetchedUrl === undefined ? {} : { fetchedUrl }),
    })
    const input = {
      sources: [],
      annotations: {
        legacy: { body: body() },
        upgraded: { body: body(2, html) },
        fallback: { body: body(2, abs) },
        feedProvided: { body: body(2) },
      },
    }
    const once = normalizeStateDoc(input)
    const twice = normalizeStateDoc(once)
    expect(twice.annotations?.legacy?.body?.expiresAt).toBe('1970-01-01T00:00:00.000Z')
    expect(twice.annotations?.upgraded?.body?.expiresAt).toBe(future)
    expect(twice.annotations?.upgraded?.body?.fetchedUrl).toBe(html)
    expect(twice.annotations?.upgraded?.body?.cacheVersion).toBe(2)
    expect(twice.annotations?.fallback?.body?.expiresAt).toBe(future)
    expect(twice.annotations?.feedProvided?.body?.expiresAt).toBe(future)
    expect(twice.annotations?.feedProvided?.body?.fetchedUrl).toBeUndefined()
  })

  it('drops sources that are not identifiable, keeps the rest', () => {
    const doc = normalizeStateDoc({
      version: 1,
      sources: [
        { id: 'a', url: 'https://example.com/a', kind: 'rss', addedAt: '2026-09-17T00:00:00.000Z' },
        { url: 'https://example.com/no-id' },
        { id: 'b' },
        'not an object',
      ],
      refresh: { enabled: false, timeOfDay: '07:15' },
      lastRefreshAt: '2026-09-17T10:00:00.000Z',
    })
    expect(doc.sources).toHaveLength(1)
    expect(doc.sources[0]?.id).toBe('a')
    expect(doc.sources[0]?.enabled).toBe(true)
    expect(doc.refresh).toEqual({ enabled: false, timeOfDay: '07:15' })
    expect(doc.lastRefreshAt).toBe('2026-09-17T10:00:00.000Z')
  })

  it('repairs an unusable refresh time instead of throwing', () => {
    const doc = normalizeStateDoc({ sources: [], refresh: { enabled: true, timeOfDay: 'noon-ish' } })
    expect(doc.refresh.timeOfDay).toBe('10:00')
  })

  it('keeps every failure code the wire knows, unreadable included', () => {
    // The card's reason sentence is keyed by the code; a code the document
    // dropped on read would come back from a restart as "no reason".
    const doc = normalizeStateDoc({
      sources: [{
        id: 'a',
        url: 'https://openreview.net/forum?id=x',
        kind: 'link',
        addedAt: '2026-09-20T00:00:00.000Z',
        resolvedFrom: 'https://doi.org/10.1038/nature16961',
        failure: { code: 'unreadable', message: 'm', at: '2026-09-20T00:00:00.000Z' },
      }],
    })
    expect(doc.sources[0]?.failure?.code).toBe('unreadable')
    expect(doc.sources[0]?.resolvedFrom).toBe('https://doi.org/10.1038/nature16961')
  })

  it('carries a captured title/excerpt on the annotation, capped, and never sweeps them as empty', () => {
    const doc = normalizeStateDoc({
      sources: [],
      annotations: {
        'link:a': {
          title: `  ${'题'.repeat(400)}  `,
          excerpt: '摘要两句。',
        },
        'link:b': { title: '   ' },
      },
    })
    // Capped and trimmed on read…
    expect(doc.annotations?.['link:a']?.title).toHaveLength(300)
    expect(doc.annotations?.['link:a']?.excerpt).toBe('摘要两句。')
    // …an empty one is absent, and a meta-only annotation is NOT swept: it is
    // the card's memory of what the paper was, load-bearing past the body.
    expect(doc.annotations?.['link:b']?.title).toBeUndefined()
    expect(doc.annotations?.['link:b']).toBeUndefined()
  })

  it('keeps the captured meta when the body budget evicts the body', () => {
    const annotations = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`e${index}`, {
        body: { html: '<p>x</p>', fetchedAt: `2026-09-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`, expiresAt: '2027-01-01T00:00:00.000Z', url: 'https://example.com' },
        ...(index === 0 ? { title: '最早的论文', excerpt: '它的摘要' } : {}),
      }]),
    )
    const bounded = boundAnnotations({
      ...emptyStateDoc(),
      cache: { ttlHours: 24, maxEntries: 5 },
      annotations,
    })
    expect(bounded.changed).toBe(true)
    // The oldest body is evicted, but its card meta survives the body.
    const evicted = bounded.doc.annotations?.['e0']
    expect(evicted?.body).toBeUndefined()
    expect(evicted?.title).toBe('最早的论文')
    expect(evicted?.excerpt).toBe('它的摘要')
  })

  it('keeps the later body when fetchedAt timestamps tie', () => {
    const fetchedAt = '2026-12-28T00:00:00.000Z'
    const body = { html: '<p>x</p>', fetchedAt, expiresAt: '2027-01-01T00:00:00.000Z', url: 'https://example.com' }
    const bounded = boundAnnotations({
      ...emptyStateDoc(),
      cache: { ttlHours: 24, maxEntries: 1 },
      annotations: {
        e1: {
          body,
          translation: {
            version: TRANSLATION_STORAGE_VERSION,
            pair: 'en→zh',
            bodyHash: 'body-1',
            segments: { h1: '条目一的一句。' },
            lastUsedAt: fetchedAt,
          },
        },
        e2: { body },
      },
    })
    expect(bounded.doc.annotations?.e1?.body).toBeUndefined()
    expect(bounded.doc.annotations?.e1?.translation).toBeUndefined()
    expect(bounded.doc.annotations?.e2?.body).toBeDefined()
  })

  it('bounds a single oversize payload and flags it', () => {
    const huge = 'x'.repeat(MAX_BODY_CHARS_PER_SOURCE + 5_000)
    const doc = normalizeStateDoc({
      sources: [{ id: 'a', url: 'https://example.com', kind: 'rss', addedAt: '2026-09-17T00:00:00.000Z', raw: huge }],
    })
    const bounded = boundPayloads(doc)
    expect(bounded.changed).toBe(true)
    expect(bounded.doc.sources[0]?.raw?.length).toBe(MAX_BODY_CHARS_PER_SOURCE)
    expect(bounded.doc.sources[0]?.truncated).toBe(true)
  })

  it('drops the oldest payloads first when the document is over budget', () => {
    const each = 'y'.repeat(MAX_BODY_CHARS_PER_SOURCE)
    const older = (day: number): string => `2026-09-${`${day}`.padStart(2, '0')}T00:00:00.000Z`
    const sources = Array.from({ length: 10 }, (_, index) => ({
      id: `s${index}`,
      url: `https://example.com/${index}`,
      kind: 'rss' as const,
      addedAt: older(1),
      fetchedAt: older(index + 1),
      raw: each,
    }))
    const bounded = boundPayloads({ ...emptyStateDoc(), sources })
    const kept = bounded.doc.sources.filter(source => source.raw !== undefined)
    const dropped = bounded.doc.sources.filter(source => source.raw === undefined)
    expect(dropped.length).toBeGreaterThan(0)
    // What survives is the most recently fetched material: every evicted
    // payload is older than every surviving one.
    expect(kept.length).toBeLessThan(10)
    const newestDropped = dropped.map(source => source.fetchedAt ?? '').sort().at(-1) ?? ''
    const oldestKept = kept.map(source => source.fetchedAt ?? '').sort()[0] ?? ''
    expect(newestDropped < oldestKept).toBe(true)
    // Every source survives; only the older payloads are evicted.
    expect(bounded.doc.sources).toHaveLength(10)
  })
})

describe('ref formatting', () => {
  const provenance = provenanceOf(
    { title: 'A title', author: 'Ada', publishedAt: '2026-09-10T09:00:00.000Z', link: 'https://example.com/a' },
    { label: 'Example' },
  )

  it('quotes the passage and names where it came from', () => {
    const block = formatReaderRef('First line\nSecond line', provenance)
    expect(block).toContain('> First line\n> Second line')
    expect(block).toContain('《A title》')
    expect(block).toContain('Example')
    expect(block).toContain('Ada')
    expect(block).toContain('2026-09-10')
    expect(block).toContain('https://example.com/a')
  })

  it('falls back to the title when the passage is blank', () => {
    expect(formatReaderRef('   ', provenance)).toContain('> A title')
  })

  it('appends with a blank line, and replaces an empty draft outright', () => {
    expect(mergedDraft('', 'BLOCK')).toBe('BLOCK')
    expect(mergedDraft('existing', 'BLOCK')).toBe('existing\n\nBLOCK')
    expect(mergedDraft('existing\n\n', 'BLOCK')).toBe('existing\n\nBLOCK')
  })

  it('formats relative and absolute dates without a clock dependency', () => {
    const now = new Date('2026-09-17T12:00:00.000Z')
    expect(relativeWhen('2026-09-17T11:59:30.000Z', now)).toEqual({ key: 'when.justNow' })
    expect(relativeWhen('2026-09-17T11:30:00.000Z', now)).toEqual({ key: 'when.minutes', count: 30 })
    expect(relativeWhen('2026-09-17T06:00:00.000Z', now)).toEqual({ key: 'when.hours', count: 6 })
    expect(relativeWhen('2026-09-16T06:00:00.000Z', now)).toEqual({ key: 'when.yesterday' })
    expect(relativeWhen('2026-09-10T06:00:00.000Z', now)).toEqual({ key: 'when.days', count: 7 })
    expect(relativeWhen(undefined, now)).toEqual({ key: 'when.justNow' })
    expect(absoluteDate('2026-09-10T09:00:00.000Z')).toBe('2026-09-10')
    expect(absoluteDate('nonsense')).toBeUndefined()
  })
})


describe('the native state store', () => {
  /** A throwaway state root. */
  const root = (): string => mkdtempSync(join(tmpdir(), 'dsh-reader-store-'))

  it('round-trips a document and leaves no temporary file behind', async () => {
    const dir = root()
    try {
      const store = new ReaderStore({ stateRoot: dir })
      expect(store.available).toBe(true)
      expect((await store.read()).doc.sources).toEqual([])
      const doc = { ...emptyStateDoc(), sources: [{ id: 'a', kind: 'rss' as const, url: 'https://example.com', label: 'a', enabled: true, addedAt: '2026-09-17T00:00:00.000Z', raw: '<rss/>' }] }
      await store.update(() => doc)
      expect((await store.read()).doc.sources).toHaveLength(1)
      // The write is temp+rename, so the state root holds exactly one file.
      expect(readdirSync(dir)).toEqual(['state.json'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads a missing file as empty and refuses a corrupt one', async () => {
    const dir = root()
    try {
      const store = new ReaderStore({ stateRoot: dir })
      expect((await store.read()).doc.sources).toEqual([])
      writeFileSync(join(dir, 'state.json'), '{ this is not json')
      // Refuse rather than clobber: the file is the user's subscriptions.
      await expect(store.update(doc => doc)).rejects.toBeInstanceOf(ReaderStoreError)
      await expect(store.read()).rejects.toMatchObject({ kind: 'corrupt' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('degrades to memory-only when the state root cannot be created', () => {
    // A file where a directory must be: mkdir fails, and the store must report
    // that instead of throwing through a boot.
    const parent = root()
    try {
      const file = join(parent, 'not-a-dir')
      writeFileSync(file, 'x')
      const store = new ReaderStore({ stateRoot: join(file, 'state') })
      expect(store.available).toBe(false)
      expect(store.unavailableReason).toContain('not-a-dir')
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})


describe('the tool row cannot overlap itself', () => {
  it('pins the flex constraints that the search box violated', () => {
    // jsdom has no layout engine, so this asserts the CONSTRAINT instead of a
    // measured rectangle — which is exactly the level both bugs lived at.
    // Without a floor under it, the flexed search box's input refuses to shrink
    // and whatever sits beside it gets pushed out of the row (observed on the
    // acceptance instance: the segmented control covered 全部).
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    const search = /\.search\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    // `flex-basis: 0` (not `auto`): the field's width comes from the row's free
    // space, never from its own content, and `min-width` is a real floor rather
    // than 0 so the field cannot collapse into an unreadable sliver either.
    expect(search).toMatch(/flex:\s*1 1 0/)
    expect(search).toMatch(/min-width:\s*44px/)
    const input = /\.search input\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(input).toMatch(/min-width:\s*0/)
    // Both icon tools share one non-shrinking box, so neither can be squeezed
    // out by the other's state.
    const toolWrap = /\.toolWrap\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(toolWrap).toMatch(/flex:\s*none/)
    expect(toolWrap).toMatch(/position:\s*relative/)
    // …and each popover is anchored to the button that opened it. The old panes
    // were positioned at a magic `top: 62px` on the PANE — shorter than the
    // toolbar itself, so opening the filter covered the sort button.
    for (const pane of ['\\.menu', '\\.filterPanel']) {
      const block = new RegExp(`${pane}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
      expect(block).toMatch(/top:\s*calc\(100% \+ 4px\)/)
      expect(block).toMatch(/right:\s*0/)
    }
    // A percentage max-height would resolve against the 26px `.toolWrap` the
    // panel hangs inside rather than against the pane, and the filter panel
    // rendered as a one-row sliver with a scrollbar until this moved to
    // viewport units (observed on the acceptance instance, 2026-09-18).
    const panel = /\.filterPanel\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(panel).toMatch(/max-height:\s*min\(62vh,\s*440px\)/)
    expect(panel).not.toMatch(/max-height:\s*\d+%/)
  })
})

describe('the translated article reads like content', () => {
  it('keeps the English original at body-adjacent size in the secondary ink', () => {
    // The first version set the reveal at 11.5px in the tertiary ink with 5px
    // gaps; the reader reported the English as too small and sparse. These are
    // the constraints that fixed it, and they are easy to undo by accident.
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    const line = /\.revealLine\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(line).toMatch(/font-size:\s*13\.5px/)
    expect(line).toMatch(/line-height:\s*1\.62/)
    expect(line).toMatch(/margin:\s*0 0 3px/)
    expect(line).toMatch(/color:\s*var\(--dsw-alias-label-secondary\)/)
    // The pairing bar needs its own gutter: painted at the text's left edge it
    // lands on the first glyph.
    expect(line).toMatch(/padding-left:\s*7px/)
    // Hover is the pairing cue; the original line carries NOTHING standing (a
    // mark on every opened original was reported as making the article messy).
    expect(css).toMatch(/\.revealLine\[data-hover\]/)
    expect(css).toMatch(/\.unit\[data-hover\]/)
    expect(css).not.toMatch(/\.revealLine\[data-open\]/)
    // An expanded sentence keeps one quiet marker — an underline, no fill.
    const open = /\.unit\[data-open\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(open).toMatch(/inset 0 -1px 0/)
    expect(open).not.toMatch(/background/)
  })

  it('spaces the original by where its container sits', () => {
    // Only a paragraph has a bottom margin for a negative top margin to collapse
    // with; inside a list item the same value dragged the original into the
    // translation line (reported from a bulleted paragraph).
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    expect(css).toMatch(/\.reveal\[data-placement='sibling'\][^}]*margin:\s*-8px 0 14px/)
    expect(css).toMatch(/\.reveal\[data-placement='inside'\][^}]*margin:\s*5px 0 4px/)
    expect(css).toMatch(/\.reveal\[data-placement='inline'\][^}]*margin:\s*5px 0 10px/)
  })
})

describe('the article body follows the pane', () => {
  it('does not cap prose at a measure the lists ignore', () => {
    // The retired rule was `max-width: min(100%, 46em)` on paragraphs only, so
    // prose stopped short while lists ran the full column: a ragged right edge
    // that read as a layout bug on the acceptance instance. The sidebar IS the
    // measure (decided with the user, 2026-09-18) — if a measure comes back, it
    // has to come back for every block, not just `p`.
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    expect(css).not.toMatch(/\.articleZh p\s*\{[^}]*max-width/)
    expect(css).not.toMatch(/\.articleEn p\s*\{[^}]*max-width/)
  })
})

describe('the tag panel is placed from its own box', () => {
  it('keeps the CSS box in step with the placement constants', () => {
    // The panel is `position: fixed` and the pane decides above-vs-below from
    // its size, so the two numbers live in different files on purpose. If they
    // drift, the panel opens off-screen near the bottom of a short sidebar.
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    const panel = /\.cardTagPanel\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(panel).toMatch(/width:\s*236px/)
    expect(panel).toMatch(/max-height:\s*296px/)
    const pane = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.tsx'), 'utf8')
    expect(pane).toMatch(/TAG_PANEL_WIDTH = 236/)
    expect(pane).toMatch(/TAG_PANEL_MAX_HEIGHT = 296/)
  })
})

describe('a saved link says why it has no preview', () => {
  /** An error shaped like the harness's: the code is a PROPERTY, not text. */
  const seamError = (message: string, code?: string): Error =>
    Object.assign(new Error(message), code === undefined ? {} : { code })

  const REDIRECT_REFUSAL = 'cross-origin redirect to https://login.ezproxy.obspm.fr is not followed automatically; retry against that URL directly'

  it('classifies a cross-origin refusal to a login host as a login wall', () => {
    // The regression this locks: the original detector searched the MESSAGE for
    // the text `WEB_REDIRECT_BLOCKED`, which the host never puts there (it is
    // `error.code`), so the whole follow path was dead and the reader got the
    // seam's raw sentence. The URL that surfaced it was an institutional proxy
    // hop: arxiv-org.ezproxy.obspm.fr → login.ezproxy.obspm.fr.
    const failure = classifyFetchFailure(seamError(REDIRECT_REFUSAL, 'WEB_REDIRECT_BLOCKED'), '2026-09-18T00:00:00.000Z')
    expect(failure.code).toBe('login')
    expect(failure.message).toBe(REDIRECT_REFUSAL)
  })

  it('classifies Springer Nature\'s cookie handshake as a wall a browser walks through, not a login', () => {
    // link.springer.com → idp.springer.com/authorize?response_type=cookie →
    // back to the article (measured 2026-10-04): the `idp` host name alone
    // would read as a login wall, but a headless browser gets the full text.
    for (const host of ['idp.springer.com', 'idp.nature.com']) {
      const message = `cross-origin redirect to https://${host} is not followed automatically; retry against that URL directly`
      expect(classifyFetchFailure(seamError(message, 'WEB_REDIRECT_BLOCKED'), 'now').code).toBe('blocked')
    }
    expect(isCookieHandshake('cross-origin redirect to https://idp.example.com is not followed automatically')).toBe(false)
  })

  it('classifies a cross-origin refusal to an ordinary host as a move', () => {
    const message = 'cross-origin redirect to https://www.example.com is not followed automatically; retry against that URL directly'
    expect(classifyFetchFailure(seamError(message, 'WEB_REDIRECT_BLOCKED'), 'now').code).toBe('redirected')
  })

  it('reads the code where the host actually puts it', () => {
    // Message-only lookalikes must NOT be treated as redirect refusals: driving
    // the follow from free text is what made it fragile in the first place.
    const message = 'cross-origin redirect to https://www.example.com is not followed automatically'
    expect(crossOriginRetarget(seamError(message), 'http://www.example.com/feed')).toBeUndefined()
  })

  it('follows only the hop it can reconstruct — same host, new scheme', () => {
    const message = 'cross-origin redirect to https://example.com is not followed automatically; retry against that URL directly'
    // http → https on the same host keeps the path and query: that is the hop
    // the refusal's origin-only message still describes faithfully.
    expect(crossOriginRetarget(seamError(message, 'WEB_REDIRECT_BLOCKED'), 'http://example.com/feed.xml?x=1'))
      .toBe('https://example.com/feed.xml?x=1')
    // A different host has moved to another SITE; fetching its bare origin
    // would file somebody else's home page under the reader's URL.
    expect(crossOriginRetarget(seamError(message, 'WEB_REDIRECT_BLOCKED'), 'https://other.example.com/feed.xml'))
      .toBeUndefined()
  })

  it('maps the remaining seam failures onto their own codes', () => {
    expect(classifyFetchFailure(seamError('unsupported content type "application/pdf"', 'WEB_UNSUPPORTED_CONTENT_TYPE'), 'now').code)
      .toBe('unsupported-type')
    expect(classifyFetchFailure(seamError('HTTP 403: the site refuses non-browser requests', undefined), 'now').code)
      .toBe('blocked')
    expect(classifyFetchFailure(seamError('HTTP 404', undefined), 'now').code).toBe('http')
    expect(classifyFetchFailure(seamError('no web capability is mounted'), 'now').code).toBe('unreachable')
    expect(classifyFetchFailure(seamError('fetch failed: ECONNREFUSED'), 'now').code).toBe('unreachable')
  })
})

describe('inspectPreview', () => {
  const page = (text: string): string => `<!doctype html><html><body><p>${text}</p></body></html>`

  it('leaves a real page alone', () => {
    // Only a vanishingly small payload is second-guessed; an ordinary article
    // must never be downgraded to a link-only card.
    expect(inspectPreview(page('正'.repeat(MIN_PREVIEW_TEXT_CHARS)), 'https://example.com/a', 'https://example.com/a'))
      .toBeUndefined()
  })

  it('recognizes a bot challenge that arrived as a 200', () => {
    // Measured on the acceptance instance: an OpenReview PDF link answered
    // `302 /challenge?redirect=…` with a 200 challenge page, so the status code
    // said nothing and the card silently became that page.
    const raw = '<!doctype html><html><title>Just a moment…</title><body>Checking your browser before accessing</body></html>'
    const result = inspectPreview(raw, 'https://openreview.net/challenge?redirect=%2Fpdf%3Fid%3Dx', 'https://openreview.net/pdf?id=x')
    expect(result?.code).toBe('blocked')
  })

  it('recognizes an authentication interstitial', () => {
    const raw = '<html><head><title>Cookie Required</title></head><body><p>Licensing agreements for these databases require that access be extended only to authorized users.</p></body></html>'
    expect(inspectPreview(raw, 'https://login.ezproxy.obspm.fr/connect', 'https://arxiv-org.ezproxy.obspm.fr/html/x')?.code)
      .toBe('login')
  })

  it('falls back to empty when the page is just short', () => {
    expect(inspectPreview(page('hi'), 'https://example.com/a', 'https://example.com/a')?.code).toBe('empty')
  })

  it('calls a cross-host hop that yields nothing a redirect', () => {
    // No "login" wording anywhere, and the host changed: the classification
    // must say the address moved rather than blame the page.
    const raw = '<html><body><p>redirecting…</p></body></html>'
    expect(inspectPreview(raw, 'https://other.example.com/x', 'https://example.com/x')?.code).toBe('redirected')
  })
})


describe('arxiv links', () => {
  it('parses the abs/pdf/html shapes, versions and the old-style id', () => {
    expect(arxivLink('https://arxiv.org/abs/2604.03147')).toEqual({ kind: 'abs', id: '2604.03147' })
    expect(arxivLink('https://arxiv.org/abs/2604.03147v2')).toEqual({ kind: 'abs', id: '2604.03147v2' })
    expect(arxivLink('https://arxiv.org/pdf/2604.03147')).toEqual({ kind: 'pdf', id: '2604.03147' })
    expect(arxivLink('https://arxiv.org/pdf/2604.03147v1.pdf')).toEqual({ kind: 'pdf', id: '2604.03147v1' })
    expect(arxivLink('https://arxiv.org/html/2604.03147v1')).toEqual({ kind: 'html', id: '2604.03147v1' })
    expect(arxivLink('https://arxiv.org/abs/hep-th/9901001')).toEqual({ kind: 'abs', id: 'hep-th/9901001' })
    expect(arxivLink('https://arxiv.org/abs/math.GT/0309136v3')).toEqual({ kind: 'abs', id: 'math.GT/0309136v3' })
    // www is the same site; a query or fragment does not change the paper.
    expect(arxivLink('https://www.arxiv.org/abs/2604.03147?context=cs#s2')).toEqual({ kind: 'abs', id: '2604.03147' })
  })

  it('rejects everything that is not one paper page', () => {
    expect(arxivLink('https://example.com/abs/2604.03147')).toBeUndefined()
    expect(arxivLink('https://arxiv.org/list/cs.CL/recent')).toBeUndefined()
    expect(arxivLink('https://arxiv.org/')).toBeUndefined()
    expect(arxivLink('https://arxiv.org/abs/')).toBeUndefined()
    expect(arxivLink('https://arxiv.org/abs/not-an-id')).toBeUndefined()
    expect(arxivLink('not a url')).toBeUndefined()
  })

  it('upgrades abs and pdf links to the HTML version, and leaves the rest alone', () => {
    expect(arxivHtmlUrl('https://arxiv.org/abs/2604.03147')).toBe('https://arxiv.org/html/2604.03147')
    expect(arxivHtmlUrl('https://arxiv.org/pdf/2604.03147v2.pdf')).toBe('https://arxiv.org/html/2604.03147v2')
    expect(arxivHtmlUrl('https://arxiv.org/abs/hep-th/9901001')).toBe('https://arxiv.org/html/hep-th/9901001')
    // Already the HTML version: no rewrite, no loop.
    expect(arxivHtmlUrl('https://arxiv.org/html/2604.03147v1')).toBeUndefined()
    expect(arxivHtmlUrl('https://example.com/abs/2604.03147')).toBeUndefined()
  })

  it('uses the feed guid version only when it names the same paper', () => {
    const abs = 'https://arxiv.org/abs/2611.35423'
    expect(arxivHtmlUrl(abs, 'oai:arXiv.org:2611.35423v1')).toBe('https://arxiv.org/html/2611.35423v1')
    expect(arxivHtmlUrl(abs, 'https://arxiv.org/abs/2611.35423v3')).toBe('https://arxiv.org/html/2611.35423v3')
    // A malformed or different-paper guid must not redirect the fetch.
    expect(arxivHtmlUrl(abs, 'oai:arXiv.org:2611.99999v2')).toBe('https://arxiv.org/html/2611.35423')
    expect(arxivHtmlUrl(abs, 'not-a-guid')).toBe('https://arxiv.org/html/2611.35423')
    expect(arxivAbsUrl(abs, 'oai:arXiv.org:2611.35423v1')).toBe('https://arxiv.org/abs/2611.35423v1')
    expect(arxivAbsUrl('https://arxiv.org/pdf/2611.35423v1.pdf', 'oai:arXiv.org:2611.35423v1')).toBe('https://arxiv.org/abs/2611.35423v1')
    expect(arxivAbsUrl(abs, 'oai:arXiv.org:2611.99999v2')).toBe(abs)
  })
})

describe('the wall search field is sized by its row', () => {
  it('uses border-box, so padding cannot push it past the pane', () => {
    // Reported as "the search box is not sized to the sidebar": `width: 100%`
    // with `content-box` is 100% PLUS 54px of padding and 2px of border.
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    const search = /\.search input\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(search).toMatch(/box-sizing:\s*border-box/)
    expect(search).toMatch(/width:\s*100%/)
  })

  it('unifies the wall title and the secondary-page title at 12.5px/600', () => {
    // 订阅管理's title read bigger than 灵感空间's: two page kinds of one pane
    // with two title sizes. Both now share one title metric — the wall's,
    // picked by the user as the reference (2026-09-21).
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'client', 'ReaderPane.module.css'), 'utf8')
    for (const selector of ['.headTitle', '.barLabel']) {
      const block = new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
      expect(block).toMatch(/font-size:\s*12\.5px/)
      expect(block).toMatch(/font-weight:\s*600/)
    }
  })
})
