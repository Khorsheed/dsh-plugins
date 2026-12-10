import { HANDWRITING_PAGE_HEIGHT, MAX_HANDWRITING_HEIGHT, nextHandwritingId, type HandwritingDocument, type HandwritingPoint, type HandwritingStroke } from './model.ts'

export type EraserMode = 'precision' | 'standard' | 'stroke'

export interface EraserOptions {
  readonly mode: EraserMode
  readonly radius: number
  readonly onlyMarker?: boolean
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function segmentDistance(point: HandwritingPoint, a: HandwritingPoint, b: HandwritingPoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length2 = dx * dx + dy * dy
  if (length2 === 0) return distance(point, a)
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2))
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy))
}

function strokeDistance(point: HandwritingPoint, stroke: HandwritingStroke): number {
  if (stroke.points.length === 1) return distance(point, stroke.points[0]!)
  let best = Number.POSITIVE_INFINITY
  for (let index = 1; index < stroke.points.length; index += 1) {
    best = Math.min(best, segmentDistance(point, stroke.points[index - 1]!, stroke.points[index]!))
  }
  return best
}

interface StrokeBounds {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

const strokeBounds = new WeakMap<HandwritingStroke, StrokeBounds>()

function boundsOf(stroke: HandwritingStroke): StrokeBounds {
  const cached = strokeBounds.get(stroke)
  if (cached !== undefined) return cached
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of stroke.points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const bounds = { minX, minY, maxX, maxY }
  strokeBounds.set(stroke, bounds)
  return bounds
}

function nearStroke(point: HandwritingPoint, stroke: HandwritingStroke, radius: number): boolean {
  const bounds = boundsOf(stroke)
  return point.x >= bounds.minX - radius && point.x <= bounds.maxX + radius && point.y >= bounds.minY - radius && point.y <= bounds.maxY + radius
}

function interpolate(a: HandwritingPoint, b: HandwritingPoint, t: number): HandwritingPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, pressure: a.pressure + (b.pressure - a.pressure) * t }
}

function append(points: HandwritingPoint[], point: HandwritingPoint): void {
  const previous = points.at(-1)
  if (previous !== undefined && previous.x === point.x && previous.y === point.y) return
  points.push(point)
}

/** Trim ink at the removed page boundary. Split strokes that cross it more than once. */
function trimStroke(stroke: HandwritingStroke, height: number): HandwritingStroke[] {
  if (boundsOf(stroke).maxY <= height) return [stroke]
  const pieces: HandwritingStroke[] = []
  let points: HandwritingPoint[] = []
  let previous: HandwritingPoint | undefined
  for (const point of stroke.points) {
    const inside = point.y <= height
    if (previous !== undefined && (previous.y <= height) !== inside) {
      append(points, { ...interpolate(previous, point, (height - previous.y) / (point.y - previous.y)), y: height })
    }
    if (inside) append(points, point)
    else if (points.length > 0) {
      pieces.push({ ...stroke, id: pieces.length === 0 ? stroke.id : nextHandwritingId('s'), points })
      points = []
    }
    previous = point
  }
  if (points.length > 0) pieces.push({ ...stroke, id: pieces.length === 0 ? stroke.id : nextHandwritingId('s'), points })
  return pieces
}

export function removeLastHandwritingPage(document: HandwritingDocument): HandwritingDocument {
  if (document.height <= HANDWRITING_PAGE_HEIGHT) return document
  // The last extension at the document-size ceiling can be a partial page.
  const height = document.height === MAX_HANDWRITING_HEIGHT
    ? Math.floor(MAX_HANDWRITING_HEIGHT / HANDWRITING_PAGE_HEIGHT) * HANDWRITING_PAGE_HEIGHT
    : Math.max(HANDWRITING_PAGE_HEIGHT, document.height - HANDWRITING_PAGE_HEIGHT)
  return {
    ...document,
    height,
    strokes: document.strokes.flatMap(stroke => trimStroke(stroke, height)),
    images: document.images.filter(image => image.y < height),
  }
}

function segmentCircleInterval(point: HandwritingPoint, a: HandwritingPoint, b: HandwritingPoint, radius: number): readonly [number, number] | undefined {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length2 = dx * dx + dy * dy
  if (length2 === 0) return distance(point, a) < radius ? [0, 1] : undefined
  const projection = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2))
  const gapX = point.x - (a.x + projection * dx)
  const gapY = point.y - (a.y + projection * dy)
  const distance2 = gapX * gapX + gapY * gapY
  const radius2 = radius * radius
  if (distance2 >= radius2) return undefined
  const offset = Math.sqrt((radius2 - distance2) / length2)
  const from = Math.max(0, projection - offset)
  const to = Math.min(1, projection + offset)
  return to - from < 1e-9 ? undefined : [from, to]
}

