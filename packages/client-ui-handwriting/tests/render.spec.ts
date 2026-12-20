import { describe, expect, it } from 'vitest'
import { documentToSvg, outlinePathOf, strokePathOf, strokePathSince } from '../src/render.ts'
import { createHandwritingDocument, normalizeHandwritingDocument } from '../src/model.ts'

describe('handwriting rendering', () => {
  const stroke = { id: 's1', tool: 'pen' as const, penStyle: 'pencil' as const, color: '#4263eb', size: 10 as const, points: [{ x: 10, y: 20, pressure: 0.4 }, { x: 80, y: 90, pressure: 0.9 }] }

  it('renders pressure-aware outlines', () => {
    expect(strokePathOf(stroke)).toMatch(/^M.*Z$/)
    expect(outlinePathOf([])).toBe('')
  })

  it.each([
    { digit: '3', coordinates: [[0, 0], [1, 0], [2, 1], [1, 2], [2, 3], [2, 4], [1, 5], [0, 5]] },
    { digit: '5', coordinates: [[2, 0], [0, 0], [0, 2], [1, 2], [2, 3], [2, 4], [1, 5], [0, 5]] },
  ])('keeps the earlier ink for a small $digit as points are appended and the document is restored', ({ coordinates }) => {
    const points = coordinates.map(([x, y], index) => ({ x: x! + 10, y: y! + 10, pressure: 0.3 + index * 0.08 }))
    const handwritten = { ...stroke, size: 1, points, rendering: 'direct' as const }
    for (let count = 2; count <= points.length; count += 1) {
      const prefix = strokePathOf({ ...handwritten, points: points.slice(0, count - 1) })
      const next = strokePathOf({ ...handwritten, points: points.slice(0, count) })
      expect(next.startsWith(prefix)).toBe(true)
      expect(prefix + strokePathSince({ ...handwritten, points: points.slice(0, count) }, count - 1)).toBe(next)
      expect(next.length).toBeGreaterThan(prefix.length)
    }
    const document = normalizeHandwritingDocument(createHandwritingDocument({ strokes: [stroke, handwritten] }))
    expect(strokePathOf(document.strokes[0]!)).toBe(strokePathOf(stroke))
    expect(documentToSvg(document)).toContain(`d="${strokePathOf(handwritten)}"`)
  })

  it('exports the paper and resolved image objects into one SVG', () => {
    const document = createHandwritingDocument({
      paperColor: '#fff8e7', strokes: [stroke],
      images: [{ id: 'i1', src: 'attachment://one', x: 1, y: 2, width: 30, height: 40 }],
    })
    const svg = documentToSvg(document, src => src === 'attachment://one' ? 'data:image/png;base64,AA==' : undefined)
    expect(svg).toContain('fill="#fff8e7"')
    expect(svg).toContain('<image href="data:image/png;base64,AA=="')
    expect(svg).toContain('<path d="')
  })

  it('does not leak unresolved attachment sources', () => {
    const document = createHandwritingDocument({ images: [{ id: 'i1', src: 'attachment://private', x: 0, y: 0, width: 20, height: 20 }] })
    const svg = documentToSvg(document)
    expect(svg).not.toContain('attachment://private')
    expect(svg).not.toContain('<image')
  })
})
