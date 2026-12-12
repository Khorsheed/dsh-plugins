/**
 * The app-level text-selection seam: one small injectable source the floating
 * menu subscribes to, so component tests drive snapshots directly and never
 * touch the real `window.getSelection()`.
 *
 * Arbitrary text remains a last-resort DOM anchor. Official Chat sources use
 * the native interaction instead when its action seat exists. The fallback
 * preserves KaTeX/MathML TeX annotations and explicitly declared source labels,
 * never inferred file or line offsets. Editables and the menu itself do not
 * produce quotations; a failed DOM read silently hides the overlay.
 *
 * @module @khorsheed/dsh-quote/client
 */

/** Viewport-aligned rectangle of one selection (fixed-position coordinates). */
export interface SelectionRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** One quotable selection: its text (with annotated formulas as TeX) and viewport position. */
export interface SelectionSnapshot {
  readonly text: string
  readonly rect: SelectionRect
  /**
   * The content's own source label, when the selection sits inside an
   * element carrying `data-quote-source` (an article pane names its article,
   * not the session it happens to be docked beside). Absent elsewhere.
   */
  readonly source?: string
  /**
   * Where the model can find the content again (an absolute file path, a
   * URL), from `data-quote-ref` on the SAME element that declared the
   * source. Absent when that element carries none.
   */
  readonly ref?: string
}

/**
 * The opt-in source attribute: any surface showing quotable content of its
 * own (a reader article, a document preview) sets it on the content's root.
 * Plain DOM data, no package edge — a surface that never sets it, or a quote
 * plugin that never reads it, both degrade to the session title.
 */
export const QUOTE_SOURCE_ATTR = 'data-quote-source'

/** The opt-in locator attribute, read only beside a declared source. */
export const QUOTE_REF_ATTR = 'data-quote-ref'

/** The nearest declared source around a range (label, plus its locator when set). */
function sourceOf(range: Range): { readonly source?: string; readonly ref?: string } {
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  const owner = element?.closest(`[${QUOTE_SOURCE_ATTR}]`)
  const label = owner?.getAttribute(QUOTE_SOURCE_ATTR)?.trim()
  if (owner == null || label === undefined || label === '') return {}
  const ref = owner.getAttribute(QUOTE_REF_ATTR)?.trim()
  return ref === undefined || ref === '' ? { source: label } : { source: label, ref }
}

/** The whole formula around a node, including KaTeX's display wrapper when present. */
function closestFormula(node: Node): Element | null {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest('.katex-display') ?? element?.closest('.katex') ?? element?.closest('math') ?? null
}

/** Project annotated formulas in one selection to delimited TeX; retain native text otherwise. */
function textWithTex(selection: Selection, range: Range): string {
  const plain = selection.toString()
  if (selection.rangeCount !== 1) return plain
  const projected = range.cloneRange()
  const startFormula = closestFormula(projected.startContainer)
  if (startFormula !== null) projected.setStartBefore(startFormula)
  const endFormula = closestFormula(projected.endContainer)
  if (endFormula !== null) projected.setEndAfter(endFormula)
  const fragment = projected.cloneContents()
  const formulas = [...fragment.querySelectorAll('.katex, math')].filter(formula =>
    formula.localName !== 'math' || formula.parentElement?.closest('.katex') == null)
  let replaced = false
  for (const formula of formulas) {
    const tex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
    if (tex === undefined || tex === '') continue
    const math = formula.localName === 'math' ? formula : formula.querySelector('math')
    const delimiter = formula.closest('.katex-display') !== null || math?.getAttribute('display') === 'block' ? '$$' : '$'
    formula.replaceWith(`${delimiter}${tex}${delimiter}`)
    replaced = true
  }
  if (!replaced) return plain
  const ancestor = projected.commonAncestorContainer
  const doc = ancestor.ownerDocument ?? (ancestor instanceof Document ? ancestor : null)
  if (doc === null) return plain
  const root = ancestor instanceof Element ? ancestor : ancestor.parentElement ?? doc.body
  const container = doc.createElement('div')
  container.style.cssText = 'position:fixed;top:0;left:-100000px;pointer-events:none'
  container.append(fragment)
  root.append(container)
  try {
    return container.innerText
  } finally {
    container.remove()
  }
}

/** Sink for selection updates; `null` hides the menu. */
export type SelectionListener = (snapshot: SelectionSnapshot | null) => void

