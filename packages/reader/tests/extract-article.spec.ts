// @vitest-environment jsdom
/**
 * Article extraction and rich-text normalization, tested against two REAL
 * pages rather than invented markup.
 *
 * The fixtures are the whole point: a scorer tuned on English prose rejects
 * Chinese paragraphs (which are short by nature) and then falls back to the
 * page container, so the Chinese case is what proves the language-aware
 * threshold works. Both fixtures were captured with the host's own fetch
 * headers, and both are large enough that the host's 100 000-character body cap
 * would truncate them — the extraction path is exercised on the full text here.
 *
 * To refresh a fixture, fetch the page and slice the article container:
 * `https://www.ruanyifeng.com/blog/2024/06/weekly-issue-305.html` (div
 * `asset-content entry-content` sets a tight body); for the English sample,
 * `https://www.anthropic.com/research/intelligence-targeting-conventional-weapons-capabilities`
 * (the `Body-module` container).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  extractArticle,
  normalizeInline,
  normalizeRichText,
  repairStoredBody,
  resolveSvgVars,
} from '../src/client/extract-article.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(HERE, 'fixtures')

const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')

/** Readable text of a markup string. */
function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Number of block paragraphs in a markup string. */
function paragraphs(html: string): number {
  return (html.match(/<p>/g) ?? []).length
}

