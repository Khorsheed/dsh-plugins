export const HANDWRITING_VERSION = 1 as const
export const MAX_HANDWRITING_STROKES = 5000
export const MAX_HANDWRITING_POINTS = 4096
export const MAX_HANDWRITING_IMAGES = 128
export const MAX_HANDWRITING_HEIGHT = 16384
export const HANDWRITING_PAGE_HEIGHT = 600

export type HandwritingTool = 'pen' | 'marker'
export type HandwritingPenStyle = 'pen' | 'pencil' | 'ballpoint'
export type HandwritingSize = number
export type HandwritingBackground = 'plain' | 'grid' | 'ruled'

export interface HandwritingPoint {
  readonly x: number
  readonly y: number
  readonly pressure: number
}

export interface HandwritingStroke {
  readonly id: string
  readonly tool: HandwritingTool
  readonly penStyle?: HandwritingPenStyle
  readonly rendering?: 'direct'
  readonly color: string
  readonly size: HandwritingSize
  readonly points: readonly HandwritingPoint[]
}

export interface HandwritingImage {
  readonly id: string
  readonly src: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface HandwritingDocument {
  readonly version: typeof HANDWRITING_VERSION
  readonly width: number
  readonly height: number
  readonly background: HandwritingBackground
  readonly paperColor: string
  readonly strokes: readonly HandwritingStroke[]
  readonly images: readonly HandwritingImage[]
}

export interface HandwritingDocumentOptions {
  readonly width?: number
  readonly height?: number
  readonly background?: HandwritingBackground
  readonly paperColor?: string
  readonly strokes?: readonly HandwritingStroke[]
  readonly images?: readonly HandwritingImage[]
}

export function createHandwritingDocument(options: HandwritingDocumentOptions = {}): HandwritingDocument {
  return {
    version: HANDWRITING_VERSION,
    width: options.width ?? 960,
    height: options.height ?? HANDWRITING_PAGE_HEIGHT,
    background: options.background ?? 'grid',
    paperColor: options.paperColor ?? '#ffffff',
    strokes: options.strokes ?? [],
    images: options.images ?? [],
  }
}

function finite(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback
}

function id(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(value) ? value : fallback
}

function normalizeStroke(raw: unknown, index: number): HandwritingStroke | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record['points'])) return undefined
  const points: HandwritingPoint[] = []
  for (const item of record['points'].slice(0, MAX_HANDWRITING_POINTS) as unknown[]) {
    if (typeof item !== 'object' || item === null) continue
    const point = item as Record<string, unknown>
    if (typeof point['x'] !== 'number' || !Number.isFinite(point['x']) || typeof point['y'] !== 'number' || !Number.isFinite(point['y'])) continue
    points.push({ x: point['x'], y: point['y'], pressure: finite(point['pressure'], 0.05, 1, 0.7) })
  }
  if (points.length === 0) return undefined
  const penStyle = record['penStyle']
  return {
    id: id(record['id'], `s${index + 1}`),
    tool: record['tool'] === 'marker' ? 'marker' : 'pen',
    ...(penStyle === 'pen' || penStyle === 'pencil' || penStyle === 'ballpoint' ? { penStyle } : {}),
    ...(record['rendering'] === 'direct' ? { rendering: 'direct' as const } : {}),
    color: color(record['color'], '#252a33'),
    size: finite(record['size'], 1, 64, record['size'] === 'thin' ? 5 : record['size'] === 'bold' ? 18 : 10),
    points,
  }
}

function normalizeImage(raw: unknown, index: number): HandwritingImage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (typeof record['src'] !== 'string' || record['src'].length === 0 || record['src'].length > 2048) return undefined
  const width = finite(record['width'], 1, 4096, 240)
  const height = finite(record['height'], 1, 4096, 160)
  return {
    id: id(record['id'], `i${index + 1}`),
    src: record['src'],
    x: finite(record['x'], -4096, 4096, 0),
    y: finite(record['y'], -16384, 16384, 0),
    width,
    height,
  }
}

export function normalizeHandwritingDocument(raw: unknown): HandwritingDocument {
  if (typeof raw !== 'object' || raw === null) return createHandwritingDocument()
  const record = raw as Record<string, unknown>
  const strokes = Array.isArray(record['strokes'])
    ? record['strokes'].slice(0, MAX_HANDWRITING_STROKES).flatMap((entry, index) => {
      const stroke = normalizeStroke(entry, index)
      return stroke === undefined ? [] : [stroke]
    })
    : []
  const images = Array.isArray(record['images'])
    ? record['images'].slice(0, MAX_HANDWRITING_IMAGES).flatMap((entry, index) => {
      const image = normalizeImage(entry, index)
      return image === undefined ? [] : [image]
    })
    : []
  return {
    version: HANDWRITING_VERSION,
    width: finite(record['width'], 240, 4096, 960),
    height: finite(record['height'], 240, MAX_HANDWRITING_HEIGHT, HANDWRITING_PAGE_HEIGHT),
    background: record['background'] === 'plain' || record['background'] === 'ruled' ? record['background'] : 'grid',
    paperColor: color(record['paperColor'], '#ffffff'),
    strokes,
    images,
  }
}

export function appendHandwritingPage(document: HandwritingDocument): HandwritingDocument {
  return { ...document, height: Math.min(MAX_HANDWRITING_HEIGHT, document.height + HANDWRITING_PAGE_HEIGHT) }
}

let strokeSequence = 0
export function nextHandwritingId(prefix: 's' | 'i'): string {
  strokeSequence += 1
  return `${prefix}_${Date.now().toString(36)}_${strokeSequence.toString(36)}`
}
