import { describe, expect, it } from 'vitest'
import { documentToSvg, outlinePathOf, strokePathOf } from '../src/render.ts'
import { createHandwritingDocument } from '../src/model.ts'

describe('handwriting rendering', () => {
  const stroke = { id: 's1', tool: 'pen' as const, penStyle: 'pencil' as const, color: '#4263eb', size: 'medium' as const, points: [{ x: 10, y: 20, pressure: 0.4 }, { x: 80, y: 90, pressure: 0.9 }] }

  it('renders pressure-aware outlines', () => {
    expect(strokePathOf(stroke)).toMatch(/^M.*Z$/)
    expect(outlinePathOf([])).toBe('')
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
