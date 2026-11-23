import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { appendHandwritingPage, createHandwritingDocument, nextHandwritingId, type HandwritingDocument, type HandwritingImage, type HandwritingPenStyle, type HandwritingPoint, type HandwritingSize, type HandwritingStroke } from '../model.ts'
import { distance, eraseHandwriting, pointInSvg, type EraserMode } from '../geometry.ts'
import { strokePathOf } from '../render.ts'
import type { HandwritingProvider } from '../provider.ts'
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
  readonly native: string
}

const DEFAULT_LABELS: HandwritingLabels = {
  pen: '钢笔', marker: '荧光笔', eraser: '橡皮', undo: '撤销', redo: '重做', page: '页面', image: '图片',
  precision: '局部擦除', strokeEraser: '整笔擦除', onlyMarker: '仅擦荧光笔', clear: '清空页面', pressure: '压力敏感',
  nib: '笔尖', paperColor: '纸张颜色', extend: '增加一页', palette: '替换当前颜色槽', customColor: '自定义颜色', native: '用 PencilKit 书写',
}

interface ToolSettings {
  colors: [string, string, string]
  slot: number
  size: HandwritingSize
  pressure: boolean
  penStyle: HandwritingPenStyle
}

const INITIAL_SETTINGS: Record<'pen' | 'marker', ToolSettings> = {
  pen: { colors: ['#252a33', '#4263eb', '#d64545'], slot: 0, size: 'medium', pressure: true, penStyle: 'pen' },
  marker: { colors: ['#e3aa32', '#77c9b0', '#f49ba6'], slot: 0, size: 'bold', pressure: false, penStyle: 'pen' },
}

export interface HandwritingEditorProps {
  readonly document: HandwritingDocument
  readonly onChange: (document: HandwritingDocument) => void
  readonly readOnly?: boolean
  readonly provider?: HandwritingProvider
  readonly onInsertImage?: () => Promise<HandwritingImage | undefined>
  readonly resolveImage?: (src: string) => string | undefined
  readonly labels?: Partial<HandwritingLabels>
}

type EditorTool = 'pen' | 'marker' | 'eraser'
type Popover = 'pen' | 'marker' | 'eraser' | 'page' | 'palette'

const PEN_STYLE_LABELS: Readonly<Record<HandwritingPenStyle, string>> = { pen: '钢笔', pencil: '铅笔', ballpoint: '圆珠笔' }
const SIZE_LABELS: Readonly<Record<HandwritingSize, string>> = { thin: '细', medium: '中', bold: '粗' }
const SIZE_VALUES: readonly HandwritingSize[] = ['thin', 'medium', 'bold']
const PALETTE = ['#252a33', '#4263eb', '#d64545', '#e3aa32', '#247a50', '#805ad5', '#ec7f3c', '#ffffff']
const PAPER_COLORS = ['#ffffff', '#fff8e7', '#eef5ff']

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

