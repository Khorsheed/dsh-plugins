import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { appendHandwritingPage, createHandwritingDocument, HANDWRITING_PAGE_HEIGHT, MAX_HANDWRITING_HEIGHT, nextHandwritingId, type HandwritingDocument, type HandwritingImage, type HandwritingPenStyle, type HandwritingPoint, type HandwritingStroke } from '../model.ts'
import { distance, eraseHandwriting, pointInSvg, removeLastHandwritingPage, type EraserMode } from '../geometry.ts'
import { strokePathOf } from '../render.ts'
import { canDrawWithPointer, pressureForPointer } from '../input.ts'
import { DARK_PAPER_COLOR, HANDWRITING_PREFERENCES_EVENT, loadHandwritingPreferences, saveHandwritingPreferences, type HandwritingEditorTool, type HandwritingPreferences, type HandwritingToolSettings } from '../preferences.ts'
import { activatePencilEditor, deactivatePencilEditor, isActivePencilEditor, nextToolAfterPencilDoubleTap, PENCIL_DOUBLE_TAP_EVENT } from '../pencil.ts'
import { LiveInk } from './liveInk.ts'
import { pencilPreview, requestPencilReport } from './pencilPreview.ts'
import { InkTiming } from './inkTiming.ts'
import css from './HandwritingEditor.module.css'

export interface HandwritingLabels {
  readonly pen: string
  readonly marker: string
  readonly eraser: string
  readonly undo: string
  readonly redo: string
  readonly page: string
  readonly image: string
  readonly precision: string
  readonly standardEraser: string
  readonly strokeEraser: string
  readonly small: string
  readonly medium: string
  readonly large: string
  readonly onlyMarker: string
  readonly clear: string
  readonly pressure: string
  readonly nib: string
  readonly paperColor: string
  readonly extend: string
  readonly removeLastPage: string
  readonly palette: string
  readonly customColor: string
}

const DEFAULT_LABELS: HandwritingLabels = {
  pen: '钢笔', marker: '荧光笔', eraser: '橡皮', undo: '撤销', redo: '重做', page: '页面', image: '图片',
  precision: '精细橡皮擦', standardEraser: '标准橡皮擦', strokeEraser: '笔画橡皮擦', small: '小', medium: '中', large: '大',
  onlyMarker: '仅擦荧光笔', clear: '清空页面', pressure: '压力敏感',
  nib: '笔画粗细', paperColor: '纸张颜色', extend: '增加一页', removeLastPage: '删除最后一页', palette: '替换当前颜色槽', customColor: '自定义颜色',
}

type ToolSettings = HandwritingToolSettings

export interface HandwritingEditorProps {
  readonly document: HandwritingDocument
  readonly onChange: (document: HandwritingDocument) => void
  readonly readOnly?: boolean
  /** Cache finished ink on large papers. The document and exports stay vector-based. */
  readonly cacheInk?: boolean
  /** The caller owns the paper choice even when the sheet is empty. */
  readonly preservePaper?: boolean
  readonly onStrokeActivityChange?: (active: boolean) => void
  readonly onInsertImage?: () => Promise<HandwritingImage | undefined>
  readonly resolveImage?: (src: string) => string | undefined
  readonly labels?: Partial<HandwritingLabels>
}

type EditorTool = HandwritingEditorTool
type Popover = 'pen' | 'marker' | 'eraser' | 'page' | 'palette'

const PEN_STYLE_LABELS: Readonly<Record<HandwritingPenStyle, string>> = { pen: '钢笔', pencil: '铅笔', ballpoint: '圆珠笔' }
const PALETTE = ['#252a33', '#4263eb', '#d64545', '#e3aa32', '#247a50', '#805ad5', '#ec7f3c', '#ffffff']
const PAPER_COLORS = ['#ffffff', '#fff8e7', '#eef5ff', '#20242b']
const ERASER_RADII = [8, 16, 28] as const
const NIB_PRESETS: Readonly<Record<'pen' | 'marker', readonly number[]>> = { pen: [3, 6, 12], marker: [12, 18, 28] }
const ERASER_DESCRIPTIONS: Readonly<Record<EraserMode, string>> = {
  precision: '只擦除橡皮圈覆盖的细小区域',
  standard: '沿拖动轨迹连续擦除一小段',
  stroke: '轻触一下，即可擦除整个连续笔画',
}

function ToolIcon({ kind }: { kind: 'pen' | 'marker' | 'eraser' | 'undo' | 'redo' | 'page' | 'image' }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {kind === 'pen' && <><path d="M4 20l3.2-7.2L16.8 3.2a2.1 2.1 0 013 3L10.2 15.8 4 20z" /><path d="M7.2 12.8l4 4" /></>}
      {kind === 'marker' && <><path d="M5 16L14.5 6.5l3 3L8 19H5v-3z" /><path d="M13 5l3-3 5 5-3 3M4 21h9" /></>}
      {kind === 'eraser' && <><path d="M4 14l9-10a2.4 2.4 0 013.4 0l3.6 3.6a2.4 2.4 0 010 3.4l-8 8H7l-3-3a2.8 2.8 0 010-2z" /><path d="M9 9l7 7M12 19h8" /></>}
      {kind === 'undo' && <><path d="M9 5L4 10l5 5" /><path d="M4 10h9a6 6 0 016 6v2" /></>}
      {kind === 'redo' && <><path d="M15 5l5 5-5 5" /><path d="M20 10h-9a6 6 0 00-6 6v2" /></>}
      {kind === 'page' && <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></>}
      {kind === 'image' && <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8" cy="9" r="1.5" /><path d="M4 17l5-5 4 4 3-3 5 5" /></>}
    </svg>
  )
}

function EraserPreview({ mode }: { mode: EraserMode }): ReactNode {
  const letterA = 'M28 78 L48 24 L68 78 M36 58 H60'
  const letterSmallA = 'M84 58 C84 44 108 44 108 60 C108 74 86 78 84 64 M108 46 V78'
  return (
    <svg className={css.modePreview} data-eraser-preview={mode} viewBox="0 0 140 100" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
        <path d={letterA} />
        <path d={letterSmallA} />
      </g>
      <path
        className={css.previewErased}
        d={mode === 'stroke' ? letterA : mode === 'precision' ? 'M43 40 L48 24' : 'M38 56 L48 24 L55 46'}
        fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"
      />
      <circle className={css.previewCircle} cx="45" cy="36" r={mode === 'precision' ? 10 : 16} />
    </svg>
  )
}

