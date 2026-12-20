// Optional UI-process ink while WebKit is busy. Only surface metadata and
// paint acknowledgements cross the bridge. The document stays in the editor.
interface Shell {
  __DSH_MOBILE_SHELL__?: { bridgeVersion: number; capabilities?: readonly string[] }
  webkit?: { messageHandlers?: { dshMobile?: { postMessage(message: unknown): void } } }
}

export function requestPencilReport(report: (value: string) => void): () => void {
  const shell = window as Shell
  const handler = (event: Event) => {
    const values: unknown = (event as CustomEvent).detail
    if (!Array.isArray(values) || values.length !== 5 || !values.every(n => Number.isSafeInteger(n) && n >= 0)) return
    const [areas, contacts, previews, painted, delay] = values
    report(`本页 Pencil · 可写区 ${areas} · 落笔 ${contacts} · 预览 ${previews} · 回执 ${painted} · 原生最大输入延迟 ${delay} ms`)
  }
  if (shell.__DSH_MOBILE_SHELL__?.capabilities?.includes('pencilPreview')) {
    window.addEventListener('dsh-pencil-report', handler)
    try { shell.webkit?.messageHandlers?.dshMobile?.postMessage({ type: 'inkReport', bridgeVersion: 1 }) }
    catch { /* Web-only timing still works. */ }
  }
  return () => window.removeEventListener('dsh-pencil-report', handler)
}

let serial = 0
export function pencilPreview(svg: SVGSVGElement, color: string, width: number, paperWidth: number) {
  const shell = window as Shell
  const bridge = shell.webkit?.messageHandlers?.dshMobile
  if (!bridge || shell.__DSH_MOBILE_SHELL__?.bridgeVersion !== 1
    || !shell.__DSH_MOBILE_SHELL__.capabilities?.includes('pencilPreview')
    || !/^#[0-9a-f]{6}$/i.test(color)) return
  const id = ++serial
  const viewport = window.visualViewport
  const rgb = Number.parseInt(color.slice(1), 16)
  let disposed = false
  let frame: number | undefined
  let last = ''
  const send = (type: string, geometry?: number[]) => {
    if (disposed) return
    try { bridge.postMessage({ bridgeVersion: 1, id, type, rgb, ...(geometry && { geometry }) }) }
    catch { /* The web editor also works without the native surface. */ }
  }
  const update = () => {
    frame = undefined
    if (disposed) return
    const rect = svg.getBoundingClientRect()
    const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0
    const vw = viewport?.width ?? window.innerWidth
    let left = Math.max(x, rect.left), top = Math.max(y, rect.top)
    let right = Math.min(x + vw, rect.right), bottom = Math.min(y + (viewport?.height ?? window.innerHeight), rect.bottom)
    for (let parent = svg.parentElement; parent && right > left && bottom > top; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      if (!/(auto|scroll|hidden|clip)/.test(style.overflowX + style.overflowY)) continue
      const box = parent.getBoundingClientRect()
      if (style.overflowX !== 'visible') { left = Math.max(left, box.left); right = Math.min(right, box.right) }
      if (style.overflowY !== 'visible') { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom) }
    }
    const geometry = !document.hidden && right > left && bottom > top
      ? [left - x, top - y, right - left, bottom - top, vw, width * rect.width / paperWidth] : undefined
    const key = geometry ? [rect.left, rect.top, ...geometry].join(',') : ''
    if (last === key) return
    last = key
    send('inkSurface', geometry)
  }
  const schedule = () => {
    if (!disposed && frame === undefined) frame = requestAnimationFrame(update)
  }
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined
  const intersect = typeof IntersectionObserver === 'function' ? new IntersectionObserver(schedule, { threshold: [0, 0.25, 0.5, 0.75, 1] }) : undefined
  resize?.observe(svg)
  // A header or a previously answered question can move the sheet without
  // scrolling it or changing the SVG dimensions.
  for (let parent = svg.parentElement; parent; parent = parent.parentElement) resize?.observe(parent)
  intersect?.observe(svg)
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  viewport?.addEventListener('resize', schedule)
  viewport?.addEventListener('scroll', schedule)
  document.addEventListener('visibilitychange', update)
  update()
  return {
    painted() {
      if (last) requestAnimationFrame(() => requestAnimationFrame(() => send('inkPainted')))
    },
    dispose() {
      send('inkSurface')
      disposed = true
      if (frame !== undefined) cancelAnimationFrame(frame)
      resize?.disconnect()
      intersect?.disconnect()
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
      document.removeEventListener('visibilitychange', update)
    },
  }
}
