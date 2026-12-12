// @vitest-environment jsdom
/**
 * The app-level selection seam: classification (empty selection, editable
 * containment, the menu's own root — each hides the menu; annotated math → TeX) and the
 * real source's event wiring (drag deferral, the debounced keyboard path,
 * the immediate mouseup pass, scroll/resize hide). jsdom's selection carries
 * no layout, so rects are asserted as present, never by value.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import katex from 'katex'
import { classifySelection, createSelectionSource, type SelectionSnapshot } from '../src/client/selection.ts'

/** jsdom does not implement range geometry; the real host always does. */
const ZERO_RECT = {
  x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0,
  toJSON: () => ({}),
} as DOMRect

// jsdom has no innerText; textContent is sufficient for the TeX projections
// asserted here, while browser layout owns the final line-break serialization.
const nativeInnerText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText')

beforeAll(() => {
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = () => ZERO_RECT
  }
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) { return this.textContent },
  })
})

afterAll(() => {
  if (nativeInnerText === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'innerText')
  else Object.defineProperty(HTMLElement.prototype, 'innerText', nativeInnerText)
})

/** Select the whole content of one element and return the Selection. */
function selectAllOf(element: Element): Selection {
  const selection = window.getSelection()
  if (selection === null) throw new Error('jsdom has no selection')
  selection.setBaseAndExtent(element, 0, element, element.childNodes.length)
  return selection
}

afterEach(() => {
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
  vi.useRealTimers()
})

describe('classifySelection', () => {
  it('answers null for a null or collapsed selection', () => {
    expect(classifySelection(null, () => false)).toBeNull()
    document.body.innerHTML = '<p>你好</p>'
    const selection = window.getSelection()
    selection?.removeAllRanges()
    expect(classifySelection(selection, () => false)).toBeNull()
  })

  it('answers null for a whitespace-only selection', () => {
    document.body.innerHTML = '<p id="a">   </p>'
    const selection = selectAllOf(document.querySelector('#a')!)
    expect(classifySelection(selection, () => false)).toBeNull()
  })

  it('answers the plain text and a rect for an ordinary selection', () => {
    document.body.innerHTML = '<p id="a">选我<strong>全部</strong></p>'
    const selection = selectAllOf(document.querySelector('#a')!)
    const snapshot = classifySelection(selection, () => false)
    expect(snapshot?.text).toBe('选我全部')
    expect(snapshot?.rect).toMatchObject({ left: expect.any(Number), top: expect.any(Number) })
    expect(snapshot?.source).toBeUndefined()
  })

  it('carries the nearest data-quote-source label around the selection', () => {
    document.body.innerHTML = '<article data-quote-source="  沙箱基础设施  "><div><p id="a">选我</p></div></article>'
    const snapshot = classifySelection(selectAllOf(document.querySelector('#a')!), () => false)
    expect(snapshot?.source).toBe('沙箱基础设施')
    expect(snapshot?.ref).toBeUndefined()
    document.body.innerHTML = '<article data-quote-source=" "><p id="b">选我</p></article>'
    expect(classifySelection(selectAllOf(document.querySelector('#b')!), () => false)?.source).toBeUndefined()
  })

  it('reads data-quote-ref only off the element that declared the source', () => {
    document.body.innerHTML = '<div data-quote-source="README.md" data-quote-ref=" /home/user/repo/README.md "><p id="a">选我</p></div>'
    expect(classifySelection(selectAllOf(document.querySelector('#a')!), () => false))
      .toMatchObject({ source: 'README.md', ref: '/home/user/repo/README.md' })
    document.body.innerHTML = '<div data-quote-ref="/home/user/x"><div data-quote-source="内层"><p id="b">选我</p></div></div>'
    const inner = classifySelection(selectAllOf(document.querySelector('#b')!), () => false)
    expect(inner?.source).toBe('内层')
    expect(inner?.ref).toBeUndefined()
  })

  it('leaves official interaction sources to the host only when its action seat is present', () => {
    document.body.innerHTML = '<div data-text-interaction-source><p id="a">会话内选区</p></div>'
    const selection = selectAllOf(document.querySelector('#a')!)
    expect(classifySelection(selection, () => false, true)).toBeNull()
    expect(classifySelection(selection, () => false, false)?.text).toBe('会话内选区')
    document.body.innerHTML = '<article data-quote-source="外部文档"><p id="b">外部选区</p></article>'
    expect(classifySelection(selectAllOf(document.querySelector('#b')!), () => false, true)?.source).toBe('外部文档')
  })

  it('answers null inside a textarea (the editing exclusion)', () => {
    document.body.innerHTML = '<textarea id="a">正在编辑</textarea>'
    const selection = selectAllOf(document.querySelector('#a')!)
    expect(classifySelection(selection, () => false)).toBeNull()
  })

  it('answers null inside a contenteditable, but not inside a contenteditable="false" island', () => {
    document.body.innerHTML = '<div contenteditable="true" id="a">可编辑</div><div contenteditable="false" id="b">只读岛</div>'
    expect(classifySelection(selectAllOf(document.querySelector('#a')!), () => false)).toBeNull()
    expect(classifySelection(selectAllOf(document.querySelector('#b')!), () => false)).not.toBeNull()
  })

  it("answers null when the selection sits inside the menu's own root", () => {
    document.body.innerHTML = '<p id="a">选我</p>'
    const selection = selectAllOf(document.querySelector('#a')!)
    expect(classifySelection(selection, () => true)).toBeNull()
  })

  it('projects KaTeX and MathML-only formulas to delimited TeX', () => {
    const inline = katex.renderToString(String.raw`\lim_{x\to 0}\frac{1-\cos x}{x^2}`, { throwOnError: false })
    const display = katex.renderToString(String.raw`\frac{a}{b}`, { throwOnError: false, displayMode: true })
    const mathml = katex.renderToString('x^2', { output: 'mathml', throwOnError: false, displayMode: true })
    document.body.innerHTML = `<div id="a">求 ${inline}、${display} 与 ${mathml} 的值</div>`
    const snapshot = classifySelection(selectAllOf(document.querySelector('#a')!), () => false)
    expect(snapshot?.text).toBe(String.raw`求 $\lim_{x\to 0}\frac{1-\cos x}{x^2}$、$$\frac{a}{b}$$ 与 $$x^2$$ 的值`)
  })

  it('extends a partial formula selection without changing the live selection or DOM', () => {
    document.body.innerHTML = `<p id="a">Energy ${katex.renderToString('E=mc^2', { throwOnError: false })} tail</p>`
    const paragraph = document.querySelector('#a')!
    const visualText = paragraph.querySelector('.katex-html .mord')!.firstChild!
    const selection = window.getSelection()!
    selection.setBaseAndExtent(paragraph.firstChild!, 0, visualText, 1)
    const liveStart = selection.getRangeAt(0).startContainer
    expect(classifySelection(selection, () => false)?.text).toBe('Energy $E=mc^2$')
    expect(selection.getRangeAt(0).startContainer).toBe(liveStart)
    expect(document.body.textContent).not.toContain('$E=mc^2$')
  })

  it('reads standalone MathML and retains the display delimiter', () => {
    document.body.innerHTML = '<p id="a">求 <math display="block"><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></p>'
    expect(classifySelection(selectAllOf(document.querySelector('#a')!), () => false)?.text).toBe('求 $$x^2$$')
  })

  it('keeps native text when a formula has no TeX annotation', () => {
    document.body.innerHTML = '<p id="a">a <span class="katex">visual</span> b</p>'
    expect(classifySelection(selectAllOf(document.querySelector('#a')!), () => false)?.text).toBe('a visual b')
  })
})