function defaultInkForPaper(paperColor: string, color: string): string {
  if (paperColor === DARK_PAPER_COLOR && color === '#252a33') return '#f5f5f5'
  if (paperColor !== DARK_PAPER_COLOR && color === '#f5f5f5') return '#252a33'
  return color
}

function PenPreview({ settings, marker, color }: { settings: ToolSettings; marker: boolean; color: string }): ReactNode {
  return (
    <svg className={css.penPreview} viewBox="0 0 224 64" aria-hidden="true">
      <path
        d="M12 36 C44 4 76 60 108 32 S172 8 212 32"
        fill="none" stroke={color} strokeOpacity={marker ? 0.3 : settings.penStyle === 'pencil' ? 0.68 : 0.94}
        strokeWidth={Math.min(24, settings.size)} strokeLinecap="round"
      />
    </svg>
  )
}

function inkOpacity(stroke: HandwritingStroke): number {
  return inkOpacityFor(stroke.tool, stroke.penStyle)
}

function inkOpacityFor(tool: HandwritingStroke['tool'], style: HandwritingStroke['penStyle']): number {
  return tool === 'marker' ? 0.3 : style === 'pencil' ? 0.68 : 0.94
}

const finishedOutlines = new WeakMap<HandwritingStroke, string>()

const StrokePath = memo(function StrokePath({ stroke }: { stroke: HandwritingStroke }): ReactNode {
  return <path d={finishedOutlines.get(stroke) ?? strokePathOf(stroke)} fill={stroke.color} fillOpacity={inkOpacity(stroke)} />
})

const CommittedStrokes = memo(function CommittedStrokes({ strokes }: { strokes: readonly HandwritingStroke[] }): ReactNode {
  return <>{strokes.map(stroke => <StrokePath key={stroke.id} stroke={stroke} />)}</>
})

// The SVG handles pointer input and fallback rendering. Keep the backing store
// bounded on tall papers and reuse the exact export geometry on repaint.
const outlines = new WeakMap<HandwritingStroke, Path2D>()
function InkBacking({ document, fallback }: { document: HandwritingDocument; fallback: () => void }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null)
  const painted = useRef<HandwritingDocument>(undefined)
  const { width, height, strokes } = document
  const scale = Math.min(2, 8192 / height, Math.sqrt(4_000_000 / (width * height)))
  useLayoutEffect(() => {
    const node = canvas.current!
    node.addEventListener('contextlost', fallback)
    return () => { node.removeEventListener('contextlost', fallback) }
  }, [fallback])
  useLayoutEffect(() => {
    const node = canvas.current!
    try {
      const ctx = node.getContext('2d')
      if (!ctx) { fallback(); return }
      const previous = painted.current
      const append = previous !== undefined && previous.width === width && previous.height === height
        && previous.strokes.length <= strokes.length && previous.strokes.every((stroke, i) => stroke === strokes[i])
      ctx.setTransform(node.width / width, 0, 0, node.height / height, 0, 0)
      if (!append) ctx.clearRect(0, 0, width, height)
      for (let i = append ? previous.strokes.length : 0; i < strokes.length; i++) {
        const stroke = strokes[i]!
        let path = outlines.get(stroke)
        if (path === undefined) {
          path = new Path2D(finishedOutlines.get(stroke) ?? strokePathOf(stroke))
          outlines.set(stroke, path)
        }
        ctx.fillStyle = stroke.color
        ctx.globalAlpha = inkOpacity(stroke)
        ctx.fill(path)
      }
      painted.current = document
    } catch {
      fallback()
    }
  }, [document, fallback, height, strokes, width])
  // A lost GPU surface may still report the requested fillStyle. Check one
  // opaque white-pen sample after a pause, at most once per backing. A bad
  // raster falls back to the original vectors without changing the answer.
  const checked = useRef(false)
  useEffect(() => {
    if (checked.current || document.paperColor !== DARK_PAPER_COLOR) return
    const stroke = strokes.at(-1)
    if (stroke?.rendering !== 'direct' || stroke.tool !== 'pen' || inkOpacity(stroke) < 0.9
      || !['#f5f5f5', '#ffffff'].includes(stroke.color.toLowerCase())) return
    const point = stroke.points[Math.floor(stroke.points.length / 2)]
    if (!point || point.x < 0 || point.y < 0 || point.x >= width || point.y >= height) return
    const timer = window.setTimeout(() => {
      const node = canvas.current
      if (!node || painted.current !== document || window.document.hidden) return
      checked.current = true
      try {
        const ctx = node.getContext('2d')
        if (!ctx) return
        const pixel = ctx.getImageData(Math.floor(point.x * node.width / width), Math.floor(point.y * node.height / height), 1, 1).data
        if (pixel[3]! > 220 && Math.max(pixel[0]!, pixel[1]!, pixel[2]!) < 80) fallback()
      } catch { /* A browser may disallow canvas readback. */ }
    }, 400)
    return () => window.clearTimeout(timer)
  }, [document, fallback, height, strokes, width])
  return <canvas ref={canvas} aria-hidden="true" className={css.backing} width={Math.floor(width * scale)} height={Math.floor(height * scale)} />
}

