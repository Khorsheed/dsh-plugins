/**
 * Whalesong overlay: a fixed-position water-whalesong anchored over the official
 * sidebar whale logo (DOM anchoring, not React — the logo lives inside a
 * single slot that external plugins cannot replace). Anchors verified against
 * the slot-b 0811 snapshot:
 * - expanded sidebar: BrandWordmark inline SVG carries a stable
 *   `<clipPath id="dsh-wordmark-whale-clip">` (ui-primitives BrandWordmark.tsx);
 *   the whale occupies the left 23/182 of the 182×24 viewBox.
 * - collapsed sidebar: FishLogo, `svg[viewBox="0 0 23.16 17.04"]`.
 * Visibility is CSS-driven by the `dsh-whalesong-on` body class (see
 * whalesong.module.css); when neither logo anchor exists the overlay falls back
 * to the collapsed-rail corner with a one-time warning instead of hiding
 * (a hidden fallback made the whalesong silently invisible on older sidebars).
 * @module @khorsheed/dsh-whalesong/client/whalesong-overlay
 */
import css from './whalesong.module.css'

/** Screen rectangle (plain object, jsdom-friendly). */
export interface Rect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** Stable clipPath id inside BrandWordmark's inline SVG (expanded sidebar logo). */
const WORDMARK_CLIP_ID = 'dsh-wordmark-whale-clip'
/** Stable viewBox of the collapsed-sidebar FishLogo (the whole glyph is the whale). */
const FISH_VIEWBOX = '0 0 23.16 17.04'
/** Whale share of the 182-wide BrandWordmark viewBox (left 0–23 segment). */
const WORDMARK_WHALE_FRACTION = 23 / 182
/** Overlay height in px; the container's bottom edge sits on the whale's top. */
const OVERLAY_HEIGHT = 16
/** Number of droplet elements (CSS positions/delays them by nth-child). */
const DROP_COUNT = 3
/**
 * Last-resort anchor (collapsed-rail logo corner): used when neither logo
 * variant is in the DOM — e.g. a deployment whose sidebar build predates the
 * anchor ids. The v1 behavior (stay hidden) made the whalesong silently
 * invisible there (field test 3081: overlay display:none for the whole run).
 */
const FALLBACK_RECT: Rect = { left: 12, top: 6, width: 24, height: 24 }
/** Continuous anchor-missing duration before the fallback warns (startup race tolerance). */
const WARN_GRACE_MS = 5000

/**
 * Locate the sidebar whale on screen.
 * @param doc - document to search.
 * @returns the whale's approximate screen rect, or undefined when neither logo variant is mounted.
 */
export function findWhaleRect(doc: Document): Rect | undefined {
  const wordmark = doc.getElementById(WORDMARK_CLIP_ID)?.closest('svg')
  if (wordmark != null) {
    const rect = wordmark.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width * WORDMARK_WHALE_FRACTION,
      height: rect.height,
    }
  }
  const fish = doc.querySelector(`svg[viewBox="${FISH_VIEWBOX}"]`)
  if (fish != null) {
    const rect = fish.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  }
  return undefined
}

/** Toggle the body class that shows/hides the whalesong animation (CSS does the rest). */
export function setWhalesongActive(doc: Document, active: boolean): void {
  doc.body.classList.toggle('dsh-whalesong-on', active)
}

/** Overlay lifecycle handle. */
export interface WhalesongOverlay {
  /** Force a re-anchor (exposed for tests; observers call it internally). */
  sync(): void
  /** Remove the container and every observer/listener. */
  dispose(): void
}

/**
 * Mount the whalesong overlay into `doc.body`. Position stays glued to the whale
 * through sidebar collapse/expand and window resizes via MutationObserver and
 * window resize; a missing logo uses the fallback corner without errors.
 * @param doc - target document (defaults to the global one).
 * @returns the overlay lifecycle handle.
 */
export function createWhalesongOverlay(doc: Document = document): WhalesongOverlay {
  const container = doc.createElement('div')
  // The module exports every key the CSS file defines; lookups are compile-time constants.
  container.className = css.whalesong!
  container.hidden = true
  for (let i = 0; i < DROP_COUNT; i += 1) {
    const drop = doc.createElement('span')
    drop.className = css.drop!
    container.appendChild(drop)
  }
  doc.body.appendChild(container)

  let missingSince: number | undefined
  let warned = false
  const sync = (): void => {
    let rect = findWhaleRect(doc)
    if (rect === undefined) {
      rect = FALLBACK_RECT
      // Startup race: the plugin often loads before the sidebar renders —
      // warn only when the anchor stays missing past the grace window.
      const now = Date.now()
      if (missingSince === undefined) {
        missingSince = now
      } else if (!warned && now - missingSince >= WARN_GRACE_MS) {
        warned = true
        console.warn('[whalesong] sidebar logo anchor not found; using fallback position')
      }
    } else {
      missingSince = undefined
    }
    const left = `${rect.left + rect.width / 2}px`
    const top = `${rect.top - OVERLAY_HEIGHT}px`
    if (container.hidden) container.hidden = false
    if (container.style.left !== left) container.style.left = left
    if (container.style.top !== top) container.style.top = top
  }

  const win = doc.defaultView
  let scheduled: number | undefined
  let animation = false
  const scheduleSync = (): void => {
    if (scheduled !== undefined || win == null) return
    const run = (): void => { scheduled = undefined; sync() }
    if (typeof win.requestAnimationFrame === 'function') {
      animation = true
      scheduled = win.requestAnimationFrame(run)
    } else {
      animation = false
      scheduled = win.setTimeout(run, 0)
    }
  }
  // Measure after the DOM burst, once per frame; overlay writes do not
  // schedule another measurement of the conversation.
  const observer = new MutationObserver(records => {
    if (records.every(record => container.contains(record.target))) return
    scheduleSync()
  })
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true })
  win?.addEventListener('resize', sync)

  sync()

  return {
    sync,
    dispose() {
      observer.disconnect()
      win?.removeEventListener('resize', sync)
      if (scheduled !== undefined) {
        if (animation) win?.cancelAnimationFrame(scheduled)
        else win?.clearTimeout(scheduled)
      }
      container.remove()
    },
  }
}
