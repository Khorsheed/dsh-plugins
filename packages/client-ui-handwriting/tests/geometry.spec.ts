import { describe, expect, it } from 'vitest'
import { eraseHandwriting, pointInSvg, segmentDistance } from '../src/geometry.ts'
import { createHandwritingDocument, type HandwritingStroke } from '../src/model.ts'

const point = (x: number, y: number, pressure = 0.7) => ({ x, y, pressure })
const stroke: HandwritingStroke = { id: 's1', tool: 'pen', color: '#252a33', size: 10, points: [point(100, 100), point(700, 100)] }

describe('handwriting geometry', () => {
  it('measures distance to a segment, not only its endpoints', () => {
    expect(segmentDistance(point(400, 110), point(100, 100), point(700, 100))).toBe(10)
  })

  it('erases a whole stroke from the middle of a two-point line', () => {
    const document = createHandwritingDocument({ strokes: [stroke] })
    const result = eraseHandwriting(document, point(400, 105), { mode: 'stroke', radius: 20 })
    expect(result.changed).toBe(true)
    expect(result.document.strokes).toEqual([])
  })

  it('clips precisely at the circle boundary during precision erasing', () => {
    const document = createHandwritingDocument({ strokes: [stroke] })
    const result = eraseHandwriting(document, point(400, 100), { mode: 'precision', radius: 20 })
    expect(result.changed).toBe(true)
    expect(result.document.strokes).toHaveLength(2)
    expect(result.document.strokes[0]!.points.at(-1)!.x).toBeCloseTo(380)
    expect(result.document.strokes[1]!.points[0]!.x).toBeCloseTo(420)
  })

  it('drops the whole touched source segment during standard erasing', () => {
    const segmented = { ...stroke, points: [point(0, 0), point(10, 0), point(20, 0), point(30, 0)] }
    const document = createHandwritingDocument({ strokes: [segmented] })
    const result = eraseHandwriting(document, point(15, 0), { mode: 'standard', radius: 3 })
    expect(result.changed).toBe(true)
    expect(result.document.strokes).toHaveLength(2)
    expect(result.document.strokes[0]!.points.map(point => point.x)).toEqual([0, 10])
    expect(result.document.strokes[1]!.points.map(point => point.x)).toEqual([20, 30])
  })

  it('leaves far and filtered strokes untouched and preserves their identity', () => {
    const far = { ...stroke, id: 'far', points: [point(800, 800), point(900, 900)] }
    const document = createHandwritingDocument({ strokes: [stroke, far] })
    const result = eraseHandwriting(document, point(400, 100), { mode: 'standard', radius: 20 })
    expect(result.changed).toBe(true)
    expect(result.document.strokes.at(-1)).toBe(far)
  })

  it('can restrict erasing to highlighter strokes', () => {
    const document = createHandwritingDocument({ strokes: [stroke] })
    const result = eraseHandwriting(document, point(400, 100), { mode: 'stroke', radius: 20, onlyMarker: true })
    expect(result.changed).toBe(false)
    expect(result.document.strokes).toHaveLength(1)
  })

  it('maps pointer coordinates through the current view box', () => {
    const svg = { viewBox: { baseVal: { x: 0, y: 0, width: 960, height: 600 } }, getBoundingClientRect: () => ({ left: 10, top: 20, width: 480, height: 300 }) } as unknown as SVGSVGElement
    expect(pointInSvg(svg, 250, 170)).toEqual({ x: 480, y: 300, pressure: 0.7 })
  })
})
