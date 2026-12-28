// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { InkTiming } from '../src/client/inkTiming.ts'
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
  it('previews only visible pen surfaces, acknowledges after painting and keeps edits in the editor', () => {
    const postMessage = vi.fn(), change = vi.fn()
    vi.stubGlobal('__DSH_MOBILE_SHELL__', { bridgeVersion: 1, capabilities: ['pencilPreview'] })
    vi.stubGlobal('webkit', { messageHandlers: { dshMobile: { postMessage } } })
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const tick = () => act(() => { for (const f of frames.splice(0)) f(performance.now()) })
    const view = render(<HandwritingEditor cacheInk document={createHandwritingDocument()} onChange={change} />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(5, -10, 480, 300))
    window.dispatchEvent(new Event('scroll'))
    tick()
    const surface = postMessage.mock.calls.at(-1)?.[0]
    expect(surface?.type).toBe('inkSurface')
    expect(surface.geometry.slice(0, 4)).toEqual([5, 0, 480, 290])
    fireEvent.pointerDown(svg, { pointerType: 'pen', pointerId: 1, button: 0, clientX: 35, clientY: 30 })
    fireEvent.pointerUp(svg, { pointerType: 'pen', pointerId: 1, clientX: 45, clientY: 35 })
    tick()
    expect(postMessage).toHaveBeenCalledTimes(1)
    tick()
    expect(postMessage.mock.calls.at(-1)?.[0]).toEqual({ bridgeVersion: 1, type: 'inkPainted', id: surface.id, rgb: surface.rgb })
    expect(change).toHaveBeenCalledTimes(1)
    expect(change.mock.calls[0]![0].strokes).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '橡皮' }))
    expect(postMessage.mock.calls.at(-1)?.[0]).toEqual({ bridgeVersion: 1, type: 'inkSurface', id: surface.id, rgb: surface.rgb })
    fireEvent.click(screen.getByRole('button', { name: '书写诊断' }))
    expect(postMessage.mock.calls.at(-1)?.[0]).toEqual({ bridgeVersion: 1, type: 'inkReport' })
    act(() => { window.dispatchEvent(new CustomEvent('dsh-pencil-report', { detail: [1, 3, 2, 2, 8] })) })
    expect(screen.getByText(/落笔 3 · 预览 2 · 回执 2 · 原生最大输入延迟 8 ms/)).toBeTruthy()
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(screen.queryByText(/本页 Pencil/)).toBeNull()
    view.unmount()
  })

  it('does not count a suspended page or stale contacts as foreground drawing latency', () => {
    vi.useFakeTimers()
    const timing = new InkTiming()
    timing.begin()
    try {
      vi.advanceTimersByTime(100)
      timing.sample(1)
      expect(timing.summary()).toContain('最大输入延迟 99 ms')
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(108_000)
      document.dispatchEvent(new Event('visibilitychange'))
      timing.sample(1)
      expect(timing.summary()).toContain('最大输入延迟 0 ms · 最长等帧 0 ms')
    } finally { timing.dispose() }
  })

  it('opens the active tool on a second click and still supports long press', () => {
    render(<Harness />)
    const eraser = screen.getByRole('button', { name: '橡皮' })
    fireEvent.click(eraser)
    expect(eraser.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('笔画橡皮擦')).toBeNull()
    fireEvent.click(eraser)
    expect(screen.getByText('笔画橡皮擦')).not.toBeNull()
    fireEvent.click(eraser)
    expect(screen.queryByText('笔画橡皮擦')).toBeNull()
    longPress(eraser)
    expect(screen.getByText('笔画橡皮擦')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    expect(screen.queryByText('笔画橡皮擦')).toBeNull()
  })

  it('explains all three erasers and offers presets plus continuous sizing where meaningful', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '橡皮' }))
    fireEvent.click(screen.getByRole('button', { name: '橡皮', pressed: true }))
    expect(screen.getByText('沿拖动轨迹连续擦除一小段')).not.toBeNull()
    expect(document.querySelector('[data-eraser-preview="standard"]')).not.toBeNull()
    expect((screen.getByRole('slider', { name: '橡皮大小' }) as HTMLInputElement).value).toBe('16')
    fireEvent.click(screen.getByRole('button', { name: '大', exact: true }))
    expect(screen.getByRole('button', { name: '大', pressed: true })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '精细橡皮擦' }))
    expect(screen.getByText('只擦除橡皮圈覆盖的细小区域')).not.toBeNull()
    fireEvent.pointerMove(screen.getByRole('img', { name: '手写区域' }), { pointerType: 'pen', pointerId: 4, clientX: 20, clientY: 30 })
    const cursor = document.querySelector('[data-eraser-cursor]')!
    expect(cursor.getAttribute('r')).toBe('28')
    expect(cursor.getAttribute('visibility')).toBe('visible')
    fireEvent.change(screen.getByRole('slider', { name: '橡皮大小' }), { target: { value: '23' } })
    expect(cursor.getAttribute('r')).toBe('23')
    expect(screen.getByRole('button', { name: '大', pressed: false })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '笔画橡皮擦' }))
    expect(screen.getByText('轻触一下，即可擦除整个连续笔画')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '大', exact: true })).toBeNull()
    expect(screen.queryByRole('slider', { name: '橡皮大小' })).toBeNull()
    expect(document.querySelector('[data-eraser-cursor]')).toBeNull()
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

  it('replaces pen colors with quick eraser sizes and shares the radius with settings', () => {
    render(<Harness />)
    const pen = screen.getByRole('button', { name: '钢笔' })
    expect(screen.getAllByRole('button', { name: /颜色槽/ })).toHaveLength(3)

    doubleTap()
    const sizes = within(screen.getByRole('group', { name: '橡皮大小' }))
    expect(screen.queryByRole('button', { name: '颜色槽 1' })).toBeNull()
    expect(sizes.getAllByRole('button')).toHaveLength(3)
    expect(sizes.getByRole('button', { name: '橡皮大小 中', pressed: true })).toBeTruthy()
    fireEvent.click(sizes.getByRole('button', { name: '橡皮大小 大' }))
    expect(sizes.getByRole('button', { name: '橡皮大小 大', pressed: true })).toBeTruthy()
    expect(document.querySelector('[data-eraser-cursor]')?.getAttribute('r')).toBe('28')
    expect(loadHandwritingPreferences().eraserRadius).toBe(28)

    fireEvent.click(screen.getByRole('button', { name: '橡皮', pressed: true }))
    const slider = screen.getByRole('slider', { name: '橡皮大小' }) as HTMLInputElement
    expect(slider.value).toBe('28')
    fireEvent.change(slider, { target: { value: '8' } })
    expect(sizes.getByRole('button', { name: '橡皮大小 小', pressed: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '笔画橡皮擦' }))
    expect(screen.queryByRole('group', { name: '橡皮大小' })).toBeNull()

    doubleTap()
    expect(pen.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('button', { name: /颜色槽/ })).toHaveLength(3)
  })

  it('keeps the eraser and its hit area aligned across a scrolled, scaled paper', () => {
    const strokes = [20, 120, 220].map(y => ({
      id: String(y), tool: 'pen' as const, color: '#252a33', size: 3,
      points: [{ x: 15, y, pressure: 0.7 }, { x: 25, y, pressure: 0.7 }],
    }))
    render(<Harness initial={createHandwritingDocument({ strokes })} />)
    fireEvent.click(screen.getByRole('button', { name: '橡皮' }))
    const svg = screen.getByRole('img', { name: '手写区域' })
    const cursor = svg.querySelector('[data-eraser-cursor]')!
    const rect = vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(25, 400, 1440, 900))
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    const pen = { pointerType: 'pen', pointerId: 1, button: 0, clientX: 55, clientY: 430 }
    fireEvent.pointerDown(svg, pen)
    expect(cursor.getAttribute('cy')).toBe('20')
    rect.mockReturnValue(new DOMRect(25, 100, 1440, 900))
    fireEvent.scroll(svg.parentElement!.parentElement!)
    expect(cursor.getAttribute('visibility')).toBe('hidden')
    fireEvent.pointerMove(svg, pen)
    expect(cursor.getAttribute('cx')).toBe('20')
    expect(cursor.getAttribute('cy')).toBe('220')
    fireEvent.pointerUp(svg, pen)
    expect(cursor.getAttribute('visibility')).toBe('hidden')
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(svg.querySelectorAll('path')).toHaveLength(3)
  })

  it('retains a stalled Pencil stroke, accepts the next contact and ignores a late release', () => {
    const change = vi.fn()
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={change} />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 600))
    Object.defineProperty(svg, 'setPointerCapture', { value: () => {} })
    Object.defineProperty(svg, 'hasPointerCapture', { value: () => false })
    const pen = { pointerType: 'pen', pointerId: 4, button: 0, isPrimary: true, clientX: 20, clientY: 10 }
    fireEvent.pointerDown(svg, pen)
    fireEvent.pointerMove(svg, { ...pen, clientX: 40 })
    fireEvent.pointerDown(svg, { ...pen, pointerId: 5, clientX: 150 })
    fireEvent.pointerUp(svg, pen)
    fireEvent.pointerUp(svg, { ...pen, pointerId: 5, clientX: 170 })
    const result = change.mock.lastCall![0] as Document
    expect(result.strokes.map(stroke => stroke.points.map(p => p.x))).toEqual([[20, 40], [150, 170]])
  })

  it('keeps a held Pencil active and saves exactly once if capture silently disappears', () => {
    vi.useFakeTimers()
    const change = vi.fn()
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={change} />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    let held = true
    Object.defineProperty(svg, 'setPointerCapture', { value: () => {} })
    Object.defineProperty(svg, 'hasPointerCapture', { value: () => held })
    const pen = { pointerType: 'pen', pointerId: 8, button: 0, clientX: 20, clientY: 10 }
    fireEvent.pointerDown(svg, pen)
    act(() => vi.advanceTimersByTime(1500))
    expect(change).not.toHaveBeenCalled()
    held = false
    act(() => vi.advanceTimersByTime(310))
    fireEvent.pointerUp(svg, pen)
    expect(change).toHaveBeenCalledOnce()
    expect(change.mock.lastCall![0].strokes).toHaveLength(1)
    fireEvent.pointerDown(svg, { ...pen, pointerId: 9 })
    fireEvent(window, new Event('pagehide'))
    expect(change.mock.lastCall![0].strokes).toHaveLength(2)
  })

  it('switches the toolbar and the next contact together on double tap', () => {
    const line = { id: 'existing', tool: 'pen' as const, color: '#252a33', size: 3, points: [
      { x: 15, y: 20, pressure: 0.7 }, { x: 25, y: 20, pressure: 0.7 },
    ] }
    render(<Harness initial={createHandwritingDocument({ strokes: [line] })} />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 600))
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    const contact = { pointerType: 'pen', pointerId: 1, button: 0, clientX: 20, clientY: 20 }

    act(() => {
      doubleTap()
      expect(screen.getByRole('button', { name: '橡皮', pressed: true })).toBeTruthy()
      fireEvent.pointerDown(svg, contact)
      fireEvent.pointerUp(svg, contact)
    })
    expect(svg.querySelectorAll('path')).toHaveLength(0)
    expect(screen.getByRole('button', { name: '橡皮', pressed: true })).toBeTruthy()
    act(() => {
      doubleTap()
      expect(screen.getByRole('button', { name: '钢笔', pressed: true })).toBeTruthy()
      fireEvent.pointerDown(svg, contact)
      fireEvent.pointerUp(svg, contact)
    })
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '钢笔', pressed: true })).toBeTruthy()
  })

  it.each(['pointerMove', 'pointerUp'] as const)('erases a fast sweep between samples on %s', input => {
    const line = { id: 'target', tool: 'pen' as const, color: '#252a33', size: 3, points: [
      { x: 50, y: 20, pressure: 0.7 }, { x: 50, y: 80, pressure: 0.7 },
    ] }
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    render(<Harness initial={createHandwritingDocument({ strokes: [line] })} />)
    fireEvent.click(screen.getByRole('button', { name: '橡皮' }))
    const svg = screen.getByRole('img', { name: '手写区域' })
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 600))
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    const start = { pointerType: 'pen', pointerId: 1, button: 0, clientX: 8, clientY: 50 }
    const end = { ...start, clientX: 92 }

    fireEvent.pointerDown(svg, start)
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    fireEvent[input](svg, end)
    if (input === 'pointerMove') act(() => { frames.splice(0).forEach(frame => frame(0)) })
    expect(svg.querySelectorAll('path')).toHaveLength(0)
    if (input === 'pointerMove') fireEvent.pointerUp(svg, end)
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(svg.querySelectorAll('path')).toHaveLength(1)
  })

  it('handles successive double taps while another mounted editor is read-only', () => {
    render(<Harness />)
    const preview = render(<HandwritingEditor document={createHandwritingDocument()} onChange={vi.fn()} readOnly />)
    fireEvent.pointerDown(within(preview.container).getByRole('img', { name: '手写区域' }))
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    try {
      act(() => {
        doubleTap()
        expect(loadHandwritingPreferences().tool).toBe('eraser')
        doubleTap()
        expect(loadHandwritingPreferences().tool).toBe('pen')
      })
      expect(writes).toHaveBeenCalledTimes(2)
    } finally {
      writes.mockRestore()
    }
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

  it('reveals the added page inside the canvas viewport', () => {
    render(<Harness />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    const viewport = svg.parentElement!.parentElement!
    viewport.scrollTop = 180
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 455))
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -167, 960, 1200))

    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: '增加一页' }))

    expect(svg.getAttribute('viewBox')).toBe('0 0 960 1200')
    expect(viewport.scrollTop).toBe(613)
  })

  it('scrolls a long page with a finger and ignores palm movement during a pen stroke', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument({ height: 1200 })} onChange={doc => { changes.push(doc) }} />)
    const svg = screen.getByRole('img', { name: '手写区域' })
    const viewport = svg.parentElement!.parentElement!
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 1200))
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    const finger = { button: 0, pointerId: 3, pointerType: 'touch', isPrimary: true, clientX: 50 }
    const pen = { button: 0, pointerId: 4, pointerType: 'pen', isPrimary: true, clientX: 100 }

    fireEvent.pointerDown(svg, { ...finger, clientY: 240 })
    fireEvent.pointerMove(svg, { ...finger, clientY: 236 })
    expect(viewport.scrollTop).toBe(0)
    fireEvent.pointerMove(svg, { ...finger, clientY: 140 })
    expect(viewport.scrollTop).toBe(100)
    expect(changes).toHaveLength(0)

    fireEvent.pointerDown(svg, { ...pen, clientY: 20 })
    fireEvent.pointerMove(svg, { ...finger, clientY: 50 })
    fireEvent.pointerUp(svg, { ...pen, clientY: 40 })
    fireEvent.pointerMove(svg, { ...finger, clientY: 25 })
    fireEvent.pointerUp(svg, { ...finger, clientY: 25 })
    expect(viewport.scrollTop).toBe(100)
    expect(changes.at(-1)?.strokes).toHaveLength(1)
  })

  it('removes the last page and can undo the deletion with its original ink', () => {
    const line = {
      id: 'crossing', tool: 'pen' as const, color: '#252a33', size: 3,
      points: [{ x: 30, y: 550, pressure: 0.5 }, { x: 50, y: 650, pressure: 0.9 }],
    }
    const last = { ...line, id: 'last', points: [{ x: 60, y: 720, pressure: 0.7 }] }
    const initial = createHandwritingDocument({ height: 1200, strokes: [line, last] })
    const changes: Document[] = []
    render(<HandwritingEditor document={initial} onChange={doc => { changes.push(doc) }} />)
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    fireEvent.click(screen.getByRole('button', { name: '删除最后一页' }))
    expect(changes.at(-1)).toEqual({
      ...initial, height: 600, strokes: [{ ...line, points: [line.points[0], { x: 40, y: 600, pressure: 0.7 }] }],
    })
    fireEvent.click(screen.getByRole('button', { name: '页面' }))
    expect(screen.queryByRole('button', { name: '删除最后一页' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(changes.at(-1)).toEqual(initial)
    fireEvent.click(screen.getByRole('button', { name: '重做' }))
    expect(changes.at(-1)?.height).toBe(600)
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
    const slider = screen.getByRole('slider', { name: '笔画粗细' }) as HTMLInputElement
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
    expect((screen.getByRole('slider', { name: '笔画粗细' }) as HTMLInputElement).value).toBe('13')
    expect((screen.getByRole('slider', { name: '压力敏感' }) as HTMLInputElement).value).toBe('0.5')
  })

  it('links three nib presets with the custom thickness slider', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    fireEvent.click(screen.getByRole('button', { name: '笔画粗细 12 px' }))
    expect((screen.getByRole('slider', { name: '笔画粗细' }) as HTMLInputElement).value).toBe('12')
    expect(screen.getByRole('button', { name: '笔画粗细 12 px', pressed: true })).not.toBeNull()
    fireEvent.change(screen.getByRole('slider', { name: '笔画粗细' }), { target: { value: '13' } })
    expect(screen.getByRole('button', { name: '笔画粗细 12 px', pressed: false })).not.toBeNull()
  })

  it('recreates suspended canvases from the original white strokes and retains undo', () => {
    const fills: string[] = []
    const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>()
    vi.stubGlobal('Path2D', class { addPath() {} })
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      if (!contexts.has(this)) {
        const context = {
          canvas: this, fillStyle: '#000000', setTransform() {}, clearRect() {},
          fill() { fills.push(this.fillStyle) },
        }
        contexts.set(this, context as unknown as CanvasRenderingContext2D)
      }
      return contexts.get(this)!
    })
    try {
      const change = vi.fn()
      const view = render(<HandwritingEditor preservePaper cacheInk document={createHandwritingDocument({ paperColor: DARK_PAPER_COLOR })} onChange={change} />)
      const svg = screen.getByRole('img', { name: '手写区域' })
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 600))
      const [oldBacking, oldLive] = view.container.querySelectorAll('canvas')
      fireEvent.pointerDown(svg, { pointerType: 'pen', pointerId: 1, button: 0, clientX: 20, clientY: 30 })
      fireEvent.pointerUp(svg, { pointerId: 1, clientX: 25, clientY: 35 })
      expect(change.mock.calls[0]![0].strokes[0].color).toBe('#f5f5f5')
      expect(new Set(fills)).toEqual(new Set(['#f5f5f5']))
      fills.length = 0
      fireEvent(window, new Event('pagehide'))
      fireEvent(window, new Event('pageshow'))
      fireEvent(document, new Event('visibilitychange'))
      const [backing, live] = view.container.querySelectorAll('canvas')
      expect(backing).not.toBe(oldBacking)
      expect(live).not.toBe(oldLive)
      expect(fills).toEqual(['#f5f5f5'])
      expect(change).toHaveBeenCalledOnce()
      expect(screen.getByRole('img', { name: '手写区域' })).toBe(svg)
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
      expect(change.mock.calls[1]![0].strokes).toHaveLength(0)
    } finally {
      getContext.mockRestore()
    }
  })

  it('falls back to white vectors if a dark sheet silently paints black', () => {
    vi.useFakeTimers()
    vi.stubGlobal('Path2D', class {})
    const getImageData = vi.fn(() => ({ data: new Uint8ClampedArray([0, 0, 0, 239]) }))
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fill: vi.fn(), clearRect: vi.fn(), setTransform: vi.fn(), getImageData,
    } as unknown as CanvasRenderingContext2D)
    try {
      const change = vi.fn()
      const sheet = createHandwritingDocument({ paperColor: DARK_PAPER_COLOR, strokes: [{
        id: 's1', color: '#f5f5f5', tool: 'pen', rendering: 'direct', size: 3,
        points: [{ x: 30, y: 20, pressure: 0.7 }],
      }] })
      const view = render(<HandwritingEditor cacheInk document={sheet} onChange={change} />)
      expect(getImageData).not.toHaveBeenCalled()
      act(() => { vi.advanceTimersByTime(500) })
      expect(getImageData).toHaveBeenCalledWith(60, 40, 1, 1)
      expect(view.container.querySelector('canvas')).toBeNull()
      expect(screen.getByRole('img', { name: '手写区域' }).querySelector('path')?.getAttribute('fill')).toBe('#f5f5f5')
      expect(change).not.toHaveBeenCalled()
    } finally {
      getContext.mockRestore()
    }
  })

  it('paints only appended ink on a long paper, rebuilds on undo and preserves ink after context loss', () => {
    const context = { fill: vi.fn(), setTransform: vi.fn(), clearRect: vi.fn() }
    const live = { ...context, fill: vi.fn(), clearRect: vi.fn(), canvas: { width: 960, height: 600 } }
    const append = vi.fn()
    vi.stubGlobal('Path2D', class { addPath = append })
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return (this.hasAttribute('data-live-ink') ? live : context) as unknown as CanvasRenderingContext2D
    })
    const strokes = Array.from({ length: 302 }, (_, i) => ({
      id: 's' + i, tool: 'pen' as const, color: '#252a33', size: 3,
      points: [{ x: 20, y: i, pressure: 0.6 }, { x: 60, y: i, pressure: 0.6 }],
    }))
    try {
      const view = render(<HandwritingEditor cacheInk document={{ ...createHandwritingDocument(), strokes }} onChange={vi.fn()} />)
      const svg = screen.getByRole('img', { name: '手写区域' })
      Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 600))
      expect(context.fill).toHaveBeenCalledTimes(302)
      context.fill.mockClear()
      context.clearRect.mockClear()
      fireEvent.pointerDown(svg, { pointerType: 'pen', pointerId: 1, button: 0, clientX: 20, clientY: 30 })
      expect(svg.querySelectorAll('path')).toHaveLength(0)
      expect(live.fill).toHaveBeenCalledOnce()
      fireEvent.pointerMove(svg, { pointerType: 'pen', pointerId: 1, clientX: 23, clientY: 32 })
      expect(live.fill).toHaveBeenCalledTimes(2)
      expect(context.fill).not.toHaveBeenCalled()
      fireEvent.pointerUp(svg, { pointerId: 1, clientX: 25, clientY: 35 })
      expect(append).toHaveBeenCalledTimes(3)
      expect(live.clearRect).toHaveBeenCalledOnce()
      expect(context.fill).toHaveBeenCalledOnce()
      expect(context.clearRect).not.toHaveBeenCalled()
      expect(svg.querySelectorAll('path')).toHaveLength(0)
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
      expect(context.clearRect).toHaveBeenCalledOnce()
      expect(context.fill).toHaveBeenCalledTimes(303)
      fireEvent(view.container.querySelector('canvas')!, new Event('contextlost'))
      expect(svg.querySelectorAll('path')).toHaveLength(302)
    } finally {
      getContext.mockRestore()
    }
  })

  it('continues the current stroke in SVG when the live surface is lost', () => {
    vi.stubGlobal('Path2D', class { addPath = vi.fn() })
    const context = { canvas: { width: 960, height: 600 }, fill: vi.fn(), setTransform: vi.fn(), clearRect: vi.fn() }
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
    try {
      const change = vi.fn()
      const view = render(<HandwritingEditor cacheInk document={createHandwritingDocument()} onChange={change} />)
      const svg = screen.getByRole('img', { name: '手写区域' })
      Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 600))
      fireEvent.pointerDown(svg, { pointerType: 'pen', pointerId: 1, button: 0, clientX: 20, clientY: 30 })
      fireEvent(view.container.querySelector('[data-live-ink]')!, new Event('contextlost'))
      expect(svg.querySelectorAll('path')).toHaveLength(1)
      fireEvent.pointerUp(svg, { pointerId: 1, clientX: 25, clientY: 35 })
      expect(change.mock.calls.at(-1)![0].strokes[0].points).toHaveLength(2)
      expect(svg.querySelectorAll('path')).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: '书写诊断' }))
      expect(screen.getByText(/最大输入延迟/)).toBeTruthy()
    } finally { getContext.mockRestore() }
  })

  it('calculates only the active stroke as the pen moves over a populated page', () => {
    const initial = createHandwritingDocument()
    const committed = {
      id: 's-existing', tool: 'pen' as const, color: '#252a33', size: 3, penStyle: 'pen' as const,
      points: [{ x: 20, y: 20, pressure: 0.6 }, { x: 60, y: 80, pressure: 0.6 }],
    }
    const paths = vi.spyOn(handwritingRender, 'strokePathOf')
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    try {
      render(<Harness initial={{ ...initial, strokes: [committed] }} />)
      const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
      Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
      Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
      expect(paths).toHaveBeenCalledExactlyOnceWith(committed)
      paths.mockClear()
      fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 10, clientY: 20 })
      fireEvent.pointerMove(svg, { pointerId: 1, clientX: 80, clientY: 100 })
      fireEvent.pointerMove(svg, { pointerId: 1, clientX: 90, clientY: 110 })
      expect(paths).toHaveBeenCalledTimes(1)
      expect(frames).toHaveLength(1)
      act(() => { frames.splice(0).forEach(callback => callback(0)) })
      expect(paths).toHaveBeenCalledTimes(2)
      fireEvent.pointerUp(svg, { pointerId: 1, clientX: 90, clientY: 110 })
      expect(paths).toHaveBeenCalledTimes(2)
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

  it('caches the paper transform and flushes pending samples on pointer up', () => {
    const changes: Document[] = []
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    const rect = vi.fn(() => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }))
    Object.defineProperty(svg, 'getBoundingClientRect', { value: rect })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 10, clientY: 20 })
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 50, clientY: 60 })
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 80, clientY: 100 })
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 80, clientY: 100 })
    expect(rect).toHaveBeenCalledTimes(1)
    expect(changes.at(-1)?.strokes[0]?.points).toHaveLength(3)
    expect(frames).toHaveLength(1)
  })

  it('keeps the release endpoint on a fast stroke and ignores cancellation coordinates', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    fireEvent.pointerDown(svg, { button: 0, pointerId: 1, pointerType: 'pen', pressure: 0.4, clientX: 10, clientY: 20 })
    fireEvent.pointerUp(svg, { pointerId: 1, pointerType: 'pen', pressure: 0, clientX: 20, clientY: 25 })
    const fastStroke = changes.at(-1)?.strokes[0]
    expect(fastStroke?.points).toHaveLength(2)
    expect(fastStroke?.points.at(-1)).toEqual({ x: 20, y: 25, pressure: fastStroke?.points[0]?.pressure })

    fireEvent.pointerDown(svg, { button: 0, pointerId: 2, pointerType: 'pen', pressure: 0.4, clientX: 30, clientY: 40 })
    fireEvent.pointerMove(svg, { pointerId: 2, pointerType: 'pen', pressure: 0.5, clientX: 35, clientY: 43 })
    fireEvent.pointerCancel(svg, { pointerId: 2, pointerType: 'pen', clientX: 100, clientY: 100 })
    expect(changes.at(-1)?.strokes[1]?.points.at(-1)).toMatchObject({ x: 35, y: 43 })
  })

  it('retains close samples through a tight pen turn', () => {
    const change = vi.fn()
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={change} />)
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    const pen = { button: 0, pointerId: 1, pointerType: 'pen', pressure: 0.5 }
    fireEvent.pointerDown(svg, { ...pen, clientX: 20, clientY: 20 })
    fireEvent.pointerMove(svg, { ...pen, clientX: 21, clientY: 20 })
    fireEvent.pointerMove(svg, { ...pen, clientX: 21, clientY: 21 })
    fireEvent.pointerMove(svg, { ...pen, clientX: 20, clientY: 21 })
    fireEvent.pointerUp(svg, { ...pen, clientX: 20, clientY: 21 })
    const recorded = change.mock.lastCall?.[0].strokes[0] as Document['strokes'][number]
    expect(recorded.rendering).toBe('direct')
    expect(recorded.points.map(({ x, y }) => [x, y])).toEqual([[20, 20], [21, 20], [21, 21], [20, 21]])
  })

  it('shows rapid pen contacts before React has committed their document', () => {
    render(<Harness />)
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    act(() => {
      for (const [index, x] of [10, 20, 30].entries()) {
        fireEvent.pointerDown(svg, { pointerType: 'pen', pointerId: 1, button: 0, clientX: x, clientY: 20 })
        expect(svg.querySelectorAll('path[d]')).toHaveLength(index + 1)
        fireEvent.pointerUp(svg, { pointerType: 'pen', pointerId: 1, clientX: x, clientY: 30 })
        expect(svg.querySelectorAll('path[d]')).toHaveLength(index + 1)
      }
    })
    expect(svg.querySelectorAll('path[d]')).toHaveLength(3)
    expect(svg.querySelector('g[aria-hidden] path')).toBeNull()
    expect(screen.getByText(/3 笔/)).toBeTruthy()
  })

  it('draws with a 3 px nib and 30% pressure sensitivity by default', () => {
    const changes: Document[] = []
    render(<HandwritingEditor document={createHandwritingDocument()} onChange={document => { changes.push(document) }} />)
    fireEvent.click(screen.getByRole('button', { name: '钢笔' }))
    expect((screen.getByRole('slider', { name: '笔画粗细' }) as HTMLInputElement).value).toBe('3')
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

  it('adapts default ink to existing paper without recoloring history or custom colors', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    const existing = { id: 'existing', tool: 'pen' as const, color: '#252a33', size: 3, points: [{ x: 20, y: 20, pressure: 0.7 }, { x: 60, y: 80, pressure: 0.7 }] }
    const initial = { ...createHandwritingDocument({ paperColor: DARK_PAPER_COLOR }), strokes: [existing] }
    const changes: Document[] = []
    render(<HandwritingEditor document={initial} onChange={document => { changes.push(document) }} />)
    expect((screen.getByRole('button', { name: '颜色槽 1' }) as HTMLElement).style.background).toBe('rgb(245, 245, 245)')
    const svg = screen.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
    Object.defineProperty(svg, 'setPointerCapture', { value: () => undefined })
    const draw = (pointerId: number): void => {
      fireEvent.pointerDown(svg, { button: 0, pointerId, pointerType: 'pen', clientX: 10, clientY: 20 })
      fireEvent.pointerMove(svg, { pointerId, pointerType: 'pen', clientX: 80, clientY: 100 })
      fireEvent.pointerUp(svg, { pointerId, pointerType: 'pen', clientX: 80, clientY: 100 })
    }
    draw(1)
    expect(changes.at(-1)?.strokes[0]?.color).toBe('#252a33')
    expect(changes.at(-1)?.strokes[1]?.color).toBe('#f5f5f5')
    fireEvent.click(screen.getByRole('button', { name: '颜色槽 2' }))
    draw(2)
    expect(changes.at(-1)?.strokes[2]?.color).toBe('#4263eb')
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
