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