function pushPiece(pieces: HandwritingStroke[], stroke: HandwritingStroke, points: HandwritingPoint[]): void {
  if (points.length > 1) pieces.push({ ...stroke, id: `${stroke.id}:e${pieces.length + 1}`, points })
}

function standardErase(stroke: HandwritingStroke, point: HandwritingPoint, radius: number): { pieces: HandwritingStroke[]; changed: boolean } {
  if (stroke.points.length === 1) return { pieces: distance(point, stroke.points[0]!) < radius ? [] : [stroke], changed: distance(point, stroke.points[0]!) < radius }
  let changed = false
  const pieces: HandwritingStroke[] = []
  let piece: HandwritingPoint[] = [stroke.points[0]!]
  for (let index = 1; index < stroke.points.length; index += 1) {
    const a = stroke.points[index - 1]!
    const b = stroke.points[index]!
    if (segmentDistance(point, a, b) < radius) {
      changed = true
      pushPiece(pieces, stroke, piece)
      piece = []
    } else {
      if (piece.length === 0) piece = [a]
      append(piece, b)
    }
  }
  pushPiece(pieces, stroke, piece)
  return { pieces, changed }
}

function precisionErase(stroke: HandwritingStroke, point: HandwritingPoint, radius: number): { pieces: HandwritingStroke[]; changed: boolean } {
  if (stroke.points.length === 1) return { pieces: distance(point, stroke.points[0]!) < radius ? [] : [stroke], changed: distance(point, stroke.points[0]!) < radius }
  let changed = false
  const pieces: HandwritingStroke[] = []
  let piece: HandwritingPoint[] = [stroke.points[0]!]
  for (let index = 1; index < stroke.points.length; index += 1) {
    const a = stroke.points[index - 1]!
    const b = stroke.points[index]!
    const interval = segmentCircleInterval(point, a, b, radius)
    if (interval === undefined) {
      append(piece, b)
      continue
    }
    changed = true
    const [from, to] = interval
    if (from > 0) append(piece, interpolate(a, b, from))
    pushPiece(pieces, stroke, piece)
    piece = []
    if (to < 1) {
      piece = [interpolate(a, b, to)]
      append(piece, b)
    }
  }
  pushPiece(pieces, stroke, piece)
  return { pieces, changed }
}

export function eraseHandwriting(document: HandwritingDocument, point: HandwritingPoint, options: EraserOptions): { document: HandwritingDocument; changed: boolean } {
  if (options.mode === 'stroke') {
    let nearest = options.radius
    let found = -1
    document.strokes.forEach((stroke, index) => {
      if ((options.onlyMarker === true && stroke.tool !== 'marker') || !nearStroke(point, stroke, options.radius)) return
      const gap = strokeDistance(point, stroke)
      if (gap < nearest) { nearest = gap; found = index }
    })
    if (found < 0) return { document, changed: false }
    return { document: { ...document, strokes: document.strokes.filter((_, index) => index !== found) }, changed: true }
  }
  let changed = false
  const strokes = document.strokes.flatMap(stroke => {
    if ((options.onlyMarker === true && stroke.tool !== 'marker') || !nearStroke(point, stroke, options.radius)) return [stroke]
    const result = options.mode === 'standard' ? standardErase(stroke, point, options.radius) : precisionErase(stroke, point, options.radius)
    if (!result.changed) return [stroke]
    changed = true
    return result.pieces
  })
  return changed ? { document: { ...document, strokes }, changed: true } : { document, changed: false }
}

export function pointInSvg(svg: SVGSVGElement, clientX: number, clientY: number, pressure = 0.7, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> = svg.getBoundingClientRect()): HandwritingPoint {
  const viewBox = svg.viewBox.baseVal
  if (rect.width <= 0 || rect.height <= 0 || viewBox.width <= 0 || viewBox.height <= 0) return { x: 0, y: 0, pressure }
  return {
    x: viewBox.x + (clientX - rect.left) * viewBox.width / rect.width,
    y: viewBox.y + (clientY - rect.top) * viewBox.height / rect.height,
    pressure,
  }
}
