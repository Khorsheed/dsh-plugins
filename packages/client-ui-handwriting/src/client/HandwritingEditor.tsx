import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { appendHandwritingPage, createHandwritingDocument, nextHandwritingId, type HandwritingDocument, type HandwritingImage, type HandwritingPenStyle, type HandwritingPoint, type HandwritingStroke } from '../model.ts'
import { distance, eraseHandwriting, pointInSvg, type EraserMode } from '../geometry.ts'
import { strokePathOf } from '../render.ts'
import { canDrawWithPointer, pressureForPointer } from '../input.ts'
import { DARK_PAPER_COLOR, HANDWRITING_PREFERENCES_EVENT, loadHandwritingPreferences, saveHandwritingPreferences, type HandwritingEditorTool, type HandwritingPreferences, type HandwritingToolSettings } from '../preferences.ts'
import { activatePencilEditor, deactivatePencilEditor, isActivePencilEditor, nextToolAfterPencilDoubleTap, PENCIL_DOUBLE_TAP_EVENT } from '../pencil.ts'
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
  readonly strokeEraser: string
  readonly onlyMarker: string
  readonly clear: string
  readonly pressure: string
  readonly nib: string
  readonly paperColor: string
  readonly extend: string
  readonly palette: string
  readonly customColor: string
}

const DEFAULT_LABELS: HandwritingLabels = {
  pen: '钢笔', marker: '荧光笔', eraser: '橡皮', undo: '撤销', redo: '重做', page: '页面', image: '图片',
  precision: '局部擦除', strokeEraser: '整笔擦除', onlyMarker: '仅擦荧光笔', clear: '清空页面', pressure: '压力敏感',
  nib: '笔尖', paperColor: '纸张颜色', extend: '增加一页', palette: '替换当前颜色槽', customColor: '自定义颜色',
}

type ToolSettings = HandwritingToolSettings

export interface HandwritingEditorProps {
  readonly document: HandwritingDocument
  readonly onChange: (document: HandwritingDocument) => void
  readonly readOnly?: boolean
  readonly onInsertImage?: () => Promise<HandwritingImage | undefined>
  readonly resolveImage?: (src: string) => string | undefined
  readonly labels?: Partial<HandwritingLabels>
}

type EditorTool = HandwritingEditorTool
type Popover = 'pen' | 'marker' | 'eraser' | 'page' | 'palette'

const PEN_STYLE_LABELS: Readonly<Record<HandwritingPenStyle, string>> = { pen: '钢笔', pencil: '铅笔', ballpoint: '圆珠笔' }
const PALETTE = ['#252a33', '#4263eb', '#d64545', '#e3aa32', '#247a50', '#805ad5', '#ec7f3c', '#ffffff']
const PAPER_COLORS = ['#ffffff', '#fff8e7', '#eef5ff', '#20242b']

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

const StrokePath = memo(function StrokePath({ stroke }: { stroke: HandwritingStroke }): ReactNode {
  return <path d={strokePathOf(stroke)} fill={stroke.color} fillOpacity={stroke.tool === 'marker' ? 0.3 : stroke.penStyle === 'pencil' ? 0.68 : 0.94} />
})

const CommittedStrokes = memo(function CommittedStrokes({ strokes }: { strokes: readonly HandwritingStroke[] }): ReactNode {
  return <>{strokes.map(stroke => <StrokePath key={stroke.id} stroke={stroke} />)}</>
})