export function HandwritingEditor(props: HandwritingEditorProps): ReactNode {
  const labels = { ...DEFAULT_LABELS, ...props.labels }
  const [initial] = useState(loadHandwritingPreferences)
  const [document, setDocument] = useState(props.document)
  const [surfaceVersion, setSurfaceVersion] = useState(0)
  const [canvasFailed, setCanvasFailed] = useState(false)
  const showSvg = useCallback(() => { setCanvasFailed(true) }, [])
  const cached = props.cacheInk === true && !canvasFailed && document.images.length === 0 && typeof Path2D === 'function'
  const [tool, setTool] = useState<EditorTool>(initial.tool)
  const toolRef = useRef(initial.tool)
  const [settings, setSettings] = useState(initial.tools)
  const [popover, setPopover] = useState<Popover | undefined>()
  const [popoverStyle, setPopoverStyle] = useState<{ left: number; top: number; arrow: number }>()
  const [eraserMode, setEraserMode] = useState<EraserMode>(initial.eraserMode)
  const [eraserRadius, setEraserRadius] = useState(initial.eraserRadius)
  const [onlyMarker, setOnlyMarker] = useState(initial.onlyMarker)
  const [zoom, setZoom] = useState(initial.zoom)
  const [busy, setBusy] = useState(false)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const newPageStart = useRef<number>(undefined)
  const touchScroll = useRef<{ id: number; y: number; moving: boolean }>(undefined)
  const svgRef = useRef<SVGSVGElement>(null)
  const liveCanvas = useRef<HTMLCanvasElement>(null)
  const preview = useRef<LiveInk>(undefined)
  const timing = useRef<InkTiming>(undefined)
  const [diagnostics, setDiagnostics] = useState<string>()
  const [pencilReport, setPencilReport] = useState<string>()
  useEffect(() => {
    if (!diagnostics) return
    const dispose = requestPencilReport(setPencilReport)
    const reset = () => setDiagnostics(undefined)
    window.document.addEventListener('visibilitychange', reset)
    return () => {
      dispose()
      setPencilReport(undefined)
      window.document.removeEventListener('visibilitychange', reset)
    }
  }, [diagnostics])
  const immediateInk = useRef<SVGGElement>(null)
  const livePath = useRef<SVGPathElement>(undefined)
  const finishedPaths = useRef<SVGPathElement[]>([])
  const toolbarRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<HandwritingStroke>(undefined)
  const livePointsRef = useRef<HandwritingPoint[]>([])
  const pendingPointsRef = useRef<HandwritingPoint[]>([])
  const frameRef = useRef<number>(undefined)
  const rectRef = useRef<DOMRect>(undefined)
  const pointerRef = useRef<number>(undefined)
  const pointerKind = useRef<string>(undefined)
  const captureCheck = useRef<number>(undefined)
  const interrupted = useRef<() => void>(() => {})
  const pointerToolRef = useRef<EditorTool>(undefined)
  const strokeActivity = useRef(props.onStrokeActivityChange)
  strokeActivity.current = props.onStrokeActivityChange
  const documentRef = useRef(document)
  documentRef.current = document
  const eraserOptionsRef = useRef({ mode: eraserMode, radius: eraserRadius, onlyMarker })
  eraserOptionsRef.current = { mode: eraserMode, radius: eraserRadius, onlyMarker }
  const eraserCursorRef = useRef<SVGCircleElement>(null)
  const past = useRef<HandwritingDocument[]>([])
  const future = useRef<HandwritingDocument[]>([])
  const beforeErasing = useRef<HandwritingDocument>(undefined)
  const lastEraserPoint = useRef<HandwritingPoint>(undefined)
  const emitted = useRef(document)
  const editorId = useRef(Symbol('handwriting'))
  const previousTool = useRef<'pen' | 'marker'>(initial.tool === 'marker' ? 'marker' : 'pen')
  const [historyVersion, setHistoryVersion] = useState(0)
  const activeKind = tool === 'marker' ? 'marker' : 'pen'
  const liveScale = Math.min(2, 8192 / document.height, Math.sqrt(1_200_000 / (document.width * document.height)))
  const active = settings[activeKind]
  const activeColor = defaultInkForPaper(document.paperColor, active.colors[active.slot]!)
  const nativeInk = useRef<ReturnType<typeof pencilPreview>>(undefined)
  useLayoutEffect(() => {
    if (!props.cacheInk || props.readOnly || tool !== 'pen' || popover || !svgRef.current) return
    const scale = active.penStyle === 'pencil' ? 0.75 : active.penStyle === 'ballpoint' ? 0.85 : 1
    nativeInk.current = pencilPreview(svgRef.current, activeColor, active.size * scale, document.width)
    return () => { nativeInk.current?.dispose(); nativeInk.current = undefined }
  }, [props.cacheInk, props.readOnly, tool, popover, activeColor, active.size, active.penStyle, document.width, zoom])
  const eraserSizeNames = [labels.small, labels.medium, labels.large]
  const showEraserSizes = tool === 'eraser' && eraserMode !== 'stroke'

  const trackInput = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (!props.cacheInk) return
    if (!timing.current) {
      timing.current = new InkTiming()
      timing.current.begin()
    }
    timing.current.sample(event.timeStamp)
  }
  useEffect(() => () => {
    timing.current?.dispose()
    timing.current = undefined
  }, [])

  const updateTool = useCallback((next: EditorTool): void => {
    if (toolRef.current === next) return
    // Pointer events can arrive before React commits the toolbar.
    toolRef.current = next
    if (next !== 'eraser') previousTool.current = next
    eraserCursorRef.current?.setAttribute('visibility', 'hidden')
    setTool(next)
  }, [])

  useEffect(() => {
    eraserCursorRef.current?.setAttribute('visibility', 'hidden')
  }, [eraserMode])

  useLayoutEffect(() => {
    if (props.readOnly === true) return
    const id = editorId.current
    activatePencilEditor(id)
    const doubleTap = (event: Event): void => {
      const version = (event as CustomEvent<{ version?: unknown }>).detail?.version
      if (version !== 1 || !isActivePencilEditor(id)) return
      const next = nextToolAfterPencilDoubleTap(toolRef.current, previousTool.current)
      // The next contact and the visible tool indicator use the same selection.
      flushSync(() => {
        updateTool(next)
        setPopover(undefined)
      })
      saveHandwritingPreferences({ tool: next })
    }
    window.addEventListener(PENCIL_DOUBLE_TAP_EVENT, doubleTap)
    return () => {
      window.removeEventListener(PENCIL_DOUBLE_TAP_EVENT, doubleTap)
      deactivatePencilEditor(id)
    }
  }, [props.readOnly, updateTool])

  useEffect(() => {
    if (props.document !== emitted.current) {
      emitted.current = props.document
      setDocument(props.document)
      past.current = []
      future.current = []
      setHistoryVersion(value => value + 1)
    }
  }, [props.document])

  useLayoutEffect(() => {
    // A finished path stays visible until React has committed the same document.
    if (document !== emitted.current) return
    if (!liveRef.current && preview.current) {
      preview.current.clear()
      preview.current = undefined
    }
    for (const path of finishedPaths.current) path.remove()
    finishedPaths.current = []
  }, [document])

  useLayoutEffect(() => {
    const start = newPageStart.current
    if (start === undefined) return
    newPageStart.current = undefined
    const scroller = scrollerRef.current
    const svg = svgRef.current
    if (scroller === null || svg === null) return
    const paper = svg.getBoundingClientRect()
    scroller.scrollTop += paper.top - scroller.getBoundingClientRect().top + paper.height * start / document.height
  }, [document.height])

  useEffect(() => () => {
    window.clearInterval(captureCheck.current)
    if (pointerRef.current !== undefined) strokeActivity.current?.(false)
    if (frameRef.current === undefined) return
    if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frameRef.current)
    else window.clearTimeout(frameRef.current)
  }, [])

  useEffect(() => {
    if (props.preservePaper) return
    const preferences = loadHandwritingPreferences()
    if (document.strokes.length === 0 && document.images.length === 0 && (document.background !== preferences.background || document.paperColor !== preferences.paperColor)) {
      const next = { ...document, background: preferences.background, paperColor: preferences.paperColor }
      emitted.current = next
      setDocument(next)
      props.onChange(next)
    }
  }, [])

  useEffect(() => {
    const apply = (event: Event): void => {
      const next = (event as CustomEvent<HandwritingPreferences>).detail
      updateTool(next.tool)
      setSettings(next.tools)
      setEraserMode(next.eraserMode)
      setEraserRadius(next.eraserRadius)
      setOnlyMarker(next.onlyMarker)
      setZoom(next.zoom)
    }
    window.addEventListener(HANDWRITING_PREFERENCES_EVENT, apply)
    return () => { window.removeEventListener(HANDWRITING_PREFERENCES_EVENT, apply) }
  }, [updateTool])

  useEffect(() => {
    if (popover === undefined) return
    const outside = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && !popoverRef.current?.contains(target) && !toolbarRef.current?.contains(target)) setPopover(undefined)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPopover(undefined)
    }
    window.document.addEventListener('pointerdown', outside, true)
    window.document.addEventListener('keydown', escape)
    return () => {
      window.document.removeEventListener('pointerdown', outside, true)
      window.document.removeEventListener('keydown', escape)
    }
  }, [popover])

  const emit = (next: HandwritingDocument, record = true): void => {
    if (record) {
      past.current = [...past.current.slice(-59), documentRef.current]
      future.current = []
      setHistoryVersion(value => value + 1)
    }
    emitted.current = next
    documentRef.current = next
    setDocument(next)
    props.onChange(next)
  }

  const currentSettings = (kind: 'pen' | 'marker', patch: Partial<ToolSettings>): void => {
    const tools = { ...settings, [kind]: { ...settings[kind], ...patch } }
    setSettings(tools)
    saveHandwritingPreferences({ tools })
  }

  const positionPopover = (kind: Popover, anchor: HTMLElement): void => {
    const rect = anchor.getBoundingClientRect()
    const left = Math.max(8, Math.min(window.innerWidth - 283, rect.left + rect.width / 2 - 24))
    const top = Math.max(8, Math.min(window.innerHeight - 520, rect.bottom + 8))
    setPopoverStyle({ left, top, arrow: Math.max(8, rect.left + rect.width / 2 - left - 5) })
    setPopover(kind)
  }

  const togglePopover = (kind: Popover, anchor: HTMLElement): void => {
    if (popover === kind) { setPopover(undefined); return }
    positionPopover(kind, anchor)
  }

  const longPressState = useRef<{ timer: number | undefined; x: number; y: number; fired: boolean }>(undefined)
  const cancelLongPress = (reset: boolean): void => {
    const current = longPressState.current
    if (current?.timer !== undefined) window.clearTimeout(current.timer)
    if (reset) longPressState.current = undefined
    else if (current !== undefined) current.timer = undefined
  }
  const consumeLongPress = (): boolean => {
    const fired = longPressState.current?.fired === true
    longPressState.current = undefined
    return fired
  }
  const longPressHandlers = (kind: Popover, slot?: number) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>): void => {
      if (event.button !== 0) return
      const anchor = event.currentTarget
      cancelLongPress(true)
      const press = { timer: undefined as number | undefined, x: event.clientX, y: event.clientY, fired: false }
      longPressState.current = press
      press.timer = window.setTimeout(() => {
        press.fired = true
        if (kind === 'pen' || kind === 'marker' || kind === 'eraser') {
          updateTool(kind)
          saveHandwritingPreferences({ tool: kind })
        }
        if (slot !== undefined) currentSettings(activeKind, { slot })
        positionPopover(kind, anchor)
      }, 450)
    },
    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>): void => {
      const current = longPressState.current
      if (current !== undefined && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10) cancelLongPress(true)
    },
    onPointerUp: () => { cancelLongPress(false) },
    onPointerCancel: () => { cancelLongPress(true) },
    onPointerLeave: () => { cancelLongPress(true) },
  })

  const chooseTool = (next: EditorTool, anchor: HTMLElement): void => {
    if (consumeLongPress()) return
    if (next === toolRef.current) { togglePopover(next, anchor); return }
    updateTool(next)
    saveHandwritingPreferences({ tool: next })
    setPopover(undefined)
  }

  const chooseEraserRadius = (radius: number): void => {
    setEraserRadius(radius)
    saveHandwritingPreferences({ eraserRadius: radius })
  }

  const chooseSlot = (slot: number, anchor: HTMLElement): void => {
    if (consumeLongPress()) return
    if (active.slot === slot) { togglePopover('palette', anchor); return }
    currentSettings(activeKind, { slot })
    setPopover(undefined)
  }

  const replaceColor = (value: string): void => {
    const colors = active.colors.map((color, index) => index === active.slot ? value : color) as ToolSettings['colors']
    currentSettings(activeKind, { colors })
    setPopover(undefined)
  }

  const choosePaperColor = (value: string): void => {
    if (value === DARK_PAPER_COLOR && document.strokes.length === 0 && document.images.length === 0 && active.colors[active.slot] === '#252a33') {
      const colors = active.colors.map((color, index) => index === active.slot ? '#f5f5f5' : color) as ToolSettings['colors']
      currentSettings(activeKind, { colors })
    }
    saveHandwritingPreferences({ paperColor: value })
    emit({ ...document, paperColor: value })
    setPopover(undefined)
  }

  const addPage = (): void => {
    const current = documentRef.current
    const next = appendHandwritingPage(current)
    if (next.height > current.height) {
      newPageStart.current = current.height
      emit(next)
    }
    setPopover(undefined)
  }

  const removeLastPage = (): void => {
    const current = documentRef.current
    const next = removeLastHandwritingPage(current)
    if (next !== current) emit(next)
    setPopover(undefined)
  }

  const pointOf = (event: ReactPointerEvent<SVGSVGElement> | PointerEvent): HandwritingPoint => {
    const svg = svgRef.current!
    const currentDocument = documentRef.current
    const pointerTool = pointerToolRef.current ?? toolRef.current
    const pressure = settings[pointerTool === 'marker' ? 'marker' : 'pen'].pressure
    const point = pointInSvg(svg, event.clientX, event.clientY, pressureForPointer(event, pressure), rectRef.current ?? svg.getBoundingClientRect())
    return { ...point, x: Math.max(0, Math.min(currentDocument.width, point.x)), y: Math.max(0, Math.min(currentDocument.height, point.y)) }
  }

  const hideCursor = (): void => { eraserCursorRef.current?.setAttribute('visibility', 'hidden') }

  // The page can move under a captured pointer. Read layout once per eraser
  // event, never per coalesced sample. Don't erase across a scroll or zoom.
  const refreshEraserRect = (svg: SVGSVGElement): void => {
    if (pointerToolRef.current !== 'eraser') return
    const previous = rectRef.current
    const next = svg.getBoundingClientRect()
    if (previous && (previous.left !== next.left || previous.top !== next.top
      || previous.width !== next.width || previous.height !== next.height)) {
      flushPending()
      lastEraserPoint.current = undefined
    }
    rectRef.current = next
  }

  const updateEraserCursor = (event: ReactPointerEvent<SVGSVGElement>, sample?: HandwritingPoint): void => {
    const circle = eraserCursorRef.current
    if (circle === null) return
    if (toolRef.current !== 'eraser' || eraserMode === 'stroke' || event.pointerType === 'touch' || props.readOnly === true) {
      circle.setAttribute('visibility', 'hidden')
      return
    }
    const point = sample ?? pointOf(event)
    circle.setAttribute('cx', String(point.x))
    circle.setAttribute('cy', String(point.y))
    circle.setAttribute('visibility', 'visible')
  }

  const eraseAlong = (points: readonly HandwritingPoint[]): void => {
    const options = eraserOptionsRef.current
    const original = documentRef.current
    let next = original
    let previous = lastEraserPoint.current
    for (const point of points) {
      if (previous === undefined) {
        next = eraseHandwriting(next, point, options).document
      } else {
        // Overlap the eraser circles even when WebKit coalesces a fast move.
        const steps = Math.ceil(distance(previous, point) / (options.radius / 2))
        for (let step = 1; step <= steps; step += 1) {
          const progress = step / steps
          const sample = {
            x: previous.x + (point.x - previous.x) * progress,
            y: previous.y + (point.y - previous.y) * progress,
            pressure: point.pressure,
          }
          next = eraseHandwriting(next, sample, options).document
        }
      }
      previous = point
    }
    lastEraserPoint.current = previous
    if (next === original) return
    beforeErasing.current ??= original
    documentRef.current = next
    setDocument(next)
  }

  const drawSvg = (stroke: HandwritingStroke): void => {
    const layer = immediateInk.current
    if (layer !== null) {
      const path = layer.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('fill', stroke.color)
      path.setAttribute('fill-opacity', String(inkOpacity(stroke)))
      path.setAttribute('d', strokePathOf(stroke))
      layer.append(path)
      livePath.current = path
    }
  }

  const fallbackLive = useCallback(() => {
    preview.current = undefined
    if (liveRef.current && !livePath.current) drawSvg(liveRef.current)
    showSvg()
  }, [showSvg])
  useLayoutEffect(() => {
    const canvas = liveCanvas.current
    if (!canvas) return
    canvas.addEventListener('contextlost', fallbackLive)
    return () => { canvas.removeEventListener('contextlost', fallbackLive) }
  }, [cached, fallbackLive, surfaceVersion])

  const flushPending = (publish = true): void => {
    const pending = pendingPointsRef.current
    if (pending.length === 0) return
    pendingPointsRef.current = []
    if (pointerToolRef.current === 'eraser') {
      eraseAlong(pending)
      return
    }
    const current = liveRef.current
    if (current === undefined) return
    const points = livePointsRef.current
    const minStep = current.rendering === 'direct' ? 0.65 : 2.2
    let changed = false
    for (const point of pending) {
      if (distance(point, points[points.length - 1]!) < minStep) continue
      points.push(point)
      changed = true
    }
    if (!changed || !publish) return
    if (preview.current) {
      try { preview.current.paint(current) } catch { fallbackLive() }
    } else livePath.current?.setAttribute('d', strokePathOf(current))
  }

  const scheduleFlush = (): void => {
    if (frameRef.current !== undefined) return
    const flush = (): void => {
      frameRef.current = undefined
      flushPending()
    }
    frameRef.current = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(flush)
      : window.setTimeout(flush, 16)
  }

  const cancelScheduledFlush = (): void => {
    if (frameRef.current !== undefined) {
      if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frameRef.current)
      else window.clearTimeout(frameRef.current)
      frameRef.current = undefined
    }
    flushPending(false)
  }

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (!canDrawWithPointer(event.nativeEvent)) {
      if (pointerRef.current === undefined) hideCursor()
      if (event.isPrimary && pointerRef.current === undefined) {
        touchScroll.current = { id: event.pointerId, y: event.clientY, moving: false }
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      return
    }
    if (props.readOnly === true || event.button !== 0) return
    if (pointerRef.current !== undefined) {
      // WebKit can release capture without delivering up/cancel/lostcapture.
      // A new primary Pencil contact cannot continue the previous stroke.
      if (event.pointerType !== 'pen' || pointerKind.current !== 'pen'
        || (!event.isPrimary && event.currentTarget.hasPointerCapture?.(pointerRef.current) !== false)) return
      interrupted.current()
    }
    touchScroll.current = undefined
    trackInput(event)
    event.preventDefault()
    const pointerTool = toolRef.current
    const svg = event.currentTarget
    const id = event.pointerId
    // A queued down may arrive after the physical contact already ended.
    try { svg.setPointerCapture(id) } catch { /* Still accept the queued samples. */ }
    pointerRef.current = id
    pointerKind.current = event.pointerType
    if (event.pointerType === 'pen' && typeof svg.hasPointerCapture === 'function') {
      captureCheck.current = window.setInterval(() => {
        if (pointerRef.current === id && !svg.hasPointerCapture(id)) interrupted.current()
      }, 300)
    }
    pointerToolRef.current = pointerTool
    strokeActivity.current?.(true)
    rectRef.current = event.currentTarget.getBoundingClientRect()
    pendingPointsRef.current = []
    const point = pointOf(event)
    updateEraserCursor(event, point)
    if (pointerTool === 'eraser') {
      lastEraserPoint.current = undefined
      eraseAlong([point])
      return
    }
    livePointsRef.current = [point]
    const nib = settings[pointerTool]
    // Freeze the displayed swatch for the stroke, including the Pencil handoff.
    const color = pointerTool === activeKind ? activeColor : defaultInkForPaper(document.paperColor, nib.colors[nib.slot]!)
    const stroke: HandwritingStroke = {
      id: nextHandwritingId('s'), tool: pointerTool, color, size: nib.size,
      penStyle: nib.penStyle, points: livePointsRef.current,
      ...(pointerTool === 'pen' ? { rendering: 'direct' } : {}),
    }
    liveRef.current = stroke
    const canvas = liveCanvas.current
    if (canvas) {
      try {
        const ctx = canvas.getContext('2d')
        if (ctx) {
          preview.current?.clear()
          preview.current = new LiveInk(ctx, documentRef.current.width, documentRef.current.height)
          preview.current.paint(stroke)
          return
        }
      } catch { /* Older WebViews may lack Path2D.addPath. */ }
      fallbackLive()
      return
    }
    drawSvg(stroke)
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (event.pointerType === 'touch') {
      const drag = touchScroll.current
      const scroller = scrollerRef.current
      if (drag?.id !== event.pointerId || scroller === null) return
      const distance = drag.y - event.clientY
      if (!drag.moving && Math.abs(distance) < 8) return
      scroller.scrollTop += distance
      drag.y = event.clientY
      drag.moving = true
      return
    }
    if (pointerRef.current === undefined) { updateEraserCursor(event); return }
    if (pointerRef.current !== event.pointerId || props.readOnly === true) return
    refreshEraserRect(event.currentTarget)
    event.preventDefault()
    trackInput(event)
    const native = event.nativeEvent
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
    const samples = coalesced.length > 0 ? coalesced : [native]
    for (const sample of samples) pendingPointsRef.current.push(pointOf(sample as PointerEvent))
    if (pointerToolRef.current === 'eraser') updateEraserCursor(event, pendingPointsRef.current.at(-1))
    if (preview.current && liveRef.current?.rendering === 'direct') flushPending()
    else scheduleFlush()
  }

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (touchScroll.current?.id === event.pointerId) touchScroll.current = undefined
    if (pointerRef.current !== event.pointerId) return
    trackInput(event)
    if (event.type === 'pointerup') refreshEraserRect(event.currentTarget)
    if (event.type === 'pointerup' && event.pointerType === 'mouse') updateEraserCursor(event)
    else hideCursor()
    finishGesture(event.type === 'pointerup' ? pointOf(event) : undefined)
  }

  const finishGesture = (end?: HandwritingPoint): void => {
    const activeTool = pointerToolRef.current
    const kind = pointerKind.current
    pointerKind.current = undefined
    window.clearInterval(captureCheck.current)
    captureCheck.current = undefined
    if (activeTool === 'eraser' && end !== undefined) pendingPointsRef.current.push(end)
    const paintedPointCount = livePointsRef.current.length
    cancelScheduledFlush()
    pointerRef.current = undefined
    pointerToolRef.current = undefined
    rectRef.current = undefined
    strokeActivity.current?.(false)
    if (activeTool === 'eraser') {
      lastEraserPoint.current = undefined
      const previous = beforeErasing.current
      beforeErasing.current = undefined
      if (previous !== undefined) {
        past.current = [...past.current.slice(-59), previous]
        future.current = []
        emit(documentRef.current, false)
        setHistoryVersion(value => value + 1)
      }
      return
    }
    const current = liveRef.current
    liveRef.current = undefined
    const path = livePath.current
    livePath.current = undefined
    if (current === undefined) return
    const sampled = [...livePointsRef.current]
    livePointsRef.current = []
    // A fast stroke can lift before a move event arrives. Keep the release position
    // and carry forward the last contact pressure, since release pressure is zero.
    const last = sampled.at(-1)
    if (end !== undefined && last !== undefined && distance(end, last) >= 0.5) {
      sampled.push({ ...end, pressure: last.pressure })
    }
    const points = current.rendering !== 'direct' && sampled.length === 1 && sampled[0] !== undefined
      ? [sampled[0], { ...sampled[0], x: sampled[0].x + 0.1 }]
      : sampled
    const stroke = { ...current, points }
    if (preview.current) {
      // The same path reaches the backing in the next layout effect. No
      // second pass over the samples, even if the lift adds the final point.
      try { outlines.set(stroke, preview.current.paint(stroke)) } catch { fallbackLive() }
    }
    if (path !== undefined) {
      // Reuse the visible outline when lifting the pen added no samples.
      const paintedOutline = points.length === paintedPointCount ? path.getAttribute('d') : null
      const outline = paintedOutline ?? strokePathOf(stroke)
      if (paintedOutline === null) path.setAttribute('d', outline)
      finishedOutlines.set(stroke, outline)
      finishedPaths.current.push(path)
    }
    emit({ ...documentRef.current, strokes: [...documentRef.current.strokes, stroke] })
    if (activeTool === 'pen' && kind === 'pen' && end !== undefined) nativeInk.current?.painted()
  }

  useLayoutEffect(() => {
    interrupted.current = () => {
      if (pointerRef.current === undefined) return
      hideCursor()
      finishGesture()
    }
  })
  useLayoutEffect(() => {
    // A suspended WebView can lose its backing pixels without contextlost.
    // Rebuild both raster layers once from vector ink, preserving undo and the input SVG.
    let suspended = false
    const suspend = () => {
      suspended = true
      interrupted.current()
    }
    const resume = () => {
      if (!suspended || window.document.hidden) return
      suspended = false
      if (!cached || pointerRef.current !== undefined) return
      preview.current = undefined
      setSurfaceVersion(version => version + 1)
    }
    const visibility = () => { if (window.document.hidden) suspend(); else resume() }
    window.addEventListener('pagehide', suspend, true)
    window.addEventListener('pageshow', resume, true)
    window.document.addEventListener('visibilitychange', visibility, true)
    return () => {
      window.removeEventListener('pagehide', suspend, true)
      window.removeEventListener('pageshow', resume, true)
      window.document.removeEventListener('visibilitychange', visibility, true)
    }
  }, [cached])

  const undo = (): void => {
    const previous = past.current.at(-1)
    if (previous === undefined) return
    past.current = past.current.slice(0, -1)
    future.current = [...future.current, document]
    emitted.current = previous
    documentRef.current = previous
    setDocument(previous)
    props.onChange(previous)
    setHistoryVersion(value => value + 1)
  }

  const redo = (): void => {
    const next = future.current.at(-1)
    if (next === undefined) return
    future.current = future.current.slice(0, -1)
    past.current = [...past.current, document]
    emitted.current = next
    documentRef.current = next
    setDocument(next)
    props.onChange(next)
    setHistoryVersion(value => value + 1)
  }

  const insertImage = async (): Promise<void> => {
    if (props.onInsertImage === undefined || busy) return
    setBusy(true)
    try {
      const image = await props.onInsertImage()
      if (image !== undefined) emit({ ...document, images: [...document.images, image] })
    } finally {
      setBusy(false)
    }
  }

  const colors = active.colors.map((color, index) => (
    <button
      key={index} type="button" className={css.color} style={{ background: active.slot === index ? activeColor : color }} data-active={active.slot === index || undefined}
      aria-label={`颜色槽 ${index + 1}`} aria-pressed={active.slot === index} disabled={props.readOnly}
      onClick={event => { chooseSlot(index, event.currentTarget) }} {...longPressHandlers('palette', index)}
    />
  ))

  const renderPopover = (): ReactNode => {
    if (popover === undefined) return null
    const eraserLabels: Readonly<Record<EraserMode, string>> = { precision: labels.precision, standard: labels.standardEraser, stroke: labels.strokeEraser }
    const style = popoverStyle === undefined ? undefined : { left: popoverStyle.left, top: popoverStyle.top, ['--arrow' as string]: `${popoverStyle.arrow}px` }
    return (
      <div ref={popoverRef} className={css.popover} style={style} data-popover={popover}>
        {(popover === 'pen' || popover === 'marker') && (
          <>
            <strong>{popover === 'pen' ? labels.pen : labels.marker}</strong>
            <PenPreview settings={active} marker={popover === 'marker'} color={activeColor} />
            {popover === 'pen' && <div className={css.choices}>{(['pen', 'pencil', 'ballpoint'] as const).map(value => <button key={value} type="button" data-active={active.penStyle === value || undefined} onClick={() => { currentSettings('pen', { penStyle: value }) }}>{PEN_STYLE_LABELS[value]}</button>)}</div>}
            <div className={css.settingRow}><span>{labels.nib}</span><b>{active.size} px</b></div>
            <div className={`${css.choices} ${css.nibChoices}`}>{NIB_PRESETS[activeKind]!.map(size => (
              <button key={size} type="button" data-active={active.size === size || undefined} aria-label={`${labels.nib} ${size} px`} aria-pressed={active.size === size} onClick={() => { currentSettings(activeKind, { size }) }}>
                <span className={css.nibChoiceLine} style={{ height: `${Math.max(1, Math.min(10, size))}px` }} />
              </button>
            ))}</div>
            <div className={css.nibRange}>
              <svg className={css.nibRangeTrack} viewBox="0 0 240 28" preserveAspectRatio="none" aria-hidden="true"><path d="M0 13 L240 5 V23 L0 15 Z" fill="currentColor" /></svg>
              <input aria-label={labels.nib} type="range" min={1} max={32} step={1} value={active.size} onChange={event => { currentSettings(activeKind, { size: Number(event.target.value) }) }} />
            </div>
            <label>{labels.pressure}<b>{Math.round(active.pressure * 100)}%</b><input aria-label={labels.pressure} type="range" min={0} max={1} step={0.05} value={active.pressure} onChange={event => { currentSettings(activeKind, { pressure: Number(event.target.value) }) }} /></label>
            <div className={css.colorRow}>{colors}</div>
          </>
        )}
        {popover === 'eraser' && (
          <>
            <strong>{eraserLabels[eraserMode]}</strong>
            <EraserPreview mode={eraserMode} />
            <div className={css.choices}>{(['precision', 'standard', 'stroke'] as const).map(value => (
              <button key={value} type="button" data-active={eraserMode === value || undefined} aria-pressed={eraserMode === value} onClick={() => { setEraserMode(value); saveHandwritingPreferences({ eraserMode: value }) }}>
                {eraserLabels[value]}
              </button>
            ))}</div>
            <p className={css.toolHint}>{ERASER_DESCRIPTIONS[eraserMode]}</p>
            {eraserMode !== 'stroke' && (
              <>
                <div className={css.settingRow}><span>{labels.eraser}大小</span><b>{eraserRadius} px</b></div>
                <div className={css.choices} aria-label={`${labels.eraser}大小`}>{ERASER_RADII.map((radius, index) => (
                  <button key={radius} type="button" data-active={eraserRadius === radius || undefined} aria-pressed={eraserRadius === radius} onClick={() => { chooseEraserRadius(radius) }}>
                    {eraserSizeNames[index]}
                  </button>
                ))}</div>
                <div className={css.nibRange}>
                  <svg className={css.nibRangeTrack} viewBox="0 0 240 28" preserveAspectRatio="none" aria-hidden="true"><path d="M0 13 L240 5 V23 L0 15 Z" fill="currentColor" /></svg>
                  <input aria-label={`${labels.eraser}大小`} type="range" min={4} max={100} step={1} value={eraserRadius} onChange={event => { chooseEraserRadius(Number(event.target.value)) }} />
                </div>
              </>
            )}
            <label>{labels.onlyMarker}<input type="checkbox" checked={onlyMarker} onChange={event => { setOnlyMarker(event.target.checked); saveHandwritingPreferences({ onlyMarker: event.target.checked }) }} /></label>
            <button type="button" className={css.danger} onClick={() => { emit({ ...document, strokes: [] }); setPopover(undefined) }}>{labels.clear}</button>
          </>
        )}
        {popover === 'page' && (
          <>
            <strong>{labels.page}</strong>
            <div className={css.choices}>{(['plain', 'grid', 'ruled'] as const).map(value => <button key={value} type="button" data-active={document.background === value || undefined} onClick={() => { saveHandwritingPreferences({ background: value }); emit({ ...document, background: value }); setPopover(undefined) }}>{value === 'plain' ? '空白' : value === 'grid' ? '网格' : '横线'}</button>)}</div>
            <label>{labels.paperColor}<span className={css.colorRow}>{PAPER_COLORS.map(color => <button key={color} type="button" className={css.color} style={{ background: color }} aria-label={color} data-active={document.paperColor === color || undefined} onClick={() => { choosePaperColor(color) }} />)}</span></label>
            <button type="button" disabled={document.height >= MAX_HANDWRITING_HEIGHT} onClick={addPage}>{labels.extend}</button>
            {document.height > HANDWRITING_PAGE_HEIGHT && <button type="button" className={css.danger} onClick={removeLastPage}>{labels.removeLastPage}</button>}
            <label>缩放 <button type="button" aria-label="缩小" onClick={() => { const next = Math.max(0.75, zoom - 0.25); setZoom(next); saveHandwritingPreferences({ zoom: next }) }}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="放大" onClick={() => { const next = Math.min(2, zoom + 0.25); setZoom(next); saveHandwritingPreferences({ zoom: next }) }}>＋</button></label>
          </>
        )}
        {popover === 'palette' && (
          <>
            <strong>{labels.palette}</strong>
            <div className={css.colorRow}>{PALETTE.map(color => <button key={color} type="button" className={css.color} style={{ background: color }} aria-label={`选择 ${color}`} onClick={() => { replaceColor(color) }} />)}</div>
            <label>{labels.customColor}<input type="color" value={active.colors[active.slot]} onChange={event => { replaceColor(event.target.value) }} /></label>
          </>
        )}
      </div>
    )
  }

  return (
    <div
      className={css.root}
      data-handwriting-editor=""
      data-history={historyVersion}
      onPointerDownCapture={props.readOnly ? undefined : () => { activatePencilEditor(editorId.current) }}
      onFocusCapture={props.readOnly ? undefined : () => { activatePencilEditor(editorId.current) }}
      onContextMenu={event => { event.preventDefault() }}
    >
      <div className={css.toolbar} ref={toolbarRef}>
        <button type="button" className={css.tool} data-active={tool === 'pen' || undefined} aria-label={labels.pen} aria-pressed={tool === 'pen'} disabled={props.readOnly} onClick={event => { chooseTool('pen', event.currentTarget) }} {...longPressHandlers('pen')}><ToolIcon kind="pen" /></button>
        <button type="button" className={css.tool} data-active={tool === 'marker' || undefined} aria-label={labels.marker} aria-pressed={tool === 'marker'} disabled={props.readOnly} onClick={event => { chooseTool('marker', event.currentTarget) }} {...longPressHandlers('marker')}><ToolIcon kind="marker" /></button>
        <button type="button" className={css.tool} data-active={tool === 'eraser' || undefined} aria-label={labels.eraser} aria-pressed={tool === 'eraser'} disabled={props.readOnly} onClick={event => { chooseTool('eraser', event.currentTarget) }} {...longPressHandlers('eraser')}><ToolIcon kind="eraser" /></button>
        <span className={css.divider} />
        <button type="button" className={css.tool} aria-label={labels.undo} disabled={props.readOnly || past.current.length === 0} onClick={undo}><ToolIcon kind="undo" /></button>
        <button type="button" className={css.tool} aria-label={labels.redo} disabled={props.readOnly || future.current.length === 0} onClick={redo}><ToolIcon kind="redo" /></button>
        <span className={css.divider} />
        <span className={`${css.colorRow} ${css.toolbarOptions}`} role={showEraserSizes ? 'group' : undefined} aria-label={showEraserSizes ? `${labels.eraser}大小` : undefined}>
          {tool !== 'eraser' ? colors : showEraserSizes && ERASER_RADII.map((radius, index) => (
            <button
              key={radius} type="button" className={`${css.tool} ${css.eraserSize}`}
              aria-label={`${labels.eraser}大小 ${eraserSizeNames[index]}`}
              title={`${eraserSizeNames[index]} · ${radius} px`}
              data-active={eraserRadius === radius || undefined} aria-pressed={eraserRadius === radius} disabled={props.readOnly}
              onClick={() => { chooseEraserRadius(radius) }}
            >
              <span aria-hidden="true" style={{ width: Math.round(radius * 0.75) }} />
            </button>
          ))}
        </span>
        <button type="button" className={css.tool} aria-label={labels.page} disabled={props.readOnly} onClick={event => { togglePopover('page', event.currentTarget) }}><ToolIcon kind="page" /></button>
        {props.onInsertImage !== undefined && <button type="button" className={css.tool} aria-label={labels.image} disabled={props.readOnly || busy} onClick={() => { void insertImage() }}><ToolIcon kind="image" /></button>}
      </div>
      {renderPopover()}
      <div className={css.scroller} ref={scrollerRef} onScroll={hideCursor}>
        <div className={css.paper} data-background={document.background} data-paper-color={document.paperColor} style={{ width: `${zoom * 100}%`, backgroundColor: document.paperColor }}>
          {cached && <>
            <InkBacking key={surfaceVersion} document={document} fallback={fallbackLive} />
            <canvas key={`live-${surfaceVersion}`} ref={liveCanvas} aria-hidden="true" data-live-ink="" className={css.backing}
              width={Math.floor(document.width * liveScale)} height={Math.floor(document.height * liveScale)}
              style={{ opacity: inkOpacityFor(activeKind, active.penStyle) }} />
          </>}
          <svg
            ref={svgRef} viewBox={`0 0 ${document.width} ${document.height}`} style={{ aspectRatio: `${document.width} / ${document.height}` }}
            role="img" aria-label="手写区域" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onLostPointerCapture={onPointerUp}
            onPointerLeave={hideCursor}
          >
            {document.images.map(image => {
              const href = props.resolveImage?.(image.src)
              return href === undefined ? null : <image key={image.id} href={href} x={image.x} y={image.y} width={image.width} height={image.height} preserveAspectRatio="xMidYMid meet" />
            })}
            {!cached && <CommittedStrokes strokes={document.strokes} />}
            <g ref={immediateInk} pointerEvents="none" aria-hidden="true" />
            {tool === 'eraser' && eraserMode !== 'stroke' && <circle ref={eraserCursorRef} className={css.eraserCursor} data-eraser-cursor r={eraserRadius} visibility="hidden" />}
          </svg>
        </div>
      </div>
      <div className={css.status}>
        <span>{document.width} × {document.height} · {document.strokes.length} 笔</span>
        {props.cacheInk && <button type="button" aria-expanded={diagnostics !== undefined}
          onClick={() => { setDiagnostics(diagnostics ? undefined : timing.current?.summary() ?? '暂无书写记录') }}>书写诊断</button>}
      </div>
      {diagnostics && <div className={css.status}>{diagnostics}</div>}
      {diagnostics && pencilReport && <div className={css.status}>{pencilReport}</div>}
    </div>
  )
}

export function emptyHandwritingDocument(): HandwritingDocument {
  return createHandwritingDocument()
}
