// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { HandwritingEditor } from '../src/client/HandwritingEditor.tsx'
import { createHandwritingDocument, type HandwritingDocument as Document } from '../src/model.ts'

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); localStorage.clear() })

function Harness({ initial = createHandwritingDocument() }: { initial?: Document }) {
  const [document, setDocument] = useState(initial)
  return <HandwritingEditor document={document} onChange={setDocument} />
}

describe('HandwritingEditor', () => {
  it('keeps three color slots per tool and replaces the selected slot', () => {
    render(<Harness />)
    const black = screen.getByRole('button', { name: '颜色槽 1' })
    expect(black.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(black)
    expect(screen.getByText('替换当前颜色槽')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '选择 #805ad5' }))
    expect((screen.getByRole('button', { name: '颜色槽 1' }) as HTMLElement).style.background).toBe('rgb(128, 90, 213)')
    expect(screen.getAllByRole('button', { name: /颜色槽/ })).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: '荧光笔' }))
    const toolbar = document.querySelector('[data-history]')!.firstElementChild as HTMLElement
    expect((within(toolbar).getByRole('button', { name: '颜色槽 1' }) as HTMLElement).style.background).toBe('rgb(227, 170, 50)')
  })

  it('changes paper settings through the page popover', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: '#fff8e7' }))
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: '横线' }))
    const paper = document.querySelector('[data-background]') as HTMLElement
    expect(paper.getAttribute('data-background')).toBe('ruled')
    expect(paper.style.backgroundColor).toBe('rgb(255, 248, 231)')
  })

  it('dismisses popovers on outside pointer down and Escape', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    expect(screen.getByText('纸张颜色')).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('纸张颜色')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('纸张颜色')).toBeNull()
  })

  it('offers a continuous nib slider and carries preferences to a later document', async () => {
    const first = render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    const slider = screen.getByRole('slider', { name: '笔尖' }) as HTMLInputElement
    expect(slider.min).toBe('1')
    expect(slider.max).toBe('32')
    fireEvent.change(slider, { target: { value: '13' } })
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: '#fff8e7' }))
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: '横线' }))
    first.unmount()

    render(<Harness />)
    await waitFor(() => {
      const paper = document.querySelector('[data-background]') as HTMLElement
      expect(paper.getAttribute('data-background')).toBe('ruled')
      expect(paper.style.backgroundColor).toBe('rgb(255, 248, 231)')
    })
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    expect((screen.getByRole('slider', { name: '笔尖' }) as HTMLInputElement).value).toBe('13')
  })

  it('records a stroke from real pointer events', () => {
    render(<Harness />)
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 10, clientY: 20 })
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 80, clientY: 100 })
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 80, clientY: 100 })
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    expect(screen.getByText(/1 笔/)).not.toBeNull()
  })

  it('stores Apple Pencil pressure in the document', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 2, pointerType: 'pen', pressure: 0.35, clientX: 10, clientY: 20 })
    fireEvent.pointerMove(svg, { pointerId: 2, pointerType: 'pen', pressure: 0.55, clientX: 80, clientY: 100 })
    fireEvent.pointerUp(svg, { pointerId: 2, pointerType: 'pen', pressure: 0, clientX: 80, clientY: 100 })
    expect(changes.at(-1)?.strokes[0]?.points[0]?.pressure).toBeCloseTo(0.35, 6)
    expect(changes.at(-1)?.strokes[0]?.points.at(-1)?.pressure).toBeCloseTo(0.55, 6)
  })

  it('does not turn touch or palm contacts into strokes', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 3, pointerType: 'touch', pressure: 1, clientX: 10, clientY: 20 })
    fireEvent.pointerUp(svg, { pointerId: 3, pointerType: 'touch', clientX: 80, clientY: 100 })
    expect(changes).toHaveLength(0)
    expect(svg.querySelectorAll('path')).toHaveLength(0)
  })
})
