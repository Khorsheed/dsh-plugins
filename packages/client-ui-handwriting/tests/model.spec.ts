import { describe, expect, it } from 'vitest'
import { appendHandwritingPage, createHandwritingDocument, MAX_HANDWRITING_HEIGHT, normalizeHandwritingDocument } from '../src/model.ts'

describe('handwriting document', () => {
  it('creates a full-page document without the legacy lightweight limits', () => {
    const document = createHandwritingDocument()
    expect(document).toMatchObject({ version: 1, width: 960, height: 600, background: 'grid', paperColor: '#ffffff', strokes: [], images: [] })
  })

  it('normalizes untrusted fields and preserves pen styles and image objects', () => {
    const document = normalizeHandwritingDocument({
      width: -5, height: 900, background: 'ruled', paperColor: 'red',
      strokes: [{ id: 's1', tool: 'pen', penStyle: 'pencil', color: '#4263eb', size: 'bold', points: [{ x: 1, y: 2, pressure: 2 }, { x: 3, y: 4 }] }],
      images: [{ id: 'i1', src: 'attachment://image-1', x: 20, y: 30, width: 200, height: 100 }],
    })
    expect(document.width).toBe(240)
    expect(document.height).toBe(900)
    expect(document.paperColor).toBe('#ffffff')
    expect(document.strokes[0]).toMatchObject({ penStyle: 'pencil', size: 18, color: '#4263eb' })
    expect(document.strokes[0]!.points[0]!.pressure).toBe(1)
    expect(document.images[0]).toMatchObject({ src: 'attachment://image-1', width: 200, height: 100 })
  })

  it('preserves continuous nib widths and migrates legacy labels', () => {
    const document = normalizeHandwritingDocument({
      strokes: [
        { tool: 'pen', size: 7.5, points: [{ x: 1, y: 2 }] },
        { tool: 'pen', size: 'thin', points: [{ x: 3, y: 4 }] },
      ],
    })
    expect(document.strokes.map(stroke => stroke.size)).toEqual([7.5, 5])
  })

  it('drops malformed strokes and images independently', () => {
    const document = normalizeHandwritingDocument({
      strokes: [null, { points: [] }, { points: [{ x: Number.NaN, y: 2 }] }, { points: [{ x: 1, y: 2 }] }],
      images: [null, { src: '' }, { src: 'attachment://ok', width: 20, height: 20 }],
    })
    expect(document.strokes).toHaveLength(1)
    expect(document.images).toHaveLength(1)
  })

  it('extends long pages without exceeding the document ceiling', () => {
    expect(appendHandwritingPage(createHandwritingDocument()).height).toBe(1200)
    expect(appendHandwritingPage(createHandwritingDocument({ height: MAX_HANDWRITING_HEIGHT })).height).toBe(MAX_HANDWRITING_HEIGHT)
  })
})
