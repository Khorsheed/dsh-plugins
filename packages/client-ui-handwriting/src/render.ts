import { getStroke, type Vec2 } from 'perfect-freehand'
import type { HandwritingDocument, HandwritingStroke } from './model.ts'

const SIZE: Readonly<Record<HandwritingStroke['size'], number>> = { thin: 5, medium: 10, bold: 18 }

function placed(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1)
}

export function outlinePathOf(outline: readonly Vec2[]): string {
  if (outline.length < 2) return ''
  const first = outline[0]!
  const parts = ['M', placed(first[0] ?? 0), placed(first[1] ?? 0), 'Q']
  outline.forEach((point, index) => {
    const next = outline[(index + 1) % outline.length]!
    parts.push(placed(point[0] ?? 0), placed(point[1] ?? 0), placed(((point[0] ?? 0) + (next[0] ?? 0)) / 2), placed(((point[1] ?? 0) + (next[1] ?? 0)) / 2))
  })
  parts.push('Z')
  return parts.join(' ')
}

export function strokePathOf(stroke: HandwritingStroke): string {
  const penScale = stroke.penStyle === 'pencil' ? 0.75 : stroke.penStyle === 'ballpoint' ? 0.85 : 1
  const size = SIZE[stroke.size] * penScale * (stroke.tool === 'marker' ? 2.2 : 1)
  const outline = getStroke(stroke.points.map(point => [point.x, point.y, point.pressure]), {
    size,
    thinning: stroke.penStyle === 'ballpoint' ? 0.1 : 0.55,
    smoothing: 0.5,
    streamline: 0.35,
    simulatePressure: false,
    start: { cap: true },
    end: { cap: true },
    last: true,
  })
  return outlinePathOf(outline)
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function documentToSvg(document: HandwritingDocument, resolveImage?: (src: string) => string | undefined): string {
  const images = document.images.flatMap(image => {
    const href = resolveImage?.(image.src)
    return href === undefined ? [] : [`<image href="${escape(href)}" x="${image.x}" y="${image.y}" width="${image.width}" height="${image.height}" preserveAspectRatio="xMidYMid meet"/>`]
  }).join('')
  const strokes = document.strokes.map(stroke => {
    const opacity = stroke.tool === 'marker' ? 0.3 : stroke.penStyle === 'pencil' ? 0.68 : 0.94
    return `<path d="${strokePathOf(stroke)}" fill="${stroke.color}" fill-opacity="${opacity}"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${document.width} ${document.height}" width="${document.width}" height="${document.height}"><rect width="100%" height="100%" fill="${document.paperColor}"/>${images}${strokes}</svg>`
}

export async function handwritingPng(document: HandwritingDocument, resolveImage?: (src: string) => string | undefined): Promise<Blob> {
  const svg = documentToSvg(document, resolveImage)
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => { resolve() }
      image.onerror = () => { reject(new Error('handwriting preview could not be rendered')) }
      image.src = url
    })
    const canvas = window.document.createElement('canvas')
    canvas.width = document.width
    canvas.height = document.height
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('handwriting preview canvas is unavailable')
    context.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => { blob === null ? reject(new Error('handwriting PNG export failed')) : resolve(blob) }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