export function HandwritingEditor(props: HandwritingEditorProps): ReactNode {
  const labels = { ...DEFAULT_LABELS, ...props.labels }
  const [initial] = useState(loadHandwritingPreferences)
  const [document, setDocument] = useState(props.document)
  const [tool, setTool] = useState<EditorTool>(initial.tool)
  const [settings, setSettings] = useState(initial.tools)
  const [popover, setPopover] = useState<Popover | undefined>()
  const [popoverStyle, setPopoverStyle] = useState<{ left: number; top: number; arrow: number }>()
  const [eraserMode, setEraserMode] = useState<EraserMode>(initial.eraserMode)
  const [eraserRadius, setEraserRadius] = useState(initial.eraserRadius)
  const [onlyMarker, setOnlyMarker] = useState(initial.onlyMarker)
  const [zoom, setZoom] = useState(initial.zoom)
  const [live, setLive] = useState<HandwritingStroke>()
  const [busy, setBusy] = useState(false)
  const svgRef = useRef<SVGSVGElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<HandwritingStroke>(undefined)
  const pointerRef = useRef<number>(undefined)
  const past = useRef<HandwritingDocument[]>([])
  const future = useRef<HandwritingDocument[]>([])
  const erased = useRef(false)
  const emitted = useRef(document)
  const editorId = useRef(Symbol('handwriting'))
  const previousTool = useRef<'pen' | 'marker'>(tool === 'marker' ? 'marker' : 'pen')
  const [historyVersion, setHistoryVersion] = useState(0)
  const activeKind = tool === 'marker' ? 'marker' : 'pen'
  const active = settings[activeKind]

  useEffect(() => {
    if (tool !== 'eraser') previousTool.current = tool
  }, [tool])

  useEffect(() => {
    const id = editorId.current
    activatePencilEditor(id)
    const doubleTap = (event: Event): void => {
      const version = (event as CustomEvent<{ version?: unknown }>).detail?.version
      if (version !== 1 || props.readOnly === true || !isActivePencilEditor(id)) return
      const next = nextToolAfterPencilDoubleTap(tool, previousTool.current)
      setTool(next)
      saveHandwritingPreferences({ tool: next })
      setPopover(undefined)
    }
    window.addEventListener(PENCIL_DOUBLE_TAP_EVENT, doubleTap)
    return () => {
      window.removeEventListener(PENCIL_DOUBLE_TAP_EVENT, doubleTap)
      deactivatePencilEditor(id)
    }
  }, [tool, props.readOnly])

  useEffect(() => {
    if (props.document !== emitted.current) {
      emitted.current = props.document
      setDocument(props.document)
      past.current = []
      future.current = []
      setHistoryVersion(value => value + 1)
    }
  }, [props.document])

  useEffect(() => {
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
      setTool(next.tool)
      setSettings(next.tools)
      setEraserMode(next.eraserMode)
      setEraserRadius(next.eraserRadius)
      setOnlyMarker(next.onlyMarker)
      setZoom(next.zoom)
    }
    window.addEventListener(HANDWRITING_PREFERENCES_EVENT, apply)
    return () => { window.removeEventListener(HANDWRITING_PREFERENCES_EVENT, apply) }
  }, [])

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
      past.current = [...past.current.slice(-59), document]
      future.current = []
      setHistoryVersion(value => value + 1)
    }
    emitted.current = next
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
    const top = Math.max(8, Math.min(window.innerHeight - 330, rect.bottom + 8))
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
          setTool(kind)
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
    if (next === tool) { togglePopover(next, anchor); return }
    setTool(next)
    saveHandwritingPreferences({ tool: next })
    setPopover(undefined)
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

  const pointOf = (event: ReactPointerEvent<SVGSVGElement> | PointerEvent): HandwritingPoint => {
    const svg = svgRef.current!
    const point = pointInSvg(svg, event.clientX, event.clientY, pressureForPointer(event, active.pressure))
    return { ...point, x: Math.max(0, Math.min(document.width, point.x)), y: Math.max(0, Math.min(document.height, point.y)) }
  }

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (props.readOnly === true || pointerRef.current !== undefined || event.button !== 0 || !canDrawWithPointer(event.nativeEvent)) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointerRef.current = event.pointerId
    const point = pointOf(event)
    if (tool === 'eraser') {
      past.current = [...past.current.slice(-59), document]
      future.current = []
      erased.current = false
      const result = eraseHandwriting(document, point, { mode: eraserMode, radius: eraserRadius, onlyMarker })
      if (result.changed) { erased.current = true; setDocument(result.document) }
      return
    }
    const stroke: HandwritingStroke = {
      id: nextHandwritingId('s'), tool, color: active.colors[active.slot]!, size: active.size,
      penStyle: active.penStyle, points: [point],
    }
    liveRef.current = stroke
    setLive(stroke)
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (pointerRef.current !== event.pointerId || props.readOnly === true) return
    event.preventDefault()
    if (tool === 'eraser') {
      const result = eraseHandwriting(document, pointOf(event), { mode: eraserMode, radius: eraserRadius, onlyMarker })
      if (result.changed) { erased.current = true; setDocument(result.document) }
      return
    }
    const current = liveRef.current
    if (current === undefined) return
    const native = event.nativeEvent
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
    const samples = coalesced.length > 0 ? coalesced : [native]
    let points = current.points
    for (const sample of samples) {
      const point = pointOf(sample as PointerEvent)
      if (distance(point, points[points.length - 1]!) >= 2.2) points = [...points, point]
    }
    if (points === current.points) return
    const next = { ...current, points }
    liveRef.current = next
    setLive(next)
  }

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (pointerRef.current !== event.pointerId) return
    pointerRef.current = undefined
    if (tool === 'eraser') {
      if (erased.current) emit(document)
      else past.current = past.current.slice(0, -1)
      erased.current = false
      setHistoryVersion(value => value + 1)
      return
    }
    const current = liveRef.current
    liveRef.current = undefined
    setLive(undefined)
    if (current === undefined) return
    const points = current.points.length === 1 && current.points[0] !== undefined
      ? [current.points[0], { ...current.points[0], x: current.points[0].x + 0.1 }]
      : current.points
    emit({ ...document, strokes: [...document.strokes, { ...current, points }] })
  }

  const undo = (): void => {
    const previous = past.current.at(-1)
    if (previous === undefined) return
    past.current = past.current.slice(0, -1)
    future.current = [...future.current, document]
    emitted.current = previous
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
      key={index} type="button" className={css.color} style={{ background: color }} data-active={active.slot === index || undefined}
      aria-label={`颜色槽 ${index + 1}`} aria-pressed={active.slot === index} disabled={props.readOnly}
      onClick={event => { chooseSlot(index, event.currentTarget) }} {...longPressHandlers('palette', index)}
    />
  ))

  const renderPopover = (): ReactNode => {
    if (popover === undefined) return null
    const style = popoverStyle === undefined ? undefined : { left: popoverStyle.left, top: popoverStyle.top, ['--arrow' as string]: `${popoverStyle.arrow}px` }
    return (
      <div ref={popoverRef} className={css.popover} style={style} data-popover={popover}>
        {(popover === 'pen' || popover === 'marker') && (
          <>
            <strong>{popover === 'pen' ? labels.pen : labels.marker}</strong>
            {popover === 'pen' && <div className={css.choices}>{(['pen', 'pencil', 'ballpoint'] as const).map(value => <button key={value} type="button" data-active={active.penStyle === value || undefined} onClick={() => { currentSettings('pen', { penStyle: value }) }}>{PEN_STYLE_LABELS[value]}</button>)}</div>}
            <label>{labels.nib}<b>{active.size} px</b><input aria-label={labels.nib} type="range" min={1} max={32} step={1} value={active.size} onChange={event => { currentSettings(activeKind, { size: Number(event.target.value) }) }} /></label>
            <label>{labels.pressure}<b>{Math.round(active.pressure * 100)}%</b><input aria-label={labels.pressure} type="range" min={0} max={1} step={0.05} value={active.pressure} onChange={event => { currentSettings(activeKind, { pressure: Number(event.target.value) }) }} /></label>
            <div className={css.colorRow}>{colors}</div>
          </>
        )}
        {popover === 'eraser' && (
          <>
            <strong>{labels.eraser}</strong>
            <div className={css.choices}><button type="button" data-active={eraserMode === 'precision' || undefined} onClick={() => { setEraserMode('precision'); saveHandwritingPreferences({ eraserMode: 'precision' }) }}>{labels.precision}</button><button type="button" data-active={eraserMode === 'stroke' || undefined} onClick={() => { setEraserMode('stroke'); saveHandwritingPreferences({ eraserMode: 'stroke' }) }}>{labels.strokeEraser}</button></div>
            <label>{labels.eraser}<b>{eraserRadius}</b><input aria-label={`${labels.eraser}大小`} type="range" min={4} max={100} step={1} value={eraserRadius} onChange={event => { const radius = Number(event.target.value); setEraserRadius(radius); saveHandwritingPreferences({ eraserRadius: radius }) }} /></label>
            <label>{labels.onlyMarker}<input type="checkbox" checked={onlyMarker} onChange={event => { setOnlyMarker(event.target.checked); saveHandwritingPreferences({ onlyMarker: event.target.checked }) }} /></label>
            <button type="button" className={css.danger} onClick={() => { emit({ ...document, strokes: [] }); setPopover(undefined) }}>{labels.clear}</button>
          </>
        )}
        {popover === 'page' && (
          <>
            <strong>{labels.page}</strong>
            <div className={css.choices}>{(['plain', 'grid', 'ruled'] as const).map(value => <button key={value} type="button" data-active={document.background === value || undefined} onClick={() => { saveHandwritingPreferences({ background: value }); emit({ ...document, background: value }); setPopover(undefined) }}>{value === 'plain' ? '空白' : value === 'grid' ? '网格' : '横线'}</button>)}</div>
            <label>{labels.paperColor}<span className={css.colorRow}>{PAPER_COLORS.map(color => <button key={color} type="button" className={css.color} style={{ background: color }} aria-label={color} data-active={document.paperColor === color || undefined} onClick={() => { choosePaperColor(color) }} />)}</span></label>
            <button type="button" onClick={() => { emit(appendHandwritingPage(document)); setPopover(undefined) }}>{labels.extend}</button>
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
      data-history={historyVersion}
      onPointerDownCapture={() => { activatePencilEditor(editorId.current) }}
      onFocusCapture={() => { activatePencilEditor(editorId.current) }}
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
        <span className={css.colorRow}>{colors}</span>
        <button type="button" className={css.tool} aria-label={labels.page} disabled={props.readOnly} onClick={event => { togglePopover('page', event.currentTarget) }}><ToolIcon kind="page" /></button>
        {props.onInsertImage !== undefined && <button type="button" className={css.tool} aria-label={labels.image} disabled={props.readOnly || busy} onClick={() => { void insertImage() }}><ToolIcon kind="image" /></button>}
      </div>
      {renderPopover()}
      <div className={css.scroller}>
        <div className={css.paper} data-background={document.background} data-paper-color={document.paperColor} style={{ width: `${zoom * 100}%`, backgroundColor: document.paperColor }}>
          <svg
            ref={svgRef} viewBox={`0 0 ${document.width} ${document.height}`} style={{ aspectRatio: `${document.width} / ${document.height}` }}
            role="img" aria-label="手写区域" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
          >
            {document.images.map(image => {
              const href = props.resolveImage?.(image.src)
              return href === undefined ? null : <image key={image.id} href={href} x={image.x} y={image.y} width={image.width} height={image.height} preserveAspectRatio="xMidYMid meet" />
            })}
            <CommittedStrokes strokes={document.strokes} />
            {live !== undefined && <StrokePath stroke={live} />}
          </svg>
        </div>
      </div>
      <div className={css.status}><span>{document.width} × {document.height} · {document.strokes.length} 笔</span></div>
    </div>
  )
}

export function emptyHandwritingDocument(): HandwritingDocument {
  return createHandwritingDocument()
}
