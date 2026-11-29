// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { HandwritingEditor } from '../src/client/HandwritingEditor.tsx'
import { createHandwritingDocument, type HandwritingDocument as Document } from '../src/model.ts'
import * as handwritingRender from '../src/render.ts'
import { PENCIL_DOUBLE_TAP_EVENT } from '../src/pencil.ts'
import { DARK_PAPER_COLOR, loadHandwritingPreferences } from '../src/preferences.ts'

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals() })

function longPress(element: HTMLElement): void {
  vi.useFakeTimers()
  fireEvent.pointerDown(element, { button: 0, pointerId: 1, clientX: 0, clientY: 0 })
  act(() => { vi.advanceTimersByTime(500) })
  fireEvent.pointerUp(element, { pointerId: 1 })
  fireEvent.click(element)
  vi.useRealTimers()
}

function doubleTap(): void {
  act(() => { window.dispatchEvent(new CustomEvent(PENCIL_DOUBLE_TAP_EVENT, { detail: { version: 1 } })) })
}

function Harness({ initial = createHandwritingDocument() }: { initial?: Document }) {
  const [document, setDocument] = useState(initial)
  return <HandwritingEditor document={document} onChange={setDocument} />
}

describe('HandwritingEditor', () => {
  it('opens the active tool on a second click and still supports long press', () => {
    render(<Harness />)
    const eraser = screen.getByRole('button', { name: '橡皮' })
    fireEvent.click(eraser)
    expect(eraser.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('整笔擦除')).toBeNull()
    fireEvent.click(eraser)
    expect(screen.getByText('整笔擦除')).not.toBeNull()
    fireEvent.click(eraser)
    expect(screen.queryByText('整笔擦除')).toBeNull()
    longPress(eraser)
    expect(screen.getByText('整笔擦除')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    expect(screen.queryByText('整笔擦除')).toBeNull()
  })

  it('toggles between eraser and the previous non-eraser tool on pencil double tap', () => {
    render(<Harness />)
    doubleTap()
    expect(screen.getByRole('button', { name: '橡皮', pressed: true })).toBeTruthy()
    doubleTap()
    expect(screen.getByRole('button', { name: '钢笔', pressed: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '荧光笔' }))
    doubleTap()
    expect(screen.getByRole('button', { name: '橡皮', pressed: true })).toBeTruthy()
    doubleTap()
    expect(screen.getByRole('button', { name: '荧光笔', pressed: true })).toBeTruthy()
  })

  it('handles one double tap across mounted editors and cleans up the active editor', () => {
    const first = render(<Harness />)
    const second = render(<Harness />)
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    try {
      writes.mockClear()
      doubleTap()
      expect(writes).toHaveBeenCalledTimes(1)
      expect(screen.getAllByRole('button', { name: '橡皮', pressed: true })).toHaveLength(2)
      second.unmount()
      writes.mockClear()
      doubleTap()
      expect(writes).toHaveBeenCalledTimes(1)
      first.unmount()
      writes.mockClear()
      doubleTap()
      expect(writes).not.toHaveBeenCalled()
      const third = render(<Harness />)
      fireEvent.pointerDown(third.container.querySelector('[data-history]')!, { button: 0 })
      doubleTap()
      expect(writes).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: '橡皮', pressed: true })).toBeTruthy()
    } finally {
      writes.mockRestore()
    }
  })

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

  it('offers continuous nib and pressure sliders and carries preferences to a later document', async () => {
    const first = render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    const slider = screen.getByRole('slider', { name: '笔尖' }) as HTMLInputElement
    expect(slider.min).toBe('1')
    expect(slider.max).toBe('32')
    fireEvent.change(slider, { target: { value: '13' } })
    fireEvent.change(screen.getByRole('slider', { name: '压力敏感' }), { target: { value: '0.5' } })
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
    expect((screen.getByRole('slider', { name: '压力敏感' }) as HTMLInputElement).value).toBe('0.5')
  })

  it('calculates only the active stroke as the pen moves over a populated page', () => {
    const initial = createHandwritingDocument()
    const committed = {
      id: 's-existing', tool: 'pen' as const, color: '#252a33', size: 3, penStyle: 'pen' as const,
      points: [{ x: 20, y: 20, pressure: 0.6 }, { x: 60, y: 80, pressure: 0.6 }],
    }
    const paths = vi.spyOn(handwritingRender, 'strokePathOf')
    try {
      render(<Harness initial={{ ...initial, strokes: [committed] }} />)
      const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
      Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
      Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
      expect(paths).toHaveBeenCalledExactlyOnceWith(committed)
      paths.mockClear()
      fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 10, clientY: 20 })
      fireEvent.pointerMove(svg, { pointerId: 1, clientX: 80, clientY: 100 })
      fireEvent.pointerMove(svg, { pointerId: 1, clientX: 80, clientY: 100 })
      expect(paths).toHaveBeenCalledTimes(2)
      fireEvent.pointerUp(svg, { pointerId: 1, clientX: 80, clientY: 100 })
      expect(paths.mock.calls.every(([stroke]) => stroke !== committed)).toBe(true)
      expect(svg.querySelectorAll('path')).toHaveLength(2)
    } finally {
      paths.mockRestore()
    }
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

  it('draws with a 3 px nib and 30% pressure sensitivity by default', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    expect((screen.getByRole('slider', { name: '笔尖' }) as HTMLInputElement).value).toBe('3')
    expect((screen.getByRole('slider', { name: '压力敏感' }) as HTMLInputElement).value).toBe('0.3')
    fireEvent.click(screen.getByRole('button', { name: '钢笔', pressed: true }))
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 2, pointerType: 'pen', pressure: 0.35, clientX: 10, clientY: 20 })
    fireEvent.pointerMove(svg, { pointerId: 2, pointerType: 'pen', pressure: 0.55, clientX: 80, clientY: 100 })
    fireEvent.pointerUp(svg, { pointerId: 2, pointerType: 'pen', pressure: 0, clientX: 80, clientY: 100 })
    expect(changes.at(-1)?.strokes[0]?.size).toBe(3)
    expect(changes.at(-1)?.strokes[0]?.points[0]?.pressure).toBeCloseTo(0.595, 6)
    expect(changes.at(-1)?.strokes[0]?.points.at(-1)?.pressure).toBeCloseTo(0.655, 6)
  })

  it('uses dark paper and light ink for a fresh dark theme', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    render(<Harness />)
    await waitFor(() => {
      const paper = document.querySelector('[data-paper-color]') as HTMLElement
      expect(paper.getAttribute('data-paper-color')).toBe(DARK_PAPER_COLOR)
      expect(paper.style.backgroundColor).toBe('rgb(32, 36, 43)')
    })
    expect(loadHandwritingPreferences().tools.pen.size).toBe(3)
    expect(loadHandwritingPreferences().tools.pen.pressure).toBe(0.3)
    expect(loadHandwritingPreferences().tools.pen.colors[0]).toBe('#f5f5f5')
  })

  it('switches default black ink to light ink when choosing dark paper on a blank document', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: DARK_PAPER_COLOR }))
    const paper = document.querySelector('[data-paper-color]') as HTMLElement
    expect(paper.style.backgroundColor).toBe('rgb(32, 36, 43)')
    expect((screen.getByRole('button', { name: '颜色槽 1' }) as HTMLElement).style.background).toBe('rgb(245, 245, 245)')
  })

  it('applies the configured pressure sensitivity to stored points', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    fireEvent.change(screen.getByRole('slider', { name: '压力敏感' }), { target: { value: '0.5' } })
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 2, pointerType: 'pen', pressure: 0.4, clientX: 10, clientY: 20 })
    fireEvent.pointerMove(svg, { pointerId: 2, pointerType: 'pen', pressure: 0.8, clientX: 80, clientY: 100 })
    fireEvent.pointerUp(svg, { pointerId: 2, pointerType: 'pen', pressure: 0, clientX: 80, clientY: 100 })
    expect(changes.at(-1)?.strokes[0]?.points[0]?.pressure).toBeCloseTo(0.55, 6)
    expect(changes.at(-1)?.strokes[0]?.points.at(-1)?.pressure).toBeCloseTo(0.75, 6)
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
