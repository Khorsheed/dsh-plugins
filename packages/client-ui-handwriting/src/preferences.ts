import type { EraserMode } from './geometry.ts'
import type { HandwritingBackground, HandwritingPenStyle } from './model.ts'

export type HandwritingEditorTool = 'pen' | 'marker' | 'eraser'

export interface HandwritingToolSettings {
  colors: [string, string, string]
  slot: number
  size: number
  pressure: number
  penStyle: HandwritingPenStyle
}

export interface HandwritingPreferences {
  tool: HandwritingEditorTool
  tools: Record<'pen' | 'marker', HandwritingToolSettings>
  eraserMode: EraserMode
  eraserRadius: number
  onlyMarker: boolean
  background: HandwritingBackground
  paperColor: string
  zoom: number
}

export const HANDWRITING_PREFERENCES_KEY = 'dsh-handwriting:preferences:v1'
export const HANDWRITING_PREFERENCES_EVENT = 'dsh-handwriting-preferences'

const DEFAULTS: HandwritingPreferences = {
  tool: 'pen',
  tools: {
    pen: { colors: ['#252a33', '#4263eb', '#d64545'], slot: 0, size: 3, pressure: 0.3, penStyle: 'pen' },
    marker: { colors: ['#e3aa32', '#77c9b0', '#f49ba6'], slot: 0, size: 18, pressure: 0, penStyle: 'pen' },
  },
  eraserMode: 'standard',
  eraserRadius: 16,
  onlyMarker: false,
  background: 'grid',
  paperColor: '#ffffff',
  zoom: 1,
}

let memory: HandwritingPreferences | undefined
let lastWriteFailed = false

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function finite(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback
}

function toolSettings(raw: unknown, fallback: HandwritingToolSettings): HandwritingToolSettings {
  const value = object(raw)
  const source = Array.isArray(value['colors']) ? value['colors'] : fallback.colors
  const penStyle = value['penStyle']
  return {
    colors: [0, 1, 2].map(index => color(source[index], fallback.colors[index]!)) as [string, string, string],
    slot: Math.round(finite(value['slot'], 0, 2, fallback.slot)),
    size: finite(value['size'], 1, 64, fallback.size),
    pressure: typeof value['pressure'] === 'boolean' ? (value['pressure'] ? 1 : 0) : finite(value['pressure'], 0, 1, fallback.pressure),
    penStyle: penStyle === 'pen' || penStyle === 'pencil' || penStyle === 'ballpoint' ? penStyle : fallback.penStyle,
  }
}

export const DARK_PAPER_COLOR = '#20242b'

function defaultPreferences(): HandwritingPreferences {
  const dark = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
  const colors: [string, string, string] = dark
    ? ['#f5f5f5', DEFAULTS.tools.pen.colors[1]!, DEFAULTS.tools.pen.colors[2]!]
    : DEFAULTS.tools.pen.colors
  return {
    ...DEFAULTS,
    paperColor: dark ? DARK_PAPER_COLOR : DEFAULTS.paperColor,
    tools: { ...DEFAULTS.tools, pen: { ...DEFAULTS.tools.pen, colors } },
  }
}

function normalize(raw: unknown): HandwritingPreferences {
  const defaults = defaultPreferences()
  const value = object(raw)
  const tools = object(value['tools'])
  const background = value['background']
  return {
    tool: value['tool'] === 'marker' || value['tool'] === 'eraser' ? value['tool'] : 'pen',
    tools: {
      pen: toolSettings(tools['pen'], defaults.tools.pen),
      marker: toolSettings(tools['marker'], defaults.tools.marker),
    },
    eraserMode: value['eraserMode'] === 'precision' || value['eraserMode'] === 'stroke' ? value['eraserMode'] : 'standard',
    eraserRadius: finite(value['eraserRadius'], 4, 100, defaults.eraserRadius),
    onlyMarker: typeof value['onlyMarker'] === 'boolean' ? value['onlyMarker'] : defaults.onlyMarker,
    background: background === 'plain' || background === 'ruled' || background === 'grid' ? background : defaults.background,
    paperColor: color(value['paperColor'], defaults.paperColor),
    zoom: finite(value['zoom'], 0.75, 2, defaults.zoom),
  }
}

export function loadHandwritingPreferences(): HandwritingPreferences {
  if (lastWriteFailed && memory !== undefined) return memory
  let raw: unknown = memory
  try {
    const stored = localStorage.getItem(HANDWRITING_PREFERENCES_KEY)
    raw = stored === null ? undefined : JSON.parse(stored)
  } catch {
    raw = memory
  }
  memory = normalize(raw)
  return memory
}

export function saveHandwritingPreferences(patch: Partial<HandwritingPreferences>): HandwritingPreferences {
  const next = normalize({ ...loadHandwritingPreferences(), ...patch })
  memory = next
  try {
    localStorage.setItem(HANDWRITING_PREFERENCES_KEY, JSON.stringify(next))
    lastWriteFailed = false
  } catch {
    lastWriteFailed = true
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(HANDWRITING_PREFERENCES_EVENT, { detail: next }))
  return next
}
