import type { HandwritingDocument, HandwritingPoint, HandwritingStroke } from './model.ts'

export type EraserMode = 'precision' | 'stroke'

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

function densePoints(points: readonly HandwritingPoint[]): HandwritingPoint[] {
  const result: HandwritingPoint[] = []
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!
    const b = points[index + 1]
    result.push(a)
    if (b === undefined) continue
    const length = distance(a, b)
    const steps = Math.max(1, Math.ceil(length / 5))
    for (let step = 1; step < steps; step += 1) {
      const t = step / steps
      result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, pressure: a.pressure + (b.pressure - a.pressure) * t })
    }
  }
  return result
}

function strokeDistance(point: HandwritingPoint, stroke: HandwritingStroke): number {
  if (stroke.points.length === 1) return distance(point, stroke.points[0]!)
  let best = Number.POSITIVE_INFINITY
  for (let index = 1; index < stroke.points.length; index += 1) {
    best = Math.min(best, segmentDistance(point, stroke.points[index - 1]!, stroke.points[index]!))
  }
  return best
}

export function eraseHandwriting(document: HandwritingDocument, point: HandwritingPoint, options: EraserOptions): { document: HandwritingDocument; changed: boolean } {
  if (options.mode === 'stroke') {
    let nearest = options.radius
    let found = -1
    document.strokes.forEach((stroke, index) => {
      if (options.onlyMarker === true && stroke.tool !== 'marker') return
      const gap = strokeDistance(point, stroke)
      if (gap < nearest) { nearest = gap; found = index }
    })
    if (found < 0) return { document, changed: false }
    return { document: { ...document, strokes: document.strokes.filter((_, index) => index !== found) }, changed: true }
  }
  let changed = false
  const strokes = document.strokes.flatMap(stroke => {
    if (options.onlyMarker === true && stroke.tool !== 'marker') return [stroke]
    const pieces: HandwritingStroke[] = []
    let piece: HandwritingPoint[] = []
    let sequence = 0
    for (const candidate of densePoints(stroke.points)) {
      if (distance(point, candidate) < options.radius) {
        if (piece.length > 1) {
          sequence += 1
          pieces.push({ ...stroke, id: `${stroke.id}:e${sequence}`, points: piece })
        }
        piece = []
        changed = true
      } else piece.push(candidate)
    }
    if (piece.length > 1) pieces.push({ ...stroke, id: `${stroke.id}:e${sequence + 1}`, points: piece })
    return pieces
  })
  return changed ? { document: { ...document, strokes }, changed: true } : { document, changed: false }
}

export function pointInSvg(svg: SVGSVGElement, clientX: number, clientY: number, pressure = 0.7): HandwritingPoint {
  const rect = svg.getBoundingClientRect()
  const viewBox = svg.viewBox.baseVal
  if (rect.width <= 0 || rect.height <= 0 || viewBox.width <= 0 || viewBox.height <= 0) return { x: 0, y: 0, pressure }
  return {
    x: viewBox.x + (clientX - rect.left) * viewBox.width / rect.width,
    y: viewBox.y + (clientY - rect.top) * viewBox.height / rect.height,
    pressure,
  }
}