export function HandwritingEditor(props: HandwritingEditorProps): ReactNode {
  const labels = { ...DEFAULT_LABELS, ...props.labels }
  const [document, setDocument] = useState(props.document)
  const [tool, setTool] = useState<EditorTool>('pen')
  const [settings, setSettings] = useState(INITIAL_SETTINGS)
  const [popover, setPopover] = useState<Popover | undefined>()
  const [popoverStyle, setPopoverStyle] = useState<{ left: number; top: number; arrow: number }>()
  const [eraserMode, setEraserMode] = useState<EraserMode>('stroke')
  const [eraserRadius, setEraserRadius] = useState(22)
  const [onlyMarker, setOnlyMarker] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [live, setLive] = useState<HandwritingStroke>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()
  const svgRef = useRef<SVGSVGElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<HandwritingStroke>()
  const pointerRef = useRef<number>()
  const past = useRef<HandwritingDocument[]>([])
  const future = useRef<HandwritingDocument[]>([])
  const erased = useRef(false)
  const emitted = useRef(document)
  const [historyVersion, setHistoryVersion] = useState(0)
  const activeKind = tool === 'marker' ? 'marker' : 'pen'
  const active = settings[activeKind]

  useEffect(() => {
    if (props.document !== emitted.current) {
      emitted.current = props.document
      setDocument(props.document)
      past.current = []
      future.current = []
      setHistoryVersion(value => value + 1)
    }
  }, [props.document])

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
    setSettings(previous => ({ ...previous, [kind]: { ...previous[kind], ...patch } }))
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

  const chooseTool = (next: EditorTool, anchor: HTMLElement): void => {
    setTool(next)
    togglePopover(next, anchor)
  }

  const chooseSlot = (slot: number, anchor: HTMLElement): void => {
    if (active.slot === slot) { togglePopover('palette', anchor); return }
    currentSettings(activeKind, { slot })
    setPopover(undefined)
  }

  const replaceColor = (value: string): void => {
    const colors = active.colors.map((color, index) => index === active.slot ? value : color) as ToolSettings['colors']
    currentSettings(activeKind, { colors })
    setPopover(undefined)
  }

  const pointOf = (event: ReactPointerEvent<SVGSVGElement> | PointerEvent, pressure = true): HandwritingPoint => {
    const svg = svgRef.current!
    const point = pointInSvg(svg, event.clientX, event.clientY, pressure ? event.pressure || 0.7 : 0.7)
    return { ...point, x: Math.max(0, Math.min(document.width, point.x)), y: Math.max(0, Math.min(document.height, point.y)) }
  }

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (props.readOnly === true || pointerRef.current !== undefined || event.button !== 0) return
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
    const samples = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [native]
    let points = current.points
    for (const sample of samples) {
      const point = pointOf(sample as PointerEvent)
      if (distance(point, points[points.length - 1]!) >= 2.2) points = [...points, point]
    }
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

  const openNative = async (): Promise<void> => {
    if (props.provider === undefined || busy) return
    setBusy(true)
    setMessage(undefined)
    try {
      const result = await props.provider.open(document)
      emit(result.document)
    } catch (error) {
      if (error instanceof Error && error.message !== 'cancelled') setMessage(error.message)
    } finally {
      setBusy(false)
    }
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
      onClick={event => { chooseSlot(index, event.currentTarget) }}
    />
  ))

  const renderPopover = (): ReactNode => {
    if (popover === undefined) return null
    const style = popoverStyle === undefined ? undefined : { left: popoverStyle.left, top: popoverStyle.top, ['--arrow' as string]: `${popoverStyle.arrow}px` }
    return (
      <div className={css.popover} style={style} data-popover={popover}>
        {(popover === 'pen' || popover === 'marker') && (
          <>
            <strong>{popover === 'pen' ? labels.pen : labels.marker}</strong>
            {popover === 'pen' && <div className={css.choices}>{(['pen', 'pencil', 'ballpoint'] as const).map(value => <button key={value} type="button" data-active={active.penStyle === value || undefined} onClick={() => { currentSettings('pen', { penStyle: value }) }}>{PEN_STYLE_LABELS[value]}</button>)}</div>}
            <label>{labels.nib}<b>{SIZE_LABELS[active.size]}</b><input aria-label={labels.nib} type="range" min={0} max={2} step={1} value={SIZE_VALUES.indexOf(active.size)} onChange={event => { currentSettings(activeKind, { size: SIZE_VALUES[Number(event.target.value)]! }) }} /></label>
            <label>{labels.pressure}<input type="checkbox" checked={active.pressure} onChange={event => { currentSettings(activeKind, { pressure: event.target.checked }) }} /></label>
            <div className={css.colorRow}>{colors}</div>
          </>
        )}
        {popover === 'eraser' && (
          <>
            <strong>{labels.eraser}</strong>
            <div className={css.choices}><button type="button" data-active={eraserMode === 'precision' || undefined} onClick={() => { setEraserMode('precision') }}>{labels.precision}</button><button type="button" data-active={eraserMode === 'stroke' || undefined} onClick={() => { setEraserMode('stroke') }}>{labels.strokeEraser}</button></div>
            <label>{labels.eraser}<b>{eraserRadius}</b><input aria-label={`${labels.eraser}大小`} type="range" min={10} max={50} step={2} value={eraserRadius} onChange={event => { setEraserRadius(Number(event.target.value)) }} /></label>
            <label>{labels.onlyMarker}<input type="checkbox" checked={onlyMarker} onChange={event => { setOnlyMarker(event.target.checked) }} /></label>
            <button type="button" className={css.danger} onClick={() => { emit({ ...document, strokes: [] }); setPopover(undefined) }}>{labels.clear}</button>
          </>
        )}
        {popover === 'page' && (
          <>
            <strong>{labels.page}</strong>
            <div className={css.choices}>{(['plain', 'grid', 'ruled'] as const).map(value => <button key={value} type="button" data-active={document.background === value || undefined} onClick={() => { emit({ ...document, background: value }); setPopover(undefined) }}>{value === 'plain' ? '空白' : value === 'grid' ? '网格' : '横线'}</button>)}</div>
            <label>{labels.paperColor}<span className={css.colorRow}>{PAPER_COLORS.map(color => <button key={color} type="button" className={css.color} style={{ background: color }} aria-label={color} data-active={document.paperColor === color || undefined} onClick={() => { emit({ ...document, paperColor: color }); setPopover(undefined) }} />)}</span></label>
            <button type="button" onClick={() => { emit(appendHandwritingPage(document)); setPopover(undefined) }}>{labels.extend}</button>
            <label>缩放 <button type="button" aria-label="缩小" onClick={() => { setZoom(value => Math.max(0.75, value - 0.25)) }}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="放大" onClick={() => { setZoom(value => Math.min(2, value + 0.25)) }}>＋</button></label>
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

  const shown = live === undefined ? document.strokes : [...document.strokes, live]
  return (
    <div className={css.root} data-history={historyVersion}>
      <div className={css.toolbar} ref={toolbarRef}>
        <button type="button" className={css.tool} data-active={tool === 'pen' || undefined} aria-label={labels.pen} aria-pressed={tool === 'pen'} disabled={props.readOnly} onClick={event => { chooseTool('pen', event.currentTarget) }}><ToolIcon kind="pen" /></button>
        <button type="button" className={css.tool} data-active={tool === 'marker' || undefined} aria-label={labels.marker} aria-pressed={tool === 'marker'} disabled={props.readOnly} onClick={event => { chooseTool('marker', event.currentTarget) }}><ToolIcon kind="marker" /></button>
        <button type="button" className={css.tool} data-active={tool === 'eraser' || undefined} aria-label={labels.eraser} aria-pressed={tool === 'eraser'} disabled={props.readOnly} onClick={event => { chooseTool('eraser', event.currentTarget) }}><ToolIcon kind="eraser" /></button>
        <span className={css.divider} />
        <button type="button" className={css.tool} aria-label={labels.undo} disabled={props.readOnly || past.current.length === 0} onClick={undo}><ToolIcon kind="undo" /></button>
        <button type="button" className={css.tool} aria-label={labels.redo} disabled={props.readOnly || future.current.length === 0} onClick={redo}><ToolIcon kind="redo" /></button>
        <span className={css.divider} />
        <span className={css.colorRow}>{colors}</span>
        <button type="button" className={css.tool} aria-label={labels.page} disabled={props.readOnly} onClick={event => { togglePopover('page', event.currentTarget) }}><ToolIcon kind="page" /></button>
        {props.onInsertImage !== undefined && <button type="button" className={css.tool} aria-label={labels.image} disabled={props.readOnly || busy} onClick={() => { void insertImage() }}><ToolIcon kind="image" /></button>}
        {props.provider?.available() === true && <button type="button" className={css.native} disabled={busy} onClick={() => { void openNative() }}>{labels.native}</button>}
      </div>
      {renderPopover()}
      <div className={css.scroller}>
        <div className={css.paper} data-background={document.background} style={{ width: `${zoom * 100}%`, backgroundColor: document.paperColor }}>
          <svg
            ref={svgRef} viewBox={`0 0 ${document.width} ${document.height}`} style={{ aspectRatio: `${document.width} / ${document.height}` }}
            role="img" aria-label="手写区域" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
          >
            {document.images.map(image => {
              const href = props.resolveImage?.(image.src)
              return href === undefined ? null : <image key={image.id} href={href} x={image.x} y={image.y} width={image.width} height={image.height} preserveAspectRatio="xMidYMid meet" />
            })}
            {shown.map(stroke => <path key={stroke.id} d={strokePathOf(stroke)} fill={stroke.color} fillOpacity={stroke.tool === 'marker' ? 0.3 : stroke.penStyle === 'pencil' ? 0.68 : 0.94} />)}
          </svg>
        </div>
      </div>
      <div className={css.status}><span>{document.width} × {document.height} · {document.strokes.length} 笔</span><span>{message}</span></div>
    </div>
  )
}

export function emptyHandwritingDocument(): HandwritingDocument {
  return createHandwritingDocument()
}