/**
 * The injectable seam: `start` wires the source and returns its teardown.
 * The real implementation listens at app level; tests supply a manual one.
 */
export interface SelectionSource {
  start(listener: SelectionListener): () => void
}

/** Whether a node belongs to editing or UI controls rather than quotable content. */
function isInteractive(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest('input, textarea, button, [role=button], [role=menu], [role=toolbar], [contenteditable]:not([contenteditable="false"])') !== null
}

/**
 * Classify the live selection into a snapshot (or `null` to hide): only a
 * non-collapsed, non-blank selection whose anchor and focus both sit outside
 * editables/controls and outside the menu's own root qualifies.
 * @param selection - the window selection (may be null on non-browser hosts).
 * @param own - probe: is this node inside the menu's own root element.
 * @returns the snapshot, or null.
 */
export function classifySelection(
  selection: Selection | null,
  own: (node: Node) => boolean,
  excludeOfficial = false,
): SelectionSnapshot | null {
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null
  const plain = selection.toString()
  if (plain.trim() === '') return null
  const official = (node: Node | null): boolean => {
    const element = node instanceof Element ? node : node?.parentElement
    return excludeOfficial && element?.closest('[data-text-interaction-source]') != null
  }
  const anchor = selection.anchorNode
  if (anchor !== null && (own(anchor) || isInteractive(anchor) || official(anchor))) return null
  const focus = selection.focusNode
  if (focus !== null && (own(focus) || isInteractive(focus) || official(focus))) return null
  const range = selection.getRangeAt(0)
  const rect = range.getBoundingClientRect()
  return {
    text: textWithTex(selection, range),
    rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    ...sourceOf(range),
  }
}

/** A selection source that also accepts the menu root (the real implementation). */
export interface RootedSelectionSource extends SelectionSource {
  /** Attach the menu's root element (the own-selection exclusion). */
  attachRoot(element: HTMLElement | null): void
}

/** Debounce for keyboard-driven selection changes (drag selection reports on mouseup). */
const SETTLE_MS = 120

/**
 * The real app-level source: `selectionchange` debounced while nothing is
 * held down, an immediate pass on mouseup (the selection is final then), and
 * an unconditional hide on scroll/resize (the cached viewport rect is stale).
 * The menu root is attached by the component's ref callback, so a selection
 * inside the menu never re-arms it.
 * @param win - the host window (injectable for tests).
 * @returns the selection source.
 */
export function createSelectionSource(win: Window, excludeOfficial = false): RootedSelectionSource {
  let root: HTMLElement | null = null
  const own = (node: Node): boolean => root !== null && root.contains(node)
  return {
    start(listener) {
      let mouseDown = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const evaluate = (): void => {
        try {
          listener(classifySelection(win.getSelection(), own, excludeOfficial))
        } catch {
          // The anchor read failed (a host redesign, a detached node): silent
          // disappearance is the documented fallback — never a thrown boot.
          listener(null)
        }
      }
      const schedule = (): void => {
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => { timer = undefined; evaluate() }, SETTLE_MS)
      }
      const onSelectionChange = (): void => {
        if (mouseDown) return // mid-drag: the rect flickers; mouseup reports
        schedule()
      }
      const onMouseDown = (): void => { mouseDown = true }
      const onMouseUp = (): void => {
        mouseDown = false
        // The selection settles after the mouseup handlers — read next tick.
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => { timer = undefined; evaluate() }, 0)
      }
      const hide = (): void => { listener(null) }
      const doc = win.document
      doc.addEventListener('selectionchange', onSelectionChange)
      doc.addEventListener('mousedown', onMouseDown, true)
      doc.addEventListener('mouseup', onMouseUp, true)
      win.addEventListener('scroll', hide, true)
      win.addEventListener('resize', hide)
      return () => {
        if (timer !== undefined) clearTimeout(timer)
        doc.removeEventListener('selectionchange', onSelectionChange)
        doc.removeEventListener('mousedown', onMouseDown, true)
        doc.removeEventListener('mouseup', onMouseUp, true)
        win.removeEventListener('scroll', hide, true)
        win.removeEventListener('resize', hide)
      }
    },
    /** Attach the menu's root element (the own-selection exclusion). */
    attachRoot(element: HTMLElement | null): void { root = element },
  }
}