describe('createSelectionSource', () => {
  function sourceBench(): {
    emissions: Array<SelectionSnapshot | null>
    stop: () => void
    source: ReturnType<typeof createSelectionSource>
  } {
    vi.useFakeTimers()
    const emissions: Array<SelectionSnapshot | null> = []
    const source = createSelectionSource(window)
    const stop = source.start(snapshot => { emissions.push(snapshot) })
    return { emissions, stop, source }
  }

  it('debounces a keyboard-driven selectionchange into one emission', () => {
    const { emissions, stop } = sourceBench()
    document.body.innerHTML = '<p id="a">选中这段</p>'
    selectAllOf(document.querySelector('#a')!)
    document.dispatchEvent(new Event('selectionchange'))
    document.dispatchEvent(new Event('selectionchange'))
    expect(emissions).toEqual([])
    vi.advanceTimersByTime(200)
    expect(emissions).toEqual([expect.objectContaining({ text: '选中这段' })])
    stop()
  })

  it('defers while the mouse is held down and reports on mouseup', () => {
    const { emissions, stop } = sourceBench()
    document.body.innerHTML = '<p id="a">拖拽选择</p>'
    selectAllOf(document.querySelector('#a')!)
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    document.dispatchEvent(new Event('selectionchange'))
    vi.advanceTimersByTime(500)
    expect(emissions).toEqual([])
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    vi.advanceTimersByTime(10)
    expect(emissions).toEqual([expect.objectContaining({ text: '拖拽选择' })])
    stop()
  })

  it('emits null on scroll and on resize (the cached rect is stale)', () => {
    const { emissions, stop } = sourceBench()
    document.body.innerHTML = '<p id="a">选中这段</p>'
    selectAllOf(document.querySelector('#a')!)
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
    expect(emissions).toEqual([null, null])
    stop()
  })

  it('never re-arms on a selection inside the attached menu root', () => {
    const { emissions, stop, source } = sourceBench()
    document.body.innerHTML = '<div id="menu"><span id="a">菜单里的字</span></div>'
    source.attachRoot(document.querySelector('#menu') as HTMLElement)
    selectAllOf(document.querySelector('#a')!)
    document.dispatchEvent(new Event('selectionchange'))
    vi.advanceTimersByTime(200)
    expect(emissions).toEqual([null])
    stop()
  })

  it('stops listening after teardown', () => {
    const { emissions, stop } = sourceBench()
    stop()
    document.body.innerHTML = '<p id="a">选中这段</p>'
    selectAllOf(document.querySelector('#a')!)
    document.dispatchEvent(new Event('selectionchange'))
    vi.advanceTimersByTime(200)
    window.dispatchEvent(new Event('scroll'))
    expect(emissions).toEqual([])
  })
})

it('does not turn another menu or button label into a new quote selection', () => {
  document.body.innerHTML = '<div role="menu"><span id="menu-label">Copy</span></div><button id="button-label">Translate</button><p id="body">Article text</p>'
  expect(classifySelection(selectAllOf(document.querySelector('#menu-label')!), () => false)).toBeNull()
  expect(classifySelection(selectAllOf(document.querySelector('#button-label')!), () => false)).toBeNull()
  expect(classifySelection(selectAllOf(document.querySelector('#body')!), () => false)?.text).toBe('Article text')
})