describe('extractArticle — English page', () => {
  const page = fixture('article-en.html')

  it('finds the article body and keeps its prose', () => {
    const result = extractArticle(page, 'https://www.anthropic.com/research/example')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const text = textOf(result.html)
    expect(text).toContain('Anthropic')
    expect(text).toContain('Frontier Red Team')
    expect(paragraphs(result.html)).toBeGreaterThanOrEqual(10)
    expect(text.length).toBeGreaterThan(15_000)
  })

  it('never emits executable or style content', () => {
    const result = extractArticle(page, 'https://example.com/a')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toMatch(/<script/i)
    expect(result.html).not.toMatch(/<style/i)
    expect(result.html).not.toMatch(/\son[a-z]+=/i)
  })

  it('keeps links absolute and neutralizes hostile schemes', () => {
    const result = extractArticle(
      '<html><body><article><p>One paragraph long enough to be scored as prose, honestly.</p>'
      + '<p>A second paragraph so the extracted body clears the minimum usable size, which guards '
      + 'against yielding a fragment of navigation instead of an article.</p>'
      + '<p><a href="/relative/page">ok</a> <a href="javascript:alert(1)">bad</a></p></article></body></html>',
      'https://example.com/root/',
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('href="https://example.com/relative/page"')
    expect(result.html).toContain('rel="noopener noreferrer"')
    expect(result.html).not.toContain('javascript:')
    // The text of a neutralized anchor survives even though its href did not.
    expect(textOf(result.html)).toContain('bad')
  })
})

describe('extractArticle — Chinese page', () => {
  const body = fixture('article-zh.html')

  it('finds the article body even though Chinese paragraphs are short', () => {
    const result = extractArticle(body, 'https://www.ruanyifeng.com/blog/2024/06/weekly-issue-305.html')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const text = textOf(result.html)
    expect(text).toContain('随机数')
    expect(text).toContain('熔岩灯')
    expect(text).toContain('Cloudflare')
    // Chinese prose splits into many short paragraphs; a Latin threshold would
    // reject nearly all of them and the score would collapse.
    expect(paragraphs(result.html)).toBeGreaterThanOrEqual(60)
  })

  it('does not drag in the page-level chrome (previous/next links)', () => {
    const result = extractArticle(body, 'https://www.ruanyifeng.com/blog/2024/06/weekly-issue-305.html')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // "上一篇" ("previous post") exists only in the page's own navigation.
    expect(textOf(result.html)).not.toContain('上一篇')
  })
})

describe('extractArticle — WeChat furniture', () => {
  it('drops the donation card and the tag-preview toast beside #js_content', () => {
    // The rendered page's shape (measured 2026-10-27): both sit in the winning
    // container next to the article, filled in by the page's scripts.
    const prose = Array.from({ length: 8 }, (_, i) => `<p><span>第${i + 1}段：梦境研究的样本主要来自英文社区，对特殊梦境的追踪也比较少，所以这还是一个比较粗泛的研究。</span></p>`).join('')
    const page = `<html><body><div id="js_article"><div class="rich_media_area_primary_inner">
      <h1 id="activity-name">精神天气预报</h1>
      <div id="js_content">${prose}</div>
      <div id="js_tags_preview_toast">预览时标签不可点</div>
      <div id="content_bottom_area"><div class="gongyi_area">X博士 邀请你前往腾讯公益一起捐 重症儿童救助
        <div class="gongyi_donate_btn"><i></i> 一起捐 </div>47人捐赠
        <img src="https://avatar.gongyi.qq.com/avatar/a.png" alt="头像"></div></div>
    </div></div></body></html>`
    const result = extractArticle(page, 'https://mp.weixin.qq.com/s/x')
    expect(result.ok ? 'ok' : result.error).toBe('ok')
    if (!result.ok) return
    expect(textOf(result.html)).toContain('第8段')
    expect(result.html).not.toMatch(/一起捐|捐赠|预览时标签不可点|avatar\.gongyi/)
  })

  it('takes #js_content as the body, whatever the page piles up around it', () => {
    // A rendered fetch fills body-level modal layers with interface text; the
    // scorer once let a wide container holding them win.
    const prose = Array.from({ length: 4 }, (_, i) => `<p><span>第${i + 1}段：梦境研究的样本主要来自英文社区，对特殊梦境的追踪也比较少。</span></p>`).join('')
    const chrome = Array.from({ length: 12 }, () => '<p>调整当前正文文字大小 此设置仅对当前内容生效，如需全局调整，请前往微信系统设置。选择留言身份，确认提交投诉，你可以补充投诉原因。</p>').join('')
    const page = `<html><head><title>人类的梦正在发生变化</title></head><body>
      <div id="js_article"><div id="img-content"><h1 id="activity-name">人类的梦正在发生变化</h1>
        <div id="meta_content">原创 X博士</div><div id="js_novel_card">在小说阅读器读本章 去阅读</div>
        <div id="js_content">${prose}</div></div></div>
      <div class="wx_bottom_modal_wrp">${chrome}</div></body></html>`
    const result = extractArticle(page, 'https://mp.weixin.qq.com/s/x')
    expect(result.ok ? 'ok' : result.error).toBe('ok')
    if (!result.ok) return
    expect(textOf(result.html)).toContain('第4段')
    expect(result.html).not.toMatch(/调整当前正文|选择留言身份|小说阅读器|原创 X博士/)
    expect(result.title).toBe('人类的梦正在发生变化')
  })
})

describe('extractArticle — failure modes', () => {
  it('refuses an empty page', () => {
    expect(extractArticle('', 'https://example.com')).toEqual({ ok: false, error: 'empty page' })
  })

  it('refuses a page with no prose at all', () => {
    const result = extractArticle(
      '<html><body><div><a href="/a">one</a><a href="/b">two</a></div></body></html>',
      'https://example.com',
    )
    expect(result.ok).toBe(false)
  })

  it('refuses a body below the minimum usable size', () => {
    const result = extractArticle(
      '<html><body><article><p>Four score and seven years ago, nothing much happened.</p></article></body></html>',
      'https://example.com',
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('too small')
  })
})

describe('normalizeRichText', () => {
  it('unwraps unknown elements instead of dropping their text', () => {
    const out = normalizeRichText('<div class="wrap"><span>hello</span> world</div>')
    expect(out).toBe('hello world')
  })

  it('drops script, style and form subtrees entirely', () => {
    const out = normalizeRichText(
      '<p>keep</p><script>steal()</script><style>p{}</style><form><input value="x"></form>',
    )
    expect(out).toBe('<p>keep</p>')
  })

  it('keeps structural tags and drops unknown attributes', () => {
    const out = normalizeRichText('<p class="x" onclick="evil()">hi</p><ul><li>one</li></ul>')
    expect(out).toBe('<p>hi</p><ul><li>one</li></ul>')
  })

  it('absolutizes relative media against the page url', () => {
    const out = normalizeRichText('<p><img src="/img/a.png" alt="A"></p>', 'https://example.com/post/')
    expect(out).toBe('<p><img src="https://example.com/img/a.png" alt="A" referrerpolicy="no-referrer"></p>')
  })

  it('carries the width the page displays an image at', () => {
    // claude.com's logo row: a 132×128 PNG the page shows at 48.89px.
    const logo = normalizeRichText('<p><img src="https://a.example/l.png" alt="Best Friends" width="132" height="128" style="width:48.89px"></p>')
    expect(logo).toBe('<p><img src="https://a.example/l.png" alt="Best Friends" width="49" referrerpolicy="no-referrer"></p>')
    // …and through a <picture>, whose size is its <img>'s.
    const picture = normalizeRichText('<p><picture><source srcset="https://a.example/d.png"><img src="https://a.example/l.png" alt="Braven" style="width:122.89px"></picture></p>')
    expect(picture).toContain('width="123"')
    // No inline pixel width: nothing is carried (the attribute is the file's size).
    expect(normalizeRichText('<p><img src="https://a.example/a.png" width="300"></p>')).not.toContain('width=')
    // max-width and percentages say nothing about the picture.
    const loose = normalizeRichText('<p><img src="https://a.example/b.png" style="max-width:120px;width:100%"></p>')
    expect(loose).not.toContain('width=')
  })

  it('drops Cloudflare email-obfuscation placeholders', () => {
    // The real artifact: a publisher behind Cloudflare ships an anchor whose
    // text a script decodes at runtime. We strip scripts, so the placeholder
    // must not survive into the reader.
    const out = normalizeRichText(
      '<p>Contact <a href="/cdn-cgi/l/email-protection" class="__cf_email__" '
      + 'data-cfemail="671e0e01020900">[email&#160;protected]</a> for details.</p>',
    )
    expect(out).not.toContain('email')
    expect(out).toContain('Contact')
    expect(out).toContain('for details.')
  })

  it('drops an image with no usable source', () => {
    expect(normalizeRichText('<p><img src="data:image/png;base64,AAAA"></p>')).toBe('<p></p>')
  })

  it('drops a noscript whose fallback is not an image', () => {
    // The "please enable JavaScript" sentence a noscript usually carries is
    // chrome, not content — it must not leak into the body.
    const out = normalizeRichText('<p>real text</p><noscript><p>Please enable JavaScript to view this page.</p></noscript>')
    expect(out).toBe('<p>real text</p>')
  })

  it('keeps noscript text out of inline summaries too', () => {
    expect(normalizeInline('<p>real text</p><noscript>Please enable JavaScript.</noscript>')).toBe('real text')
  })

  it('returns empty for empty input', () => {
    expect(normalizeRichText('   ')).toBe('')
  })
})

describe('normalizeInline', () => {
  it('keeps emphasis but flattens blocks and links', () => {
    const out = normalizeInline('<div>a <strong>b</strong> <a href="https://x.test">c</a></div>')
    expect(out).toBe('a <strong>b</strong> c')
  })

  it('drops script content', () => {
    expect(normalizeInline('<p>x</p><script>steal()</script>')).toBe('x')
  })
})

describe('figures the page draws at runtime', () => {
  it('counts a caption-only figure and KEEPS its caption', () => {
    // Measured on transformer-circuits.pub: `<figure data-fignum="2">` holds an
    // empty `<div class='intro-structural'>` and a caption; the illustration is
    // painted by the page's scripts, which a fetch never runs. The caption is
    // text the page published — dropping it (tried, reverted) turns "this
    // picture cannot be fetched" into "this paragraph lost its data".
    const html = `<html><body><article><p>${'text '.repeat(60)}</p>`
      + `<figure data-fignum="2"><div class="intro-structural"></div><figcaption>Figure 2: a picture drawn at runtime.</figcaption></figure>`
      + `<figure><img src="./png/pic.png"><figcaption>Figure 3: a real image.</figcaption></figure>`
      + `</article></body></html>`
    const result = extractArticle(html, 'https://example.com/paper/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.scriptFigures).toBe(1)
    expect(result.html).toContain('a picture drawn at runtime')
    expect(result.html).toContain('a real image')
    expect(result.html).toContain('https://example.com/paper/png/pic.png')
  })

  it('reports nothing when every figure has its picture', () => {
    const html = `<html><body><article><p>${'text '.repeat(60)}</p>`
      + `<figure><img src="https://example.com/a.png"><figcaption>cap</figcaption></figure>`
      + `</article></body></html>`
    const result = extractArticle(html, 'https://example.com/')
    expect(result.ok && result.scriptFigures).toBeUndefined()
  })
})

describe('the page title block does not come along', () => {
  it('drops the repeated title, the masthead and the leading blanks', () => {
    // Measured on transformer-circuits.pub: the extracted body opened with an
    // empty logo link, the site name, the article title TWICE, four <br>s, and
    // only then the byline — while the pane already renders the entry title.
    const title = 'Verbalizable Representations Form a Global Workspace'
    const html = `<html><head><title>${title}</title></head><body>`
      + `<div class="article-header"><a href="https://example.com"><svg></svg></a>`
      + `<a href="https://example.com">Example Thread</a></div>`
      + `<d-article><d-title><h1>${title}</h1><h1>${title}</h1><br><br></d-title>`
      + `<h3>Authors</h3><p>${'prose '.repeat(40)}</p></d-article></body></html>`
    const result = extractArticle(html, 'https://example.com/paper/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('<h1>')
    expect(result.html).not.toContain('Example Thread')
    expect(result.html.startsWith('<h3>Authors</h3>')).toBe(true)
  })

  it('keeps a leading figure: a picture is content, not chrome', () => {
    const html = `<html><head><title>T</title></head><body><article>`
      + `<figure><img src="https://example.com/hero.png"><figcaption>Hero</figcaption></figure>`
      + `<p>${'prose '.repeat(40)}</p></article></body></html>`
    const result = extractArticle(html, 'https://example.com/')
    expect(result.ok && result.html).toContain('hero.png')
  })
})


/**
 * Lazy-loaded images: the URL is in the static markup, one attribute over.
 *
 * Every case below is a pattern measured on real publishers: the `<img>` the
 * page ships carries a 1px `data:` placeholder (or no `src` at all), and the
 * real URL sits in a `data-*` attribute, a `srcset`, a `<picture>`'s sources,
 * or the `<noscript>` no-JS fallback. A fetch runs no scripts, so what the
 * normalizer recovers here is the ONLY copy the reader can ever get.
 */
describe('lazy-loaded images are recovered', () => {
  /** A body big enough to extract, with the given markup inside it. */
  const pageWith = (markup: string): string =>
    `<html><head><title>T</title></head><body><article><p>${'prose '.repeat(60)}</p>${markup}</article></body></html>`

  it('reads the real URL from the lazy-loading attributes when src is absent', () => {
    expect(normalizeRichText('<p><img data-src="/img/real.png" alt="A"></p>', 'https://example.com/post/'))
      .toBe('<p><img src="https://example.com/img/real.png" alt="A" referrerpolicy="no-referrer"></p>')
    expect(normalizeRichText('<p><img data-original="https://cdn.example.com/b.png"></p>'))
      .toBe('<p><img src="https://cdn.example.com/b.png" referrerpolicy="no-referrer"></p>')
    expect(normalizeRichText('<p><img data-lazy-src="https://cdn.example.com/c.png"></p>'))
      .toBe('<p><img src="https://cdn.example.com/c.png" referrerpolicy="no-referrer"></p>')
    expect(normalizeRichText('<p><img data-url="https://cdn.example.com/d.png"></p>'))
      .toBe('<p><img src="https://cdn.example.com/d.png" referrerpolicy="no-referrer"></p>')
    expect(normalizeRichText('<p><img data-actualsrc="https://cdn.example.com/e.png"></p>'))
      .toBe('<p><img src="https://cdn.example.com/e.png" referrerpolicy="no-referrer"></p>')
  })

  it('treats a data: src as the placeholder it is and falls through to data-src', () => {
    // The classic lazy pattern: a 1px inline gif in `src`, the article's image
    // in `data-src`. A real `src` still wins over the lazy attributes.
    const out = normalizeRichText(
      '<p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/img/real.png"></p>',
      'https://example.com/post/',
    )
    expect(out).toBe('<p><img src="https://example.com/img/real.png" referrerpolicy="no-referrer"></p>')
    const real = normalizeRichText(
      '<p><img src="/img/shown.png" data-src="/img/other.png"></p>',
      'https://example.com/post/',
    )
    expect(real).toBe('<p><img src="https://example.com/img/shown.png" referrerpolicy="no-referrer"></p>')
  })

  it('absolutizes a plain relative src — the claude.dev figure shape', () => {
    // The 2026-09-29 broken-figure report: claude.dev's blog serves every
    // figure as a plain relative-src `<img>` with a sentence-long alt, and the
    // pane showed the broken-image icon over that alt. The extraction was
    // never the broken layer — the src absolutizes against the page URL and
    // the alt survives, exactly as here; the failure was the BROWSER refusing
    // the CDN's `Cross-Origin-Resource-Policy: same-origin` responses, which
    // is why the fix lives in the pane's host-side rescue (image-fetch.ts).
    // This case pins the extraction half of that story.
    const out = normalizeRichText(
      '<p><img class="fg" src="/media/abc123.png" '
      + 'alt="Score against action tokens per attempt for a smaller, a mid-size and the most capable model at low, medium and high effort." '
      + 'loading="lazy" decoding="async" width="2400" height="1560" style="display:block;width:100%"></p>',
      'https://claude.dev/blog/automating-eval-design-and-hillclimbing/',
    )
    expect(out).toBe(
      '<p><img src="https://claude.dev/media/abc123.png" '
      + 'alt="Score against action tokens per attempt for a smaller, a mid-size and the most capable model at low, medium and high effort." '
      + 'referrerpolicy="no-referrer"></p>',
    )
  })

  it('picks the largest candidate of a srcset, reading both descriptor kinds', () => {
    expect(normalizeRichText('<p><img srcset="/a-400.png 400w, /a-800.png 800w, /a-200.png 200w"></p>', 'https://example.com/'))
      .toBe('<p><img src="https://example.com/a-800.png" referrerpolicy="no-referrer"></p>')
    expect(normalizeRichText('<p><img srcset="/a.png, /a@3x.png 3x, /a@2x.png 2x"></p>', 'https://example.com/'))
      .toBe('<p><img src="https://example.com/a@3x.png" referrerpolicy="no-referrer"></p>')
  })

  it('still drops the image when srcset has no usable candidate either', () => {
    expect(normalizeRichText('<p><img srcset="data:image/png;base64,AAAA 1x"></p>')).toBe('<p></p>')
  })

  it('keeps a substantive data-URI image, and a placeholder still yields to data-src', () => {
    // transformer-circuits.pub inlines its REAL figures as multi-hundred-KB
    // base64 images (measured: 87 of them on the emotions paper) — the
    // placeholder policy deleted them. The split is payload size: a 1px gif is
    // ~70 chars, the smallest real chart is thousands.
    const big = `data:image/png;base64,${'A'.repeat(600)}`
    expect(normalizeRichText(`<p><img src="${big}"></p>`))
      .toBe(`<p><img src="${big}" referrerpolicy="no-referrer"></p>`)
    // …and the classic placeholder shape is unchanged: absent src, lazy attr wins.
    const placeholder = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='
    expect(normalizeRichText(
      `<p><img src="${placeholder}" data-src="/img/real.png"></p>`,
      'https://example.com/post/',
    )).toBe('<p><img src="https://example.com/img/real.png" referrerpolicy="no-referrer"></p>')
  })

  it('pins the 512-char payload boundary on both sides', () => {
    const at = `data:image/png;base64,${'B'.repeat(512)}`
    const under = `data:image/png;base64,${'B'.repeat(511)}`
    expect(normalizeRichText(`<p><img src="${at}"></p>`)).toBe(`<p><img src="${at}" referrerpolicy="no-referrer"></p>`)
    expect(normalizeRichText(`<p><img src="${under}"></p>`)).toBe('<p></p>')
  })

  it('never keeps a non-image data URI, however large', () => {
    const big = `data:text/html;base64,${'C'.repeat(900)}`
    expect(normalizeRichText(`<p><img src="${big}"></p>`)).toBe('<p></p>')
  })

  it('strips the line-wrap whitespace pages put inside long base64 payloads', () => {
    const wrapped = `data:image/png;base64,${'D'.repeat(300)}\n${'E'.repeat(300)}`
    expect(normalizeRichText(`<p><img src="${wrapped}"></p>`))
      .toBe(`<p><img src="data:image/png;base64,${'D'.repeat(300)}${'E'.repeat(300)}" referrerpolicy="no-referrer"></p>`)
  })

  it('lets a substantive data candidate win a srcset', () => {
    const big = `data:image/webp;base64,${'F'.repeat(700)}`
    expect(normalizeRichText(`<p><img srcset="/a.png 1x, ${big} 2x"></p>`, 'https://example.com/'))
      .toBe(`<p><img src="${big}" referrerpolicy="no-referrer"></p>`)
  })

  it('resolves a picture to one image: the first usable source, else the fallback img', () => {
    const source = normalizeRichText(
      '<p><picture><source srcset="https://cdn.example.com/wide.webp">'
      + '<img src="/img/fallback.png" alt="A"></picture></p>',
      'https://example.com/post/',
    )
    // The fallback's alt survives on whichever candidate wins — it is the same picture.
    expect(source).toBe('<p><img src="https://cdn.example.com/wide.webp" alt="A" referrerpolicy="no-referrer"></p>')
    const fallback = normalizeRichText(
      '<p><picture><source srcset="data:image/webp;base64,AAAA">'
      + '<img src="/img/fallback.png" alt="A"></picture></p>',
      'https://example.com/post/',
    )
    expect(fallback).toBe('<p><img src="https://example.com/img/fallback.png" alt="A" referrerpolicy="no-referrer"></p>')
  })

  it('recovers the no-JS fallback image out of a noscript', () => {
    const result = extractArticle(pageWith('<noscript><img src="/img/nojs.png" alt="N"></noscript>'), 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('<img src="https://example.com/img/nojs.png" alt="N" referrerpolicy="no-referrer">')
  })

  it('does not count a figure whose only markup copy lives in a noscript as script-drawn', () => {
    // The page DID ship this picture — behind a script the fetch never runs.
    // Recovering it is what separates "drawn at runtime" from "lazy".
    const html = pageWith('<figure><noscript><img src="/img/lazy.png"></noscript><figcaption>Figure 1: lazy.</figcaption></figure>')
    const result = extractArticle(html, 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.scriptFigures).toBeUndefined()
    expect(result.html).toContain('https://example.com/img/lazy.png')
    expect(result.html).toContain('Figure 1: lazy.')
  })

  it('leaves the script-drawn-figure notice exactly as it was', () => {
    // A figure whose picture exists ONLY at runtime (an empty container and a
    // caption) still produces the notice — nothing here made that recoverable.
    const html = pageWith('<figure data-fignum="2"><div class="intro-structural"></div><figcaption>Figure 2: drawn at runtime.</figcaption></figure>')
    const result = extractArticle(html, 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.scriptFigures).toBe(1)
    expect(result.html).toContain('drawn at runtime')
    expect(result.html).not.toContain('<img')
  })

  it('reads the candidate list from data-srcset when srcset is absent (lazysizes)', () => {
    expect(normalizeRichText('<p><img data-srcset="/a-400.png 400w, /a-800.png 800w"></p>', 'https://example.com/'))
      .toBe('<p><img src="https://example.com/a-800.png" referrerpolicy="no-referrer"></p>')
    // A picture's sources carry the same stash.
    expect(normalizeRichText(
      '<p><picture><source data-srcset="/wide-400.webp 400w, /wide-900.webp 900w">'
      + '<img src="/img/fallback.png" alt="A"></picture></p>',
      'https://example.com/post/',
    )).toBe('<p><img src="https://example.com/wide-900.webp" alt="A" referrerpolicy="no-referrer"></p>')
  })
})

/**
 * The lead image the scorer leaves outside.
 *
 * The scorer keeps ONE container — the text-heavy block — and magazine-style
 * templates (Anthropic's research posts, measured 2026-10-14) put the cover
 * art in a sibling wrapper BEFORE it: inside the `<article>`, outside the
 * winner, so the body came back with zero images on a page whose hero was the
 * one picture it had. The graft moves leading figures into the body.
 */
describe('the lead image outside the text block is grafted in', () => {
  /** The Anthropic shape: the hero in its own wrapper, then the text column. */
  const magazinePage = (before: string, after = ''): string =>
    `<html><head><title>T</title></head><body><main><article>`
    + `<div class="hero">${before}</div>`
    + `<div class="text"><p>${'prose '.repeat(30)}</p><p>${'more prose '.repeat(30)}</p>${after}</div>`
    + `</article></main></body></html>`

  it('grafts the hero image that precedes the text column', () => {
    const result = extractArticle(magazinePage('<img src="/hero.png" width="2000" height="1125" alt="Cover">'), 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('src="https://example.com/hero.png"')
    expect(result.html.indexOf('hero.png')).toBeLessThan(result.html.indexOf('prose'))
  })

  it('grafts a leading figure by its markup alone (no declared width needed)', () => {
    const result = extractArticle(magazinePage('<figure><img src="/lead.png"><figcaption>Cover story.</figcaption></figure>'), 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('src="https://example.com/lead.png"')
    expect(result.html).toContain('Cover story.')
  })

  it('never reaches for what FOLLOWS the text (a related-stories grid)', () => {
    const result = extractArticle(magazinePage(
      '<img src="/hero.png" width="2000" height="1125">',
      '',
    ).replace('</article>', '<div class="related"><img src="/related.png" width="1200" height="800"></div></article>'), 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('hero.png')
    expect(result.html).not.toContain('related.png')
  })

  it('leaves a small bare image alone — an icon is not the cover', () => {
    const result = extractArticle(magazinePage('<img src="/logo.png" width="64" height="64">'), 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('logo.png')
  })

  it('grafts nothing when the winner already holds the images (idempotent body)', () => {
    // The winner is the article itself here, so the hero is already inside:
    // the graft must not duplicate it.
    const html = `<html><head><title>T</title></head><body><article>`
      + `<img src="/inside.png" width="1600" height="900">`
      + `<p>${'prose '.repeat(60)}</p></article></body></html>`
    const result = extractArticle(html, 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html.match(/inside\.png/g)).toHaveLength(1)
  })
})

/**
 * Embeds: a content embed stays IN the body — a sandboxed opaque-origin iframe
 * (Anthropic's artifact charts render there) or a native controls-only media
 * element — with a caption link as the way out. A tracker never gets a frame.
 */
describe('embeds render inline, trackers stay dropped', () => {
  it('an iframe with a title becomes a sandboxed frame plus its caption link', () => {
    const out = normalizeRichText(
      '<div style="padding-bottom:75%"><iframe src="/artifacts/chart.html" title="Embedded artifact" loading="lazy" sandbox="allow-scripts"></iframe></div>',
      'https://example.com/post/',
    )
    expect(out).toBe(
      '<div data-reader-embed="iframe">'
      + '<iframe src="https://example.com/artifacts/chart.html" title="Embedded artifact" sandbox="allow-scripts" loading="lazy" referrerpolicy="no-referrer" style="aspect-ratio: 1.3333"></iframe>'
      + '<a href="https://example.com/artifacts/chart.html" rel="noopener noreferrer" target="_blank">Embedded artifact</a>'
      + '</div>',
    )
  })

  it('a video or audio file becomes a native controls player that preloads nothing', () => {
    expect(normalizeRichText('<video src="/media/tour.mp4" autoplay></video>', 'https://example.com/'))
      .toBe('<video controls preload="none" src="https://example.com/media/tour.mp4"></video>')
    expect(normalizeRichText('<video controls poster="/media/poster.png"><source src="/media/tour.webm"></video>', 'https://example.com/'))
      .toBe('<video controls preload="none" src="https://example.com/media/tour.webm" poster="https://example.com/media/poster.png"></video>')
    expect(normalizeRichText('<audio src="/media/ep.mp3"></audio>', 'https://example.com/'))
      .toBe('<audio controls preload="none" src="https://example.com/media/ep.mp3"></audio>')
  })

  it('trackers stay dropped: hidden, pixel-sized, or untitled and unsized', () => {
    expect(normalizeRichText('<p>x</p><iframe src="https://t.example.com/px" style="display:none"></iframe>')).toBe('<p>x</p>')
    expect(normalizeRichText('<p>x</p><iframe src="https://t.example.com/px" width="1" height="1"></iframe>')).toBe('<p>x</p>')
    expect(normalizeRichText('<p>x</p><iframe src="https://t.example.com/px"></iframe>')).toBe('<p>x</p>')
  })

  it('an untitled iframe needs content-sized dimensions, and keeps their ratio', () => {
    const out = normalizeRichText('<iframe src="https://www.youtube.com/embed/abc" width="560" height="315"></iframe>', 'https://example.com/')
    expect(out).toContain('sandbox="allow-scripts"')
    expect(out).toContain('style="aspect-ratio: 560 / 315"')
    expect(out).toContain('>www.youtube.com</a>')
    expect(normalizeRichText('<iframe src="https://t.example.com/px" width="120" height="60"></iframe>')).toBe('')
  })

  it('a figure wrapping an embed is content, not a script-drawn figure', () => {
    const html = `<html><head><title>T</title></head><body><article><p>${'prose '.repeat(60)}</p>`
      + '<figure><iframe src="https://assets.example.com/chart.html" title="Embedded artifact"></iframe><figcaption>Figure 3: live.</figcaption></figure>'
      + '</article></body></html>'
    const result = extractArticle(html, 'https://example.com/post/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.scriptFigures).toBeUndefined()
    expect(result.html).toContain('data-reader-embed="iframe"')
    expect(result.html).toContain('Figure 3: live.')
  })

  it('a hostile or empty src never becomes a frame', () => {
    expect(normalizeRichText('<iframe src="javascript:alert(1)" title="x"></iframe>')).toBe('')
    expect(normalizeRichText('<video><source src=""></video>')).toBe('')
  })
})

describe('arXiv abstract pages', () => {
  const page = fixture('arxiv-abs.html')

  it('takes the paper abstract, not the arXivLabs panel', () => {
    const result = extractArticle(page, 'https://arxiv.org/abs/2611.35539')
    expect(result.ok ? 'ok' : result.error).toBe('ok')
    if (!result.ok) return
    const text = textOf(result.html)
    expect(text).toContain('A person who falls asleep usually wakes up')
    expect(text).toContain('functional selfhood')
    expect(text).not.toContain('arXivLabs is a framework')
    expect(result.html.startsWith('A person who falls asleep')).toBe(true)
  })

  it('never falls back to arXivLabs when the abstract is too short to be a body', () => {
    const labs = '<p>arXivLabs is a framework that allows collaborators to develop and share new arXiv features directly on our website.</p>'
      + '<p>Both individuals and organizations that work with arXivLabs have embraced and accepted our values of openness, community, excellence, and user data privacy. arXiv is committed to these values and only works with partners that adhere to them.</p>'
      + '<p>Have an idea for a project that will add value for arXiv\'s community? Learn more about arXivLabs.</p>'
    const result = extractArticle(
      `<html><body><main><div id="abs"><blockquote class="abstract mathjax">Too short.</blockquote></div><div id="labstabs">${labs}</div></main></body></html>`,
      'https://arxiv.org/abs/2611.35539',
    )
    expect(result.ok).toBe(false)
  })

  it('applies the abstract rules only on arXiv /abs/ URLs', () => {
    for (const baseUrl of ['https://arxiv.org/html/2611.35539v1', 'https://example.com/abs/2611.35539']) {
      const result = extractArticle(page, baseUrl)
      expect(result.ok ? 'ok' : result.error).toBe('ok')
      if (!result.ok) continue
      // The same DOM on another page keeps the generic extraction path: the
      // arXiv-only root is not forced, and #labstabs is not stripped.
      expect(textOf(result.html)).toContain('arXivLabs is a framework')
    }
  })
})

/**
 * MathML passthrough: arXiv's HTML papers (LaTeXML) carry formulas as
 * `<math alttext="…">`, and the pane's render target (Chromium ≥ 153) renders
 * the presentation subset natively. Dropping it was measured as "the paper's
 * formulas are gone"; keeping it must not open an injection path, so the
 * dangerous members (`annotation-xml`, any script) are pinned GONE here.
 */
describe('MathML formulas survive the whitelist', () => {
  const page = fixture('arxiv-math.html')

  it('keeps the safe presentation subset with alttext and display', () => {
    const result = extractArticle(page, 'https://arxiv.org/html/1706.03762v7')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('<math alttext="a_{ij}">')
    expect(result.html).toContain('<msub><mi>a</mi><mi>ij</mi></msub>')
    expect(result.html).toContain('<math alttext="\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(\\frac{QK^T}{\\sqrt{d_k}})V" display="block">')
    expect(result.html).toContain('<mfrac>')
    expect(result.html).toContain('<msqrt><mi>d</mi></msqrt>')
    // The TeX source inside <semantics><annotation> is markup-invisible data —
    // it survives (its encoding attribute is stripped), and the visible
    // presentation before it is intact.
    expect(result.html).toContain('<semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow><annotation>E=mc^2</annotation></semantics>')
  })

  it('drops annotation-xml and every nested script — the injection vector', () => {
    const result = extractArticle(page, 'https://arxiv.org/html/1706.03762v7')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('annotation-xml')
    expect(result.html).not.toContain('<script')
    expect(result.html).not.toContain('onerror')
    expect(result.html).not.toContain('alert')
    // The math around the dropped subtree survives on its own terms.
    expect(result.html).toContain('<math alttext="evil"><mtext>safe text</mtext></math>')
  })

  it('does not count a formula-only figure as script-drawn', () => {
    // The figure's content IS the markup (a formula), so the scriptFigures
    // notice must not fire for it.
    const result = extractArticle(page, 'https://arxiv.org/html/1706.03762v7')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.scriptFigures).toBeUndefined()
    expect(result.html).toContain('Figure 1: a formula')
  })

  it('keeps math through the feed-body path (normalizeRichText) too', () => {
    const out = normalizeRichText('<p>inline <math alttext="x+y"><mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow></math></p>')
    expect(out).toBe('<p>inline <math alttext="x+y"><mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow></math></p>')
    expect(normalizeRichText('<math><annotation-xml encoding="text/html"><img src="x" onerror="alert(1)"></annotation-xml><mi>x</mi></math>'))
      .toBe('<math><mi>x</mi></math>')
  })

  it('flattens math to its text in an inline summary', () => {
    // (The triple space is the inline pass's boundary around a flattened
    // element — long-standing behavior; the summary path collapses it.)
    expect(normalizeInline('<p>a <math><mi>x</mi></math> b</p>')).toBe('a x   b')
  })
})

/**
 * LaTeXML embeds vector figures as `<object type="image/svg+xml" data="…">`
 * (measured on arxiv.org/html/2604.03147): the whitelist had no `object`, so
 * the figure vanished and its caption stayed behind, reading as "the plugin
 * lost the image". An image-typed object IS an image for the reader's
 * purposes; every other object keeps being dropped.
 */
describe('an image-typed <object> becomes an <img>', () => {
  const page = fixture('arxiv-object-figure.html')

  it('converts the SVG object figure, absolutized, with its dimensions', () => {
    const result = extractArticle(page, 'https://arxiv.org/html/2604.03147v3')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain(
      '<img src="https://arxiv.org/html/2604.03147v3/circumplex.svg" width="443" height="290" referrerpolicy="no-referrer">',
    )
    expect(result.html).toContain('Figure 1: the circumplex')
    // A figure whose picture is markup (now an img) is not script-drawn.
    expect(result.scriptFigures).toBeUndefined()
  })

  it('still drops a non-image object whole', () => {
    const result = extractArticle(page, 'https://arxiv.org/html/2604.03147v3')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('appendix.pdf')
    expect(result.html).not.toContain('<object')
    // The prose around it is untouched.
    expect(result.html).toContain('embedded file')
  })

  it('applies the same rule through the feed-body path', () => {
    expect(normalizeRichText(
      '<p>x</p><object type="image/svg+xml" data="/fig.svg"></object>',
      'https://example.com/post/',
    )).toBe('<p>x</p><img src="https://example.com/fig.svg" referrerpolicy="no-referrer">')
    expect(normalizeRichText('<p>x</p><object data="/movie.mp4" type="video/mp4"></object>')).toBe('<p>x</p>')
    // An image-typed object with no usable address is nothing.
    expect(normalizeRichText('<p>x</p><object type="image/png"></object>')).toBe('<p>x</p>')
    // A data: address is not a fetchable image here.
    expect(normalizeRichText('<p>x</p><object type="image/png" data="data:image/png;base64,AAAA"></object>')).toBe('<p>x</p>')
  })
})

/**
 * The article's own title and a short excerpt, captured at extraction: a saved
 * link's card upgrades from the URL-derived label to the paper's name and
 * abstract (the wall is where "which paper was this" gets answered).
 */
describe('extractArticle captures the article title and an excerpt', () => {
  const page = (head: string, body: string): string =>
    `<html><head><title>${head}</title></head><body><article>${body}</article></body></html>`

  it('prefers the body’s own first heading, and reads the first substantial paragraph', () => {
    const prose = 'The quick brown fox jumps over the lazy dog while the document watches. '
    const result = extractArticle(page('Site name | Whatever', `<h1>The Real Paper Title</h1><p>byline-ish</p><p>${prose.repeat(3)}</p><p>${prose}</p>`), 'https://example.com/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBe('The Real Paper Title')
    expect(result.excerpt?.startsWith('The quick brown fox')).toBe(true)
  })

  it('falls back to the document title when the body has no heading', () => {
    const result = extractArticle(fixture('arxiv-math.html'), 'https://arxiv.org/html/1706.03762v7')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBe('A Paper Whose Formulas Are MathML')
    expect(result.excerpt).toContain('We study the interplay between attention and recurrence')
  })

  it('truncates a long excerpt to the card’s measure', () => {
    const result = extractArticle(page('T', `<p>${'word '.repeat(120)}</p>`), 'https://example.com/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.excerpt!.length).toBeLessThanOrEqual(280)
    expect(result.excerpt!.endsWith('…')).toBe(true)
  })

  it('reports neither when the page offers nothing', () => {
    const result = extractArticle(page('', `<p>${'prose '.repeat(40)}</p>`), 'https://example.com/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBeUndefined()
  })
})

/**
 * Inline SVG figures survive the whitelist: the capture package (the ingest
 * proposal's M1) returns rendered pages whose script-drawn figures arrive as
 * inline SVG with styles inlined onto elements — dropping `svg` wholesale loses
 * exactly the figures capture exists to rescue. The safe subset is pinned here
 * along with every injection-shaped member that must stay gone.
 */
describe('inline SVG figures survive (capture-rendered pages)', () => {
  const page = fixture('capture-svg.html')

  it('keeps the chart: svg, defs, gradient, clip path, symbol use, text', () => {
    const result = extractArticle(page, 'https://example.com/rendered')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('<svg viewBox="0 0 100 60">')
    expect(result.html).toContain('<linearGradient')
    expect(result.html).toContain('id="g0"')
    expect(result.html).toContain('gradientUnits="userSpaceOnUse"')
    expect(result.html).toContain('gradientTransform="rotate(90)"')
    expect(result.html).toContain('<stop offset="0" stop-color="#d54941" stop-opacity="0.9"></stop>')
    expect(result.html).toContain('<clipPath id="clip0">')
    // Internal fragment references — presentation attr and style alike — survive.
    expect(result.html).toContain('clip-path="url(#clip0)"')
    expect(result.html).toContain('fill="url(#g0)"')
    expect(result.html).toContain('<path d="M0 60 L50 10 L100 60" fill="none" stroke="#222" stroke-width="1.5" stroke-linecap="round"></path>')
    expect(result.html).toContain('style="opacity: 0.95"')
    expect(result.html).toContain('style="fill: rgb(65, 118, 230)"')
    expect(result.html).toContain('<use href="#sym" x="25" y="30"></use>')
    expect(result.html).toContain('<tspan dx="1" dy="1">峰值</tspan>')
    expect(result.html).toContain('<desc>A line chart of the measured values.</desc>')
    // The figure is no longer "script-drawn": the SVG is present.
    expect(result.scriptFigures).toBe(1) // only Figure 2's genuinely empty shell
  })

  it('drops the injection-shaped members, always', () => {
    const result = extractArticle(page, 'https://example.com/rendered')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('<script')
    expect(result.html).not.toContain('alert')
    expect(result.html).not.toContain('onload')
    // A foreignObject keeps its label through the HTML whitelist, nothing else.
    expect(result.html).toContain('<foreignObject x="2" y="2" width="40" height="10"><div><b>node label</b></div></foreignObject>')
    expect(result.html).not.toContain('steal')
    expect(result.html).not.toContain('<iframe')
    expect(result.html).not.toContain('<animate')
    // An external `use` href drops the element, and an external url() in a
    // style drops the attribute (the rect keeps its other attributes).
    expect(result.html).not.toContain('evil.example.com')
    expect(result.html).not.toContain('tracker.example.com')
    expect(result.html).toContain('<rect x="90" y="5" width="8" height="8" stroke="#000"></rect>')
  })

  it('leaves no page custom property behind: fallback, ground, or the article ink', () => {
    expect(resolveSvgVars('stroke:var(--line)')).toBe('stroke:currentColor')
    expect(resolveSvgVars('fill:var(--bg);stroke:var(--viz-m1)')).toBe('fill:none;stroke:currentColor')
    expect(resolveSvgVars('fill:var(--a, rgb(1, 2, 3))')).toBe('fill:rgb(1, 2, 3)')
    expect(resolveSvgVars('fill:var(--a, var(--b))')).toBe('fill:currentColor')
    expect(resolveSvgVars('opacity: 0.95')).toBe('opacity: 0.95')
  })

  it('keeps one drawing of a responsive figure and paints a static chart in the article ink', () => {
    // claude.dev's Figure 1 shape: a wide and a narrow copy side by side, each
    // colored through the page's stylesheet variables.
    const page = '<html><body><article><p>' + 'prose '.repeat(60) + '</p><figure><div class="fig-draw">'
      + '<svg class="art-diagram-wide" id="f1" viewBox="0 0 10 10"><line x1="0" x2="10" y1="5" y2="5" style="stroke:var(--line)"/>'
      + '<text x="1" y="4" style="fill:var(--viz-muted)">Perfect score</text></svg>'
      + '<svg class="art-diagram-narrow" id="f1-mobile" viewBox="0 0 5 10"><text>narrow copy</text></svg>'
      + '</div><figcaption>Fig 1</figcaption></figure></article></body></html>'
    const result = extractArticle(page, 'https://claude.dev/blog/x')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('<line x1="0" x2="10" y1="5" y2="5" style="stroke:currentColor"></line>')
    expect(result.html).toContain('style="fill:currentColor">Perfect score</text>')
    expect(result.html).not.toContain('var(')
    expect(result.html).not.toContain('narrow copy')
    // A lone narrow-named svg has no sibling to stand for it: it stays.
    const lone = normalizeRichText('<p>x</p><svg class="chart-mobile" viewBox="0 0 1 1"><circle r="1"/></svg>')
    expect(lone).toContain('<svg viewBox="0 0 1 1">')
  })

  it('brings a body cached by an older extractor up to the SVG rules at display time', () => {
    // The stored shape claude.dev's post was cached in before the fix: page
    // variables left in style attributes, both drawings of the figure kept.
    const stored = '<figure><div><svg id="eval-four-elements" viewBox="0 0 10 10">'
      + '<line x1="0" x2="10" y1="5" y2="5" style="stroke:var(--viz-muted)"></line>'
      + '<text style="fill:var(--ink);stroke:var(--bg)">Frontier model</text></svg>'
      + '<svg id="eval-four-elements-mobile" viewBox="0 0 5 10"><text>narrow copy</text></svg></div></figure>'
    const repaired = repairStoredBody(stored)
    expect(repaired).not.toContain('var(')
    expect(repaired).not.toContain('narrow copy')
    expect(repaired).toContain('style="stroke:currentColor"')
    expect(repaired).toContain('style="fill:currentColor;stroke:none"')
    // Idempotent, and a body with nothing to repair is the same string.
    expect(repairStoredBody(repaired)).toBe(repaired)
    const plain = '<p>no figures <em>here</em></p>'
    expect(repairStoredBody(plain)).toBe(plain)
  })

  it('keeps the MathML copy of a MathJax formula and drops its glyph drawing', () => {
    // Springer's MathJax 2 SVG shape: glyph references into a page-global
    // table the extraction never carries, then the hidden assistive MathML.
    const inline = '<span class="MathJax_SVG"><svg viewBox="0 0 10 10"><g><use xlink:href="#MJMATHI-49"/>'
      + '<rect x="0" y="0" width="5" height="1"/></g></svg>'
      + '<span class="MJX_Assistive_MathML" role="presentation" style="position:absolute;width:1px;overflow:hidden">'
      + '<math><msub><mi>I</mi><mi>t</mi></msub></math></span></span>'
    const block = '<div class="MathJax_SVG_Display"><svg viewBox="0 0 10 10"><use href="#MJMAIN-2C"/></svg>'
      + '<span class="MJX_Assistive_MathML MJX_Assistive_MathML_Block"><math display="block">'
      + '<mi>p</mi><mtext>\\# dreams</mtext></math></span></div>'
    const page = '<html><body><article><p>' + 'prose '.repeat(60) + inline + '</p>' + block + '</article></body></html>'
    const result = extractArticle(page, 'https://link.springer.com/article/x')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('<svg')
    expect(result.html).not.toContain('overflow:hidden')
    expect(result.html).toContain('<math><msub><mi>I</mi><mi>t</mi></msub></math>')
    expect(result.html).toContain('<math display="block"><mi>p</mi><mtext># dreams</mtext></math>')
    // An icon drawn from the page's own sprite is not a formula: it stays.
    const icon = normalizeRichText('<p>x</p><svg viewBox="0 0 1 1"><use href="#icon-chevron"/></svg><span><math><mi>x</mi></math></span>')
    expect(icon).toContain('<svg')
  })

  it('settles MathJax twins in a body cached before the fix', () => {
    // The stored shape the Springer article was cached in: drawing kept, the
    // assistive MathML clipped to 1px by its inlined wrapper style.
    const stored = '<p>a <span><svg viewBox="0 0 10 10"><use href="#MJMATHI-49"></use></svg>'
      + '<span style="height: 1px !important; overflow: hidden !important"><math><mi>I</mi></math></span></span> b</p>'
      + '<svg viewBox="0 0 10 10"><use href="#MJMAIN-2C"></use></svg><math display="block"><mtext>\\# x</mtext></math>'
    const repaired = repairStoredBody(stored)
    expect(repaired).toBe('<p>a <span><math><mi>I</mi></math></span> b</p><math display="block"><mtext># x</mtext></math>')
    expect(repairStoredBody(repaired)).toBe(repaired)
  })

  it('keeps an arXiv diagram\'s node labels and settles its list labels', () => {
    // LaTeXML's shapes: a TikZ node label in a foreignObject (block paragraph
    // spans, a bold class), and itemize/enumerate items that write their own tag.
    const page = '<html><body><article><p>' + 'prose '.repeat(60) + '</p>'
      + '<figure class="ltx_figure"><svg class="ltx_picture" viewBox="0 0 100 50"><g>'
      + '<foreignObject width="80" height="30" overflow="visible" style="font-size:10pt;"><span class="ltx_foreignobject_container">'
      + '<span class="ltx_p"><span class="ltx_text ltx_font_bold">Exact Triangle</span></span>'
      + '<span class="ltx_p"><span class="ltx_text ltx_font_italic">here:</span> truly subcubic</span></span></foreignObject>'
      + '</g></svg><figcaption>Figure 1</figcaption></figure>'
      + '<ul class="ltx_itemize"><li class="ltx_item" style="list-style-type:none;"><span class="ltx_tag ltx_tag_item">•</span> '
      + '<div class="ltx_para"><p class="ltx_p">3SUM: given n numbers.</p></div></li></ul>'
      + '<ol class="ltx_enumerate"><li class="ltx_item"><span class="ltx_tag ltx_tag_item">(a)</span> '
      + '<div class="ltx_para"><p class="ltx_p">First case.</p></div></li></ol>'
      + '</article></body></html>'
    const result = extractArticle(page, 'https://arxiv.org/html/2610.06783v1')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).toContain('<foreignObject width="80" height="30" style="font-size:10pt;" overflow="visible">')
    expect(result.html).toContain('<div><strong>Exact Triangle</strong></div><div><em>here:</em> truly subcubic</div>')
    expect(result.html).toMatch(/<ul><li>\s*<p>3SUM: given n numbers\.<\/p>\s*<\/li><\/ul>/)
    expect(result.html).toMatch(/<ol><li data-labelled="">\s*<p>\(a\) First case\.<\/p>\s*<\/li><\/ol>/)
    // An ordinary item with leading text is not a label.
    expect(normalizeRichText('<ul><li>Note <p>x</p></li></ul>')).toContain('<li>Note <p>x</p></li>')
  })

  it('settles list labels in a body cached before the fix', () => {
    const stored = '<ul><li>• \n <p>3SUM</p></li></ul><ol><li>(2) <p>Second</p></li><li><p>plain</p></li></ol>'
    const repaired = repairStoredBody(stored)
    expect(repaired).toBe('<ul><li><p>3SUM</p></li></ul><ol><li data-labelled=""><p>(2) Second</p></li><li><p>plain</p></li></ol>')
    expect(repairStoredBody(repaired)).toBe(repaired)
  })

  it('applies the same subset through the feed-body path and keeps summaries clean', () => {
    const out = normalizeRichText('<p>x</p><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#000"/></svg>')
    expect(out).toBe('<p>x</p><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#000"></circle></svg>')
    // A chart's <text> labels are chart chrome, not summary prose. (The double
    // space is the inline pass's long-standing behavior around a skipped
    // element; the summary path collapses whitespace downstream.)
    expect(normalizeInline('<p>a <svg><text>x</text><circle r="1"/></svg> b</p>')).toBe('a  b')
  })
})

/**
 * Composite figures keep their structure: a capture-rendered figure is an
 * HTML+CSS composite (a diagram plus property cards built from styled
 * containers). Unwrapping those containers without boundaries concatenated the
 * cards into one run — measured live on transformer-circuits.pub's workspace
 * paper ("Intermediate processing stageJ-space carries…"), the reader saw one
 * figure torn into disjoint pieces. Inside `<figure>` the structure is the
 * content; outside, today's unwrap behavior is unchanged except for the word
 * boundary.
 */
describe('composite figures keep their container structure', () => {
  const page = fixture('capture-composite-figure.html')

  it('keeps the cards as styled containers, and texts never concatenate', () => {
    const result = extractArticle(page, 'https://transformer-circuits.pub/2026/workspace/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // The card structure survived: styled divs with their allowlisted layout.
    expect(result.html).toContain('<div style="display: flex; gap: 16px; align-items: flex-start">')
    expect(result.html).toContain('flex-direction: column')
    expect(result.html).toContain('background-color: #fafafa')
    // The exact live failure: card title and card body merged into one run.
    expect(result.html).not.toContain('stageJ-space')
    expect(result.html).not.toContain('depthsLimited')
    // Each card is its own kept container.
    expect(result.html).toMatch(/<div[^>]*>Intermediate processing stage<\/div>\s*<div[^>]*>J-space carries/)
  })

  it('strips hostile and out-of-scope style, keeps the declaration rest', () => {
    const result = extractArticle(page, 'https://transformer-circuits.pub/2026/workspace/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('position: fixed')
    expect(result.html).not.toContain('9999')
    expect(result.html).not.toContain('tracker.example.com')
    expect(result.html).not.toContain('behavior')
    expect(result.html).not.toContain('javascript:')
    // The third card's legitimate layout survived the hostile declarations.
    expect(result.html).toContain('J-lens vectors compose')
    expect(result.html).toContain('border-radius: 6px')
  })

  it('counts only the genuinely empty shell, not the composite', () => {
    const result = extractArticle(page, 'https://transformer-circuits.pub/2026/workspace/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // The composite carries text and an svg: it is not a script-drawn shell.
    expect(result.scriptFigures).toBeUndefined()
  })

  it('outside figures, containers still unwrap — but sibling texts gain a boundary', () => {
    const result = extractArticle(page, 'https://transformer-circuits.pub/2026/workspace/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Unchanged shape: the outer divs are still gone from the markup…
    expect(result.html).not.toContain('<div>Alpha')
    // …but the two sections can no longer read as one word.
    expect(result.html).not.toContain('itBeta')
    expect(result.html).toMatch(/container\s+Beta/)
  })

  it('the same boundary rule holds in inline summaries', () => {
    expect(normalizeInline('<div>Alpha</div><div>Beta</div>')).toBe('Alpha Beta')
    expect(normalizeInline('<p>a <strong>b</strong> c</p>')).toBe('a <strong>b</strong> c')
  })
})
