export interface MathPart {
  readonly text?: string
  readonly tex?: string
  readonly block?: boolean
}

interface Delimiter {
  readonly close: string
  readonly block: boolean
  readonly inlineDollar?: boolean
}

function escaped(text: string, at: number): boolean {
  let slashes = 0
  for (let index = at - 1; index >= 0 && text[index] === '\\'; index -= 1) slashes += 1
  return slashes % 2 === 1
}

function openingAt(text: string, at: number): Delimiter | undefined {
  if (escaped(text, at)) return undefined
  if (text.startsWith('$$', at)) return { close: '$$', block: true }
  if (text.startsWith('\\[', at)) return { close: '\\]', block: true }
  if (text.startsWith('\\(', at)) return { close: '\\)', block: false }
  if (text[at] === '$' && text[at + 1] !== undefined) return { close: '$', block: false, inlineDollar: true }
  return undefined
}

function closingAt(text: string, from: number, delimiter: Delimiter): number {
  for (let at = from + 1; at < text.length; at += 1) {
    if (delimiter.inlineDollar === true && text[at] === '\n') return -1
    if (!text.startsWith(delimiter.close, at) || escaped(text, at)) continue
    if (delimiter.inlineDollar === true && /\d/.test(text[at + delimiter.close.length] ?? '')) continue
    return at
  }
  return -1
}

/** Split prose into plain runs and $…$ / $$…$$ / \(…\) / \[…\] TeX segments. */
export function splitMath(text: string): readonly MathPart[] {
  const parts: MathPart[] = []
  let plainFrom = 0
  let at = 0
  while (at < text.length) {
    const delimiter = openingAt(text, at)
    if (delimiter === undefined) { at += 1; continue }
    const contentFrom = at + (delimiter.close === '\\)' || delimiter.close === '\\]' ? 2 : delimiter.close.length)
    const close = closingAt(text, contentFrom, delimiter)
    if (close < 0) { at += delimiter.close === '$$' ? 2 : 1; continue }
    if (at > plainFrom) parts.push({ text: text.slice(plainFrom, at) })
    parts.push({ tex: text.slice(contentFrom, close), block: delimiter.block })
    at = close + delimiter.close.length
    plainFrom = at
  }
  if (plainFrom < text.length) parts.push({ text: text.slice(plainFrom) })
  return parts
}

const PROSE_CHARACTER = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/u

function proseAt(text: string, at: number): boolean {
  const character = text[at]
  return character !== undefined && PROSE_CHARACTER.test(character)
}

function nextProse(text: string, from: number): boolean {
  for (let at = from; at < text.length; at += 1) {
    if (!/\s/.test(text[at]!)) return proseAt(text, at)
  }
  return false
}

/** Split bare learner input into literal prose and TeX runs, retaining boundary whitespace. */
export function splitBareMath(text: string): readonly MathPart[] {
  if (/\\begin\s*\{/.test(text)) return [{ tex: text }]
  const parts: MathPart[] = []
  let from = 0
  let braces = 0
  let mode: 'text' | 'math' | undefined
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at]!
    if (character === '\\') {
      if (mode === undefined) mode = 'math'
      else if (mode !== 'math') {
        parts.push({ text: text.slice(from, at) })
        from = at
        mode = 'math'
      }
      at += 1
      continue
    }
    if (character === '{') braces += 1
    else if (character === '}') braces = Math.max(0, braces - 1)
    const next = braces > 0 ? 'math' as const
      : /\s/.test(character) ? (mode === 'text' || nextProse(text, at + 1) ? 'text' as const : 'math' as const)
      : proseAt(text, at) ? 'text' as const : 'math' as const
    if (mode === undefined) { mode = next; continue }
    if (next !== mode) {
      const value = text.slice(from, at)
      parts.push(mode === 'text' ? { text: value } : { tex: value })
      from = at
      mode = next
    }
  }
  if (from < text.length) parts.push(mode === 'text' ? { text: text.slice(from) } : { tex: text.slice(from) })
  return parts
}
